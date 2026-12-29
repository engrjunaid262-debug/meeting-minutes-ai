import type * as Ort from 'onnxruntime-web'
import { whisperMel, SR } from './dsp'
import { whisperCode, detectionGroup } from './languages'

export type OrtLike = Pick<typeof Ort, 'InferenceSession' | 'Tensor'>
export interface AsrResult {
  text: string          // English, or empty when `original` still has to be translated
  original?: string     // wording in the spoken language, when it was recognised separately
  rough?: string        // a quick English version from a second model, shown until the translation is ready
  lang: string          // the selected language (app code) this piece was recognised as
  langProb: number      // probability of that language within the selected pair
  avgLogProb: number
  noSpeech: number
  compression: number
  uncertain: boolean
  reasons: string[]; switches?: { at: number; en: boolean }[] }

const T = { eot: 50257, sot: 50258, translate: 50358, transcribe: 50359, prev: 50361, noSpeech: 50362, noTs: 50363, ts0: 50364 }
export const LANG_ORDER = 'en,zh,de,es,ru,ko,fr,ja,pt,tr,pl,ca,nl,ar,sv,it,id,hi,fi,vi,he,uk,el,ms,cs,ro,da,hu,ta,no,th,ur,hr,bg,lt,la,mi,ml,cy,sk,te,fa,lv,bn,sr,az,sl,kn,et,mk,br,eu,is,hy,ne,mn,bs,kk,sq,sw,gl,mr,pa,si,km,sn,yo,so,af,oc,ka,be,tg,sd,gu,am,yi,lo,uz,fo,ht,ps,tk,nn,mt,sa,lb,my,bo,tl,mg,as,tt,haw,ln,ha,ba,jw,su'.split(',')
const langToken = (code: string) => T.sot + 1 + LANG_ORDER.indexOf(code)

const NON_SPEECH = new Set([1, 2, 7, 8, 9, 10, 14, 25, 26, 27, 28, 29, 31, 58, 59, 60, 61, 62, 63, 90, 91, 92, 93, 359, 503, 522, 542, 873, 893, 902, 918, 922, 931, 1350, 1853, 1982, 2460, 2627, 3246, 3253, 3268, 3536, 3846, 3961, 4183, 4667, 6585, 6647, 7273, 9061, 9383, 10428, 10929, 11938, 12033, 12331, 12562, 13793, 14157, 14635, 15265, 15618, 16553, 16604, 18362, 18956, 20075, 21675, 22520, 26130, 26161, 26435, 28279, 29464, 31650, 32302, 32470, 36865, 42863, 47425, 49870, 50254])
// "%" "$" are legitimate in business speech and are not in the list above.

export class Tokenizer {
  private bytes: Uint8Array[] = []
  private ranks = new Map<string, number>()
  constructor(tokensTxt: string) {
    for (const line of tokensTxt.split('\n')) {
      const sp = line.indexOf(' ')
      if (sp < 0) continue
      const b64 = line.slice(0, sp)
      const bin = b64 === '=' ? '' : atob(b64)   // the last entry of the vocabulary is empty
      const id = +line.slice(sp + 1)
      const b = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i)
      this.bytes[id] = b
      this.ranks.set(bin, id)
    }
  }
  decode(ids: number[]): string {
    const parts = ids.filter(i => i < T.eot).map(i => this.bytes[i] ?? new Uint8Array())
    const out = new Uint8Array(parts.reduce((a, b) => a + b.length, 0))
    let o = 0
    for (const p of parts) { out.set(p, o); o += p.length }
    return new TextDecoder().decode(out)
  }
  /** Byte-pair encoding, used for the glossary prompt. */
  encode(text: string): number[] {
    const ids: number[] = []
    for (const w of text.match(/ ?[^\s]+|\s+/g) ?? []) {
      let parts = Array.from(new TextEncoder().encode(w), b => String.fromCharCode(b))
      while (parts.length > 1) {
        let best = Infinity, at = -1
        for (let i = 0; i < parts.length - 1; i++) {
          const r = this.ranks.get(parts[i] + parts[i + 1])
          if (r !== undefined && r < best) { best = r; at = i }
        }
        if (at < 0) break
        parts = [...parts.slice(0, at), parts[at] + parts[at + 1], ...parts.slice(at + 2)]
      }
      for (const p of parts) { const r = this.ranks.get(p); if (r !== undefined) ids.push(r) }
    }
    return ids
  }
}

/** How repetitive a text is. Whisper loops give a high ratio. */
export function repetition(s: string): number {
  const w = s.toLowerCase().split(/\s+/).filter(Boolean)
  if (w.length < 8) return 1
  const grams = new Set<string>()
  for (let i = 0; i + 3 <= w.length; i++) grams.add(w.slice(i, i + 3).join(' '))
  return (w.length - 2) / grams.size
}

// Phrases Whisper is known to produce from silence or noise.
const GHOST = /^(thank you( for watching| very much)?|thanks for watching|please subscribe.*|subtitles? by.*|you|bye|\.+|the end|see you( next time)?.*)[.!]?$/i

export interface WhisperOpts { langs: [string, string]; prompt?: string; signal?: { aborted: boolean } }

export class Whisper {
  private constructor(
    private ort: OrtLike, private enc: Ort.InferenceSession, private dec: Ort.InferenceSession,
    public tok: Tokenizer, private layers: number, private state: number, private ctx: number,
  ) {}

  static async create(ort: OrtLike, files: { encoder: Uint8Array; decoder: Uint8Array; tokens: string }, dims: { layers: number; state: number; ctx: number }, so: Ort.InferenceSession.SessionOptions) {
    const enc = await ort.InferenceSession.create(files.encoder, so)
    const dec = await ort.InferenceSession.create(files.decoder, so)
    return new Whisper(ort, enc, dec, new Tokenizer(files.tokens), dims.layers, dims.state, dims.ctx)
  }

  async dispose() { await this.enc.release(); await this.dec.release() }

  private async encode(x: Float32Array) {
    // Short segments get padding, not the full 30 s window, which keeps processing proportional to speech.
    const { data, frames } = whisperMel(x, x.length < 5 * SR ? 400 : 200)
    const even = frames - (frames % 2)
    let d = data
    if (even !== frames) {
      d = new Float32Array(80 * even)
      for (let m = 0; m < 80; m++) d.set(data.subarray(m * frames, m * frames + even), m * even)
    }
    const r = await this.enc.run({ mel: new this.ort.Tensor('float32', d, [1, 80, even]) })
    return { k: r.n_layer_cross_k as Ort.Tensor, v: r.n_layer_cross_v as Ort.Tensor }
  }

  private async step(tokens: number[], offset: number, cache: { k: Ort.Tensor; v: Ort.Tensor }, cross: { k: Ort.Tensor; v: Ort.Tensor }) {
    const r = await this.dec.run({
      tokens: new this.ort.Tensor('int64', BigInt64Array.from(tokens.map(BigInt)), [1, tokens.length]),
      in_n_layer_self_k_cache: cache.k, in_n_layer_self_v_cache: cache.v,
      n_layer_cross_k: cross.k, n_layer_cross_v: cross.v,
      offset: new this.ort.Tensor('int64', BigInt64Array.from([BigInt(offset)]), [1]),
    })
    const logits = r.logits.data as Float32Array
    const V = r.logits.dims[2]
    return { logits, V, cache: { k: r.out_n_layer_self_k_cache as Ort.Tensor, v: r.out_n_layer_self_v_cache as Ort.Tensor } }
  }

  private empty() {
    const dims = [this.layers, 1, this.ctx, this.state]
    const n = this.layers * this.ctx * this.state
    return { k: new this.ort.Tensor('float32', new Float32Array(n), dims), v: new this.ort.Tensor('float32', new Float32Array(n), dims) }
  }

  /** Which of the two selected languages is this? Only those two are considered. */
  private pickLanguage(logits: Float32Array, langs: [string, string]) {
    const score = (app: string) => Math.max(...detectionGroup(app, langs).map(c => logits[langToken(c)]))
    const [a, b] = [score(langs[0]), score(langs[1])]
    const pa = 1 / (1 + Math.exp(b - a))
    return pa >= 0.5 ? { lang: langs[0], p: pa } : { lang: langs[1], p: 1 - pa }
  }

  async detect(x: Float32Array, langs: [string, string]) {
    const cross = await this.encode(x)
    const r = await this.step([T.sot], 0, this.empty(), cross)
    return this.pickLanguage(r.logits, langs)
  }

  /** Recognise one speech segment and return English text, whichever selected language was spoken. */
  async run(x: Float32Array, o: WhisperOpts & { forceLang?: string; original?: boolean }): Promise<AsrResult> {
    const cross = await this.encode(x)
    const first = await this.step([T.sot], 0, this.empty(), cross)
    const V = first.V
    let nsMax = -Infinity
    for (let i = 0; i < V; i++) if (first.logits[i] > nsMax) nsMax = first.logits[i]
    let z = 0
    for (let i = 0; i < V; i++) z += Math.exp(first.logits[i] - nsMax)
    const noSpeech = Math.exp(first.logits[T.noSpeech] - nsMax) / z
    const picked = o.forceLang ? { lang: o.forceLang, p: 1 } : this.pickLanguage(first.logits, o.langs)
    const code = whisperCode(picked.lang)
    const secs = x.length / SR
    const task = code === 'en' || o.original ? T.transcribe : T.translate

    const attempt = async (prompt: boolean) => {
      const prefix: number[] = []
      if (prompt && o.prompt) {
        const p = this.tok.encode(' ' + o.prompt.trim()).slice(0, Math.min(60, this.ctx / 3 | 0))
        if (p.length) prefix.push(T.prev, ...p)
      }
      prefix.push(T.sot, langToken(code), task, T.noTs)
      // Speech rarely exceeds ~7 tokens a second; the cap stops runaway loops.
      const cap = Math.min(this.ctx - prefix.length - 1, Math.ceil(secs * 8) + 16)
      let r = await this.step(prefix, 0, this.empty(), cross)
      let off = prefix.length
      let row = r.logits.subarray((prefix.length - 1) * V, prefix.length * V)
      const out: number[] = []
      let sum = 0
      for (let i = 0; i < cap; i++) {
        let best = -1, bv = -Infinity, mx = -Infinity
        for (let t = 0; t < T.noTs; t++) { const l = row[t]; if (l > mx) mx = l }
        let zz = 0
        for (let t = 0; t < T.noTs; t++) {
          const l = row[t]
          if (l > mx - 20) zz += Math.exp(l - mx)
          if (l > bv && (t <= T.eot) && !NON_SPEECH.has(t) && !(i === 0 && (t === 220 || t === T.eot))) { bv = l; best = t }
        }
        sum += bv - mx - Math.log(zz)
        if (best === T.eot) break
        out.push(best)
        if (o.signal?.aborted) break
        // stop a loop early: the same 4-token phrase three times in a row
        const n = out.length
        if (n >= 12 && out.slice(n - 4).join() === out.slice(n - 8, n - 4).join() && out.slice(n - 4).join() === out.slice(n - 12, n - 8).join()) { out.length = n - 8; break }
        r = await this.step([best], off, r.cache, cross)
        off++
        row = r.logits
      }
      const text = this.tok.decode(out).trim()
      return { text, avg: sum / (out.length + 1), rep: repetition(text) }
    }

    let a = await attempt(true)
    if (o.prompt && (a.avg < -1 || a.rep > 2 || !a.text)) {
      const b = await attempt(false)
      if (b.avg > a.avg || a.rep > 2) a = b
    }
    const reasons: string[] = []
    if (a.avg < -0.9) reasons.push('Low recognition confidence')
    if (picked.p < 0.7) reasons.push('Language not certain')
    if (a.rep > 2) reasons.push('Repeated wording')
    let text = a.text
    if (noSpeech > 0.6 && a.avg < -0.8) text = ''
    else if (GHOST.test(text) && (noSpeech > 0.3 || a.avg < -0.7)) text = ''
    return { text, lang: picked.lang, langProb: picked.p, avgLogProb: a.avg, noSpeech, compression: a.rep, uncertain: reasons.length > 0, reasons }
  }
}
