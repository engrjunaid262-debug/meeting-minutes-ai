import type * as Ort from 'onnxruntime-web'
import { SR } from './dsp'
import type { AsrResult, OrtLike } from './whisper'
import { URDU_NUMBERS, URDU_TERMS } from './urdu-terms'

const fix = (s: string) => s.replace(/ي|ى/g, 'ی').replace(/ك/g, 'ک').replace(/ه/g, 'ہ')
/** Word list with frequencies (log10 per billion words). Lines hold "score word word ...". */
export class Words {
  private f = new Map<string, number>()
  private pre = new Map<string, number>()         // best frequency of any word that begins this way
  constructor(list: string, own: Iterable<string> = []) {
    for (const l of list.split('\n')) { const [k, ...w] = l.split(' '); for (const x of w) this.f.set(x, +k / 10) }
    for (const t of [...URDU_TERMS.keys(), ...URDU_NUMBERS.keys(), ...own]) for (const x of fix(t).split(' ')) if (x) this.f.set(x, Math.max(6, this.f.get(x) ?? 0))
    for (const [w, z] of this.f) for (let i = 1; i <= w.length; i++) { const k = w.slice(0, i); if (z > (this.pre.get(k) ?? 0)) this.pre.set(k, z) }
  }
  /** Natural log of the word's probability; unknown words cost more the longer they are. */
  score(w: string) { const z = this.f.get(w); return z !== undefined ? (z - 9) * Math.LN10 : -22 - 1.2 * w.length }
  /** The best an unfinished word can still become, so that unfinished and finished words compete fairly. */
  ahead(w: string) { if (!w) return 0; const z = this.pre.get(w); return z !== undefined ? (z - 9) * Math.LN10 : -22 - 1.2 * w.length }
  has(w: string) { return this.f.has(w) }
}

export interface BeamOpt { width: number; alpha: number; beta: number }
/** Best word sequence for the model's letter probabilities, weighing sound against how common each word is. */
export function beamSearch(l: Float32Array, T: number, V: number, toks: string[], blank: number, words: Words, o: BeamOpt = { width: 24, alpha: 0.7, beta: 2.5 }) {
  interface B { s: string; last: number; word: string; b: number; nb: number; lm: number }
  const add = (a: number, b: number) => (a === -Infinity ? b : b === -Infinity ? a : a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b)))
  const space = toks.indexOf(' ')
  let beams: B[] = [{ s: '', last: -1, word: '', b: 0, nb: -Infinity, lm: 0 }]
  const total = (x: B) => add(x.b, x.nb) + x.lm + (x.word ? o.alpha * words.ahead(x.word) + o.beta : 0)
  for (let t = 0; t < T; t++) {
    const row = t * V
    // silence frames change nothing
    if (l[row + blank] > -0.005) { for (const x of beams) { x.b = add(x.b, x.nb) + l[row + blank]; x.nb = -Infinity } continue }
    const cand: number[] = []
    for (let i = 0; i < V; i++) if (i !== blank && (i === space || l[row + i] > -7) && toks[i]) cand.push(i)
    const next = new Map<string, B>()
    const put = (s: string, last: number, word: string, lm: number) => { let n = next.get(s); if (!n) next.set(s, (n = { s, last, word, b: -Infinity, nb: -Infinity, lm })); return n }
    for (const x of beams) {
      const all = add(x.b, x.nb), stay = put(x.s, x.last, x.word, x.lm)
      stay.b = add(stay.b, all + l[row + blank])
      if (x.last >= 0) stay.nb = add(stay.nb, x.nb + l[row + x.last])
      for (const c of cand) {
        if (c === space && !x.word) continue
        const p = l[row + c] + (c === x.last ? x.b : all)
        if (p === -Infinity) continue
        const n = c === space ? put(x.s + ' ', c, '', x.lm + o.alpha * words.score(x.word) + o.beta) : put(x.s + toks[c], c, x.word + toks[c], x.lm)
        n.nb = add(n.nb, p)
      }
    }
    beams = [...next.values()].sort((a, b) => total(b) - total(a)).slice(0, o.width)
  }
  for (const x of beams) if (x.word) x.lm += o.alpha * words.score(x.word) + o.beta
  beams.sort((a, b) => add(b.b, b.nb) + b.lm - add(a.b, a.nb) - a.lm)
  return { text: beams[0].s.trim(), ac: add(beams[0].b, beams[0].nb) }
}

/** Meta Omnilingual speech model, limited to Urdu letters. */
export class Omni {
  private constructor(private ort: OrtLike, private s: Ort.InferenceSession, private toks: string[], private words: Words) {}
  static async create(ort: OrtLike, f: { model: Uint8Array; tokens: string; words: string; own?: string[] }, so: Ort.InferenceSession.SessionOptions) {
    return new Omni(ort, await ort.InferenceSession.create(f.model, so), Omni.tokens(f.tokens), new Words(f.words, f.own))
  }
  static tokens(t: string) {
    const toks: string[] = []
    for (const l of t.split('\n')) { const i = l.lastIndexOf(' '); if (i < 0) continue; const w = l.slice(0, i); if (w === ' ' || /^[\u0621-\u064a\u0679-\u06d3]$/.test(w)) toks[+l.slice(i + 1)] = fix(w) }
    return toks
  }
  async dispose() { await this.s.release() }
  /** Earlier clear Urdu speech. Played before a piece in which the model lost track of the language, it brings the model back. */
  private clear: Float32Array | null = null
  async run(x: Float32Array, lang: string): Promise<AsrResult> {
    const known = this.last?.x === x ? this.last.r : null
    this.last = null
    if (x.length < SR * 0.4) { const p = new Float32Array(SR * 0.4); p.set(x); x = p }
    let r = known ?? await this.hear(x)
    if (r.foreign > 0.25 && this.clear) { const q = await this.hear(x, this.clear); if (q.foreign < r.foreign) r = q }
    if (r.foreign < 0.05 && r.avg > -0.4 && x.length > 1.5 * SR && x.length < 6 * SR) this.clear = x.slice()
    const reasons = [...(r.avg < -0.6 ? ['Low recognition confidence'] : []), ...(r.foreign > 0.25 ? ['Possibly a language that was not selected'] : [])]
    return { text: '', original: r.text, lang, langProb: 1, avgLogProb: r.avg, noSpeech: 0, compression: 1, uncertain: reasons.length > 0, reasons }
  }
  private last: { x: Float32Array; r: { text: string; avg: number; foreign: number } } | null = null
  /** How much of this speech (0 to 1) the model writes in letters that are not Urdu. English comes out in Latin letters. */
  async foreign(x: Float32Array) { const r = await this.hear(x); this.last = { x, r }; return r.foreign }
  private async hear(x: Float32Array, before?: Float32Array) {
    const lead = before ? Math.floor(before.length / 320) * 320 : 0
    if (before) { const j = new Float32Array(lead + x.length); j.set(before.subarray(0, lead)); j.set(x, lead); x = j }
    let m = 0, v = 0
    for (const a of x) m += a
    m /= x.length
    for (const a of x) v += (a - m) ** 2
    const sd = Math.sqrt(v / x.length + 1e-5), y = new Float32Array(x.length)
    for (let i = 0; i < x.length; i++) y[i] = (x[i] - m) / sd
    const out = (await this.s.run({ x: new this.ort.Tensor('float32', y, [1, y.length]) })).logits, V = out.dims[2]
    const l = (out.data as Float32Array).subarray(Math.min(out.dims[1], lead / 320) * V), T = l.length / V
    let conf = 0, n = 0, odd = 0
    for (let t = 0; t < T; t++) {
      const o = t * V; let mx = -Infinity, k = 0, z = 0
      for (let i = 0; i < V; i++) if (l[o + i] > mx) { mx = l[o + i]; k = i }
      for (let i = 0; i < V; i++) z += Math.exp(l[o + i] - mx)
      const lz = mx + Math.log(z)
      for (let i = 0; i < V; i++) l[o + i] -= lz
      if (k !== 0) { conf += mx - lz; n++; if (!this.toks[k]) odd++ }
    }
    return { text: beamSearch(l, T, V, this.toks, 0, this.words).text, avg: n ? conf / n : -9, foreign: n ? odd / n : 0 }
  }
}
