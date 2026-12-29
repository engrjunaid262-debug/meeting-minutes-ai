/** Drives recognition, translation, speaker labels and document writing for one meeting, live or afterwards. */
import type { InitMsg, Out } from '../engine/worker'
import type { RawSegment } from '../engine/pipeline'
import { termsFor, translate, translateUrdu, type Generate } from '../engine/translate'
import { senseSupports } from '../engine/sensevoice'
import { fileBlob, isInstalled, missingPacks, llmFor, packsFor, states, urduPlus } from './models'
import { loadLlm, freeLlm } from './llm'
import { buildNotes, extract } from './notes'
import { RATE } from './recorder'
import type { Session } from './vault'
import { uid, type ActionItem, type Meeting, type Segment } from './types'
import { b64, unb64 } from './crypto'

export const STAGES = ['Saving original recording', 'Preparing audio segments', 'Detecting languages', 'Processing speech', 'Generating English transcript', 'Identifying speakers', 'Preparing detailed meeting notes', 'Extracting decisions and action items', 'Generating short minutes of meeting', 'Final document preparation'] as const
export interface Status { stage: number; pct: number; detail: string; eta: number | null; error?: string; finished?: boolean }
export class MissingModels extends Error { constructor(public packs: string[]) { super(`These models are needed first: ${packs.join(', ')}.`); this.name = 'MissingModels' } }

const DIMS: Record<string, { layers: number; state: number; ctx: number }> = { 'whisper-base': { layers: 6, state: 512, ctx: 224 }, 'whisper-small': { layers: 12, state: 768, ctx: 224 }, 'whisper-medium': { layers: 24, state: 1024, ctx: 224 } }
const u8 = async (p: string, f: string) => new Uint8Array(await (await fileBlob(p, f)).arrayBuffer())
const txt = async (p: string, f: string) => (await fileBlob(p, f)).text()
export const defaultThreads = () => { const n = navigator.hardwareConcurrency || 4; return Math.max(1, Math.min(8, n > 4 ? n - 2 : n > 2 ? n - 1 : n)) }
const packEmb = (e: Float32Array) => b64(Uint8Array.from(e, v => Math.round(Math.max(-1, Math.min(1, v * 2)) * 127) + 128))
const unpackEmb = (s: string) => Float32Array.from(unb64(s), v => (v - 128) / 254)

export interface LiveInfo { lang: string; spk: number; behind: number; threads: number }

export class Processor {
  segs: Segment[] = []
  private w: Worker | null = null
  private voices: Record<string, string> = {}
  private cent: { v: Float32Array; n: number }[] = []
  private gen: Generate | null = null
  private mt: Promise<void> = Promise.resolve(); private mtLeft = 0
  private fed = 0; private settled = 0
  private onFlushed: (() => void) | null = null
  private onCluster: ((l: number[]) => void) | null = null
  private fail: ((e: Error) => void) | null = null
  private failed: Error | null = null
  private save: any = null; private dirty = false; private stopped = false
  info: LiveInfo = { lang: '', spk: -1, behind: 0, threads: 0 }
  constructor(private s: Session, public m: Meeting, private on: { segs(s: Segment[]): void; status?(s: Status): void; info?(i: LiveInfo): void; error?(m: string): void }) {}

  /** Loads the models for this language pair. Throws MissingModels when something still has to be installed. */
  async init(status?: (t: string) => void) {
    const prefs = await this.s.prefs(), langs: [string, string] = [this.m.info.lang1, this.m.info.lang2]
    await states()
    const need = packsFor(langs, prefs.tier), miss = await missingPacks(need.required)
    if (miss.length) throw new MissingModels(miss.map(p => p.name))
    const threads = prefs.threads || defaultThreads(), llmId = llmFor(langs, prefs.tier), plus = urduPlus(langs, prefs.tier)
    this.segs = await this.s.transcript(this.m.id)
    this.voices = (await this.s.get<Record<string, string>>(this.m.id, 'voices')) ?? {}
    const from = this.m.processed.sec
    // anything after the resume point is recognised again
    this.segs = this.segs.filter(x => x.end <= from + 0.05 || x.edited)
    for (const x of this.segs) this.assign(this.voices[x.id] ? unpackEmb(this.voices[x.id]) : null, x.spk)
    const wantsMt = need.required.includes(llmId), llm = wantsMt || (prefs.useNotesModel && canSummarise(llmId) && (await isInstalled(llmId)))
    this.llmId = llm ? llmId : null; this.threads = threads
    status?.('Loading the speech models')
    const names = [...this.m.participants.map(p => p.name), this.m.info.company, ...this.m.info.glossary.split(/[,;\n]/)].map(x => x.trim()).filter(Boolean)
    this.names = [...new Set(names)]
    this.topic = [this.m.info.title, this.m.info.subject, this.m.info.objective, this.m.info.type, this.m.info.company, ...this.m.agenda.map(a => a.title)].join(' ')
    const whisper = need.required.find(x => x.startsWith('whisper'))
    const msg: InitMsg = {
      t: 'init', base: new URL('.', document.baseURI).href, threads, langs, prompt: this.names.length ? this.names.slice(0, 15).join(', ') + '.' : undefined, translateLater: wantsMt, keepOriginal: prefs.keepOriginal, startSample: Math.floor(from * RATE),
      seg: await u8('speakers', 'segmentation.onnx'), spk: await u8('speakers', 'voiceprint.onnx'),
      sense: need.required.includes('sense') && langs.some(senseSupports) ? { model: await u8('sense', 'model.onnx'), tokens: await txt('sense', 'tokens.txt'), cmvn: await txt('sense', 'cmvn.json') } : undefined,
      omni: plus ? { model: await u8('omni-urdu', 'model.onnx'), tokens: await txt('omni-urdu', 'tokens.txt'), words: await (await fetch('urdu-words.txt')).text(), own: this.m.info.glossary.match(/[\u0621-\u06d3]+/g) ?? [] } : undefined,
      whisper: whisper ? { encoder: await u8(whisper, 'encoder.onnx'), decoder: await u8(whisper, 'decoder.onnx'), tokens: await txt(whisper, 'tokens.txt'), dims: DIMS[whisper] } : undefined,
    }
    const w = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' })
    this.w = w
    await new Promise<void>((ok, no) => {
      w.onmessage = (e: MessageEvent<Out>) => { if (e.data.t === 'ready') { this.info.threads = e.data.threads; ok() } else if (e.data.t === 'error') no(new Error(e.data.message)) }
      w.onerror = e => no(new Error(e.message || 'The speech engine could not start.'))
      w.postMessage(msg, [msg.seg, msg.spk, msg.sense?.model, msg.omni?.model, msg.whisper?.encoder, msg.whisper?.decoder].filter(Boolean).map(x => x!.buffer as ArrayBuffer))
    })
    w.onmessage = e => this.onMsg(e.data)
    w.onerror = e => this.broke(new Error(e.message || 'The speech engine stopped. Your recording is safe; processing can be resumed.'))
    this.fed = this.settled = from
    this.on.segs(this.segs)
    // speech appears first; Chinese, Japanese and Korean text is translated as soon as the larger model is ready
    // The large Urdu translator beside the speech models can freeze the screen for many seconds and needs over 7 GB.
    // Only a strong computer runs both during the meeting; on others it starts after the recording, when the speech models have gone.
    const strong = ((globalThis as any).mmaiDesktop?.memoryGB ?? 0) >= 14 && (navigator.hardwareConcurrency || 4) >= 12
    if (wantsMt) { this.loading = plus && !strong ? new Promise(ok => { this.startLlm = () => { this.startLlm = null; ok(loadLlm(llmId, threads)) } }) : loadLlm(llmId, threads); this.loading.catch(() => {}) }
  }
  private loading: Promise<Generate> | null = null
  private startLlm: (() => void) | null = null
  private llmId: string | null = null; private threads = 1; private names: string[] = []; private topic = ''
  private broke(e: Error) { this.failed = e; this.on.error?.(e.message); this.fail?.(e) }

  feed(pcm: Int16Array) { if (!this.w) return; this.fed += pcm.length / RATE; const c = pcm.slice(); this.w.postMessage({ t: 'audio', pcm: c }, [c.buffer]) }
  private assign(e: Float32Array | null, known?: number): number {
    if (!e) return known ?? this.segs[this.segs.length - 1]?.spk ?? 0
    let b = known ?? -1
    if (known === undefined) { let v = 0.4; this.cent.forEach((c, i) => { let d = 0, n = 0; for (let k = 0; k < e.length; k++) { d += c.v[k] * e[k]; n += c.v[k] ** 2 } d /= Math.sqrt(n) || 1; if (d > v) { v = d; b = i } }); if (b < 0) b = this.cent.length }
    const c = (this.cent[b] ??= { v: new Float32Array(e.length), n: 0 })
    for (let k = 0; k < e.length; k++) c.v[k] += e[k]
    c.n++
    return b
  }
  private onMsg(m: Out) {
    if (this.stopped) return
    if (m.t === 'error') return this.broke(new Error(m.message))
    if (m.t === 'flushed') return this.onFlushed?.()
    if (m.t === 'cluster') return this.onCluster?.(m.labels)
    if (m.t === 'segs') for (const r of m.segs) this.addSeg(r)
    if (m.t === 'segs' || m.t === 'progress') { this.settled = Math.max(this.settled, m.settled); this.info.behind = Math.max(0, this.fed - this.settled); this.on.info?.(this.info); this.onProgress?.() }
  }
  private onProgress: (() => void) | null = null
  private addSeg(r: RawSegment) {
    const x: Segment = { id: uid(), start: r.start, end: r.end, spk: this.assign(r.emb), text: r.text, original: r.original, ...(r.rough ? { rough: r.rough } : {}), lang: r.lang, conf: Math.round(r.conf * 100) / 100, uncertain: r.uncertain, reasons: r.reasons }
    if (r.emb) this.voices[x.id] = packEmb(r.emb)
    this.info.lang = x.lang; this.info.spk = x.spk
    this.segs.push(x)
    if (!x.text && x.original) { x.pendingMt = true; this.queueMt(x) }
    this.touch()
  }
  private queueMt(x: Segment) {
    this.mtLeft++
    this.mt = this.mt.then(async () => {
      if (this.stopped) return
      if (!this.gen) try { this.gen = (await this.loading) ?? null } catch (e: any) { return this.broke(new Error(`The translation model could not start. ${e?.message ?? ''}`)) }
      if (!this.gen || this.stopped) return
      try {
        const r = x.lang === 'ur' ? await translateUrdu(this.gen, x.original!, x.rough, this.m.info.glossary) : await translate(this.gen, x.original!, x.lang, termsFor(x.lang, this.topic, this.m.info.glossary))
        x.text = r.text || '[Translation not available. Please review.]'
        if (r.problems.length) { x.uncertain = true; x.reasons = [...new Set([...x.reasons, ...r.problems])] }
        delete x.pendingMt; delete x.rough
      } catch (e: any) { x.text = '[Translation failed. Please review.]'; x.uncertain = true; x.reasons.push('Translation failed') ; delete x.pendingMt; this.on.error?.(e?.message ?? String(e)) }
      this.mtLeft--; this.touch(); this.onProgress?.()
    })
  }
  private touch() { this.on.segs(this.segs); this.dirty = true; this.save ??= setTimeout(() => { this.save = null; void this.persist().catch(e => this.on.error?.(e.message)) }, 4000) }
  private async persist() {
    if (!this.dirty) return
    this.dirty = false
    // Resume only from the point before which every sentence is also translated.
    const open = this.segs.find(x => x.pendingMt), sec = Math.min(this.settled, open ? open.start - 0.02 : Infinity)
    const done = this.segs.filter(x => !x.pendingMt)
    await this.s.saveTranscript(this.m.id, done, true)
    await this.s.put(this.m.id, 'voices', this.voices, '', true)
    this.m = await this.s.updateMeeting(this.m.id, m => { m.processed.sec = Math.max(m.processed.sec, sec) }, true)
  }

  /** After Stop: finish the remaining audio, then produce every document. */
  async finish(): Promise<void> {
    const t0 = Date.now()
    const report = (stage: number, pct: number, detail: string, eta: number | null = null) => this.on.status?.({ stage, pct: Math.min(100, Math.round(pct)), detail, eta })
    const id = this.m.id
    report(0, 0, 'Checking the saved recording')
    const idx = await this.s.audioIndex(id), total = idx.reduce((a, b) => a + b, 0) / RATE
    this.m = await this.s.updateMeeting(id, m => { m.status = 'processing'; m.audio.samples = Math.round(total * RATE); m.audio.chunks = idx.length; if (!m.info.endTime) m.info.endTime = new Date().toTimeString().slice(0, 5) })
    if (!this.w) { report(1, 1, 'Loading models'); await this.init(d => report(1, 1, d)) }
    const begin = this.settled
    const prog = () => {
      const f = total ? Math.min(1, this.settled / total) : 1
      const el = (Date.now() - t0) / 1000, did = this.settled - begin
      const eta = did > 20 && el > 8 ? ((total - this.settled) / did) * el : null
      const stage = f >= 0.999 && this.mtLeft ? 4 : 3
      report(stage, 2 + 73 * f * (this.mtLeft && f >= 0.999 ? 0.97 : 1), this.mtLeft && f >= 0.999 ? `Translating, ${this.mtLeft} statement${this.mtLeft > 1 ? 's' : ''} left` : `${fmt(this.settled)} of ${fmt(total)} of audio processed`, eta)
    }
    this.onProgress = prog; prog()
    // feed what the live pass has not received yet; keep only a little audio in flight
    let at = 0
    for (let i = 0; i < idx.length; i++) {
      const s0 = at / RATE, s1 = (at + idx[i]) / RATE; at += idx[i]
      if (s1 <= this.fed + 1e-6) continue
      while (this.fed - this.settled > 40 && !this.failed && !this.stopped) await new Promise(r => setTimeout(r, 120))
      if (this.failed) throw this.failed
      if (this.stopped) return
      const pcm = await this.s.audio(id, i)
      if (!pcm) continue
      this.feed(s0 < this.fed ? pcm.subarray(Math.round((this.fed - s0) * RATE)) : pcm)
    }
    await new Promise<void>((ok, no) => { this.onFlushed = ok; this.fail = no; if (this.failed) return no(this.failed); this.w!.postMessage({ t: 'flush' }) })
    this.settled = total
    const early = this.startLlm
    if (early) { report(5, 70, 'Comparing voices'); await this.cluster(); this.killWorker(); report(4, 72, 'Loading the translation model'); early() }
    prog()
    await this.mt
    if (this.failed) throw this.failed
    if (this.stopped) return
    if (!early) { report(5, 76, 'Comparing voices'); await this.cluster() }
    this.dirty = true; clearTimeout(this.save); this.save = null; this.settled = total; await this.persist()
    this.killWorker()                                  // free memory before the language model writes
    await this.write(report)
    this.m = await this.s.updateMeeting(id, m => { m.status = 'review'; m.processed = { sec: total, done: true } })
    this.on.status?.({ stage: 9, pct: 100, detail: 'Ready for review', eta: null, finished: true })
  }
  private async cluster() {
    const pick = this.segs.filter(x => !x.edited || this.voices[x.id])
    if (!pick.length) return
    const items = pick.map(x => ({ emb: this.voices[x.id] ? unpackEmb(this.voices[x.id]) : null, dur: x.end - x.start }))
    const labels = await new Promise<number[]>((ok, no) => { this.onCluster = ok; this.fail = no; this.w!.postMessage({ t: 'cluster', items, count: this.m.info.expectedSpeakers, id: 1 }) })
    const names = this.m.speakers
    if (Object.keys(names).length) {                   // names given during the meeting follow the voice to its new number
      const votes: Record<string, Record<number, number>> = {}
      pick.forEach((x, i) => { const p = names[x.spk]; if (p) { (votes[p] ??= {})[labels[i]] = (votes[p][labels[i]] ?? 0) + x.end - x.start } })
      const next: Record<string, string> = {}
      for (const [p, v] of Object.entries(votes)) { const l = Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]; next[l] ??= p }
      this.m = await this.s.updateMeeting(this.m.id, m => { m.speakers = next }, true)
    }
    pick.forEach((x, i) => (x.spk = labels[i]))
    this.on.segs(this.segs)
  }
  private async write(report: (s: number, p: number, d: string) => void) {
    if (!this.gen && this.loading) this.gen = await this.loading.catch(() => null)
    if (this.llmId && !this.gen) { report(6, 78, 'Loading the notes model'); try { this.gen = await loadLlm(this.llmId, this.threads) } catch { this.gen = null } }
    await writeDocs(this.s, this.m.id, canSummarise(this.llmId) && (await this.s.prefs()).useNotesModel ? this.gen : null, report)
  }
  /** Stops live recognition and keeps what is finished. Used when recording ends abnormally or the user leaves. */
  async dispose() { if (!this.stopped) { clearTimeout(this.save); this.dirty = this.segs.length > 0; await this.persist().catch(() => {}) } this.stopped = true; this.killWorker() }
  private killWorker() { this.w?.terminate(); this.w = null }
}
const fmt = (s: number) => `${Math.floor(s / 60)} min ${Math.floor(s % 60)} s`

/** Rebuilds notes, minutes and actions from the transcript as it stands. What a person confirmed or added by hand is kept. */
export async function writeDocs(s: Session, id: string, gen: Generate | null, report: (stage: number, pct: number, d: string) => void = () => {}, only?: 'notes' | 'mom') {
  const m = await s.meeting(id), segs = (await s.transcript(id)).filter(x => x.text).sort((a, b) => a.start - b.start)
  const prefs = await s.prefs()
  report(7, 80, 'Finding decisions, actions and dates')
  const x = extract(m, segs)
  const old = await s.actions(id)
  if (!only) {
    const kept = old.filter(a => a.manual || touched(a))
    const fresh: ActionItem[] = x.actions.filter(a => !kept.some(k => k.quote === a.quote)).map(a => ({ ...a, offsets: prefs.offsets, remindAt: prefs.remindAt }))
    for (const a of old) if (!kept.includes(a)) await s.deleteAction(id, a.id)
    for (const a of fresh) await s.saveAction(a)
    x.actions = [...kept, ...fresh].sort((a, b) => a.at - b.at)
  } else x.actions = old
  report(6, 83, gen ? 'Writing summaries for each agenda item' : 'Preparing notes')
  const d = await buildNotes(m, x, gen, f => report(6, 83 + 12 * f, 'Writing summaries for each agenda item'))
  report(8, 96, 'Preparing the short minutes')
  if (only !== 'mom') await s.put(id, 'notes', d.notes)
  if (only !== 'notes') await s.put(id, 'mom', d.mom)
  if (m.approvedAt) await s.updateMeeting(id, q => { delete q.approvedAt; if (q.status === 'completed') q.status = 'review' })
  report(9, 99, 'Saving the documents')
}
/** The small model translates well but misstates who did what, so with it the notes keep the exact sentences. */
const canSummarise = (id: string | null) => id === 'notes-standard' || id === 'notes-gemma'
const touched = (a: ActionItem) => a.status !== 'New' || a.comments.length > 0 || !!a.assignedTo || !!a.manual || !!a.completedAt
export async function notesModel(s: Session, langs: string[]): Promise<Generate | null> { const p = await s.prefs(), id = llmFor(langs, p.tier); return p.useNotesModel && canSummarise(id) && (await isInstalled(id)) ? loadLlm(id, p.threads || defaultThreads()) : null }
export { freeLlm }
