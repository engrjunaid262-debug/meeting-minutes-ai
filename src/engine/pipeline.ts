import type * as Ort from 'onnxruntime-web'
import { SR, normalizeLevel } from './dsp'
import { TurnFinder, embed, type Turn } from './diarize'
import type { OrtLike } from './whisper'
import type { Recognizer } from './recognizer'

export interface RawSegment {
  start: number; end: number          // seconds
  text: string; original?: string; rough?: string; lang: string; langProb: number; conf: number
  uncertain: boolean; reasons: string[]
  emb: Float32Array | null
}
export interface PipelineCfg { langs: [string, string] }

/** Continuous audio in, English segments out. The same code runs live and after the meeting. */
export class Pipeline {
  private finder: TurnFinder
  private audio = new Float32Array(0)
  private base: number
  private queue: Turn[] = []
  constructor(private ort: OrtLike, private asr: Recognizer, seg: Ort.InferenceSession, private spk: Ort.InferenceSession | null, private cfg: PipelineCfg, startSample = 0) {
    this.finder = new TurnFinder(ort, seg, startSample)
    this.base = startSample
  }
  /** Everything before this second is finished; processing can resume here after an interruption. */
  get settledSec() { return (this.queue[0]?.start ?? this.finder.settled) / SR }
  get pending() { return this.queue.length }

  async push(pcm: Float32Array) {
    const a = new Float32Array(this.audio.length + pcm.length)
    a.set(this.audio); a.set(pcm, this.audio.length)
    this.audio = a
    this.queue.push(...(await this.finder.push(pcm)))
    this.trim()
  }
  async flush() { this.queue.push(...(await this.finder.flush())) }

  private trim() {
    const from = Math.min(this.queue[0]?.start ?? Infinity, this.finder.settled) - SR
    if (from > this.base) { this.audio = this.audio.slice(from - this.base); this.base = from }
  }
  private slice(s: number, e: number, pad = 0.12) {
    const p = pad * SR
    return this.audio.subarray(Math.max(0, s - p - this.base), Math.max(0, Math.min(this.audio.length, e + p - this.base)))
  }

  /** Process one waiting turn. Returns null when nothing is waiting. */
  async next(): Promise<RawSegment[] | null> {
    const t = this.queue[0]
    if (!t) return null
    const out: RawSegment[] = []
    // 1. language per piece, so one person can change language inside a turn
    const long = t.pieces.filter(p => p.end - p.start >= 1.0 * SR)
    let groups: { s: number; e: number; lang?: string; p?: number; cut?: boolean }[] = [{ s: t.start, e: t.end }]
    if (long.length > 1) {
      const labelled: { s: number; e: number; lang: string; p: number }[] = []
      for (const p of t.pieces) {
        const prev = labelled[labelled.length - 1]
        let d = { lang: prev?.lang ?? '', p: 0 }
        if (p.end - p.start >= 1.0 * SR) {
          const r = await this.asr.detect(normalizeLevel(this.slice(p.start, p.end)), this.cfg.langs)
          if (r.p >= 0.8 || !prev) d = r
        }
        if (prev && (!prev.lang || prev.lang === d.lang)) { prev.e = p.end; prev.lang ||= d.lang; prev.p = Math.max(prev.p, d.p) }
        else labelled.push({ s: p.start, e: p.end, lang: d.lang, p: d.p })
      }
      groups = labelled
    }
    // 2. recognise and translate each group
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i]
      const x = normalizeLevel(this.slice(g.s, g.e))
      if (x.length < SR * 0.25) continue
      const r = await this.asr.run(x, this.cfg.langs, g.lang || undefined)
      // two languages came out as one sentence: cut it where the language changes and recognise each part by itself
      if (r.switches?.length && !g.cut) {
        const from = Math.max(g.s - 0.12 * SR, this.base), en = this.cfg.langs.find(l => l === 'en')!, other = this.cfg.langs.find(l => l !== 'en')!
        const at = r.switches.map((w, k) => (k ? Math.min(g.e, Math.round(from + w.at * SR)) : g.s))
        groups.splice(i, 1, ...r.switches.map((w, k) => ({ s: at[k], e: at[k + 1] ?? g.e, lang: w.en ? en : other, p: 1, cut: true })).filter(q => q.e - q.s > 0.25 * SR)); i--
        continue
      }
      if (!r.text && !r.original) continue
      const reasons = [...r.reasons]
      if (t.overlap > 0.3) reasons.push('People speaking at the same time')
      if (g.p !== undefined && g.p < 0.7) reasons.push('Language not certain')
      const emb = this.spk ? await embed(this.ort, this.spk, this.slice(g.s, g.e, 0)) : null
      out.push({ start: g.s / SR, end: g.e / SR, text: r.text, original: r.original, rough: r.rough, lang: r.lang, langProb: g.p || r.langProb, conf: Math.exp(r.avgLogProb), uncertain: reasons.length > 0, reasons: [...new Set(reasons)], emb })
    }
    this.queue.shift()
    this.trim()
    return out
  }
}
