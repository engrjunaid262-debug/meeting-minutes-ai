import type * as Ort from 'onnxruntime-web'
import { kaldiFbank, SR } from './dsp'
import type { AsrResult, OrtLike } from './whisper'
import { whisperCode } from './languages'

/** Languages the SenseVoice model recognises (vocabulary ids of its language tags). */
const LANG: Record<string, { id: number; tags: number[] }> = { zh: { id: 3, tags: [24884, 24888] }, en: { id: 4, tags: [24885] }, ja: { id: 11, tags: [24892] }, ko: { id: 12, tags: [24896] } }
const NOSPEECH = 24992, WITH_ITN = 14
export const senseSupports = (app: string) => whisperCode(app) in LANG

export interface Heard { w: string; at: number }
const ASIAN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/
/** Finds the moments where recognised text changes between English and an Asian script. A borrowed word or two is not a change. */
export function switchesIn(h: Heard[]): { at: number; en: boolean }[] {
  const runs: { en: boolean; n: number; a: number; b: number }[] = []
  const add = (r: { en: boolean; n: number; a: number; b: number }) => { const l = runs[runs.length - 1]; if (l && l.en === r.en) { l.n += r.n; l.b = r.b } else runs.push({ ...r }) }
  for (const { w, at } of h) {
    const en = !ASIAN.test(w)
    if (en && !/[a-z]/i.test(w)) continue
    const l = runs[runs.length - 1], n = en && !w.startsWith('▁') && l?.en ? 0 : 1      // word pieces count once
    add({ en, n, a: at, b: at })
  }
  // two words count as well when a pause separates them at the beginning or the end
  const apart = (i: number) => runs[i].n === 2 && ((i === 0 && runs[1]?.a - runs[0].b > 0.5) || (i > 0 && i === runs.length - 1 && runs[i].a - runs[i - 1].b > 0.5))
  const big = runs.filter((r, i) => r.n >= 3 || apart(i)); runs.length = 0; big.forEach(add)
  return runs.length < 2 ? [] : runs.map((r, i) => ({ en: r.en, at: i ? (runs[i - 1].b + r.a) / 2 : 0 }))
}

/** Fast single-pass recogniser for English, Chinese, Japanese and Korean. */
export class SenseVoice {
  private constructor(private ort: OrtLike, private s: Ort.InferenceSession, private toks: string[], private cmvn: { neg_mean: number[]; inv_stddev: number[] }) {}
  static async create(ort: OrtLike, f: { model: Uint8Array; tokens: string; cmvn: string }, so: Ort.InferenceSession.SessionOptions) {
    const toks: string[] = []
    for (const l of f.tokens.split('\n')) { const i = l.lastIndexOf(' '); if (i > 0) toks[+l.slice(i + 1)] = l.slice(0, i) }
    return new SenseVoice(ort, await ort.InferenceSession.create(f.model, so), toks, JSON.parse(f.cmvn))
  }
  async dispose() { await this.s.release() }

  private async forward(x: Float32Array, lang: number) {
    if (x.length < SR * 0.4) { const p = new Float32Array(SR * 0.4); p.set(x); x = p }
    const { data, frames } = kaldiFbank(x, { hamming: true, raw: true })
    const M = 7, N = 6, T = Math.floor((frames - M) / N) + 1, D = 560
    const f = new Float32Array(T * D)
    const { neg_mean, inv_stddev } = this.cmvn
    for (let t = 0; t < T; t++) for (let d = 0; d < D; d++) f[t * D + d] = (data[t * N * 80 + d] + neg_mean[d]) * inv_stddev[d]
    const i32 = (v: number) => new this.ort.Tensor('int32', Int32Array.of(v), [1])
    const r = await this.s.run({ x: new this.ort.Tensor('float32', f, [1, T, D]), x_length: i32(T), language: i32(lang), text_norm: i32(WITH_ITN) })
    return { l: r.logits.data as Float32Array, T: r.logits.dims[1], V: r.logits.dims[2] }
  }
  private pick(l: Float32Array, langs: [string, string]) {
    const sc = (a: string) => Math.max(...LANG[whisperCode(a)].tags.map(t => l[t]))
    const pa = 1 / (1 + Math.exp(sc(langs[1]) - sc(langs[0])))
    return pa >= 0.5 ? { lang: langs[0], p: pa } : { lang: langs[1], p: 1 - pa }
  }
  async detect(x: Float32Array, langs: [string, string]) {
    return this.pick((await this.forward(x, 0)).l, langs)
  }

  async run(x: Float32Array, langs: [string, string], forceLang?: string): Promise<AsrResult> {
    let r = await this.forward(x, forceLang ? LANG[whisperCode(forceLang)].id : 0)
    const picked = forceLang ? { lang: forceLang, p: 1 } : this.pick(r.l, langs)
    // when free detection chose a language outside the pair, decode again with the right one
    if (!forceLang) {
      let b = 24884
      for (let i = 24884; i <= 24992; i++) if (r.l[i] > r.l[b]) b = i
      if (b !== NOSPEECH && !LANG[whisperCode(picked.lang)].tags.includes(b)) r = await this.forward(x, LANG[whisperCode(picked.lang)].id)
    }
    const { l, T, V } = r
    const soft = (row: number, id: number) => { let m = -Infinity, z = 0; for (let i = 0; i < V; i++) m = Math.max(m, l[row + i]); for (let i = 0; i < V; i++) z += Math.exp(l[row + i] - m); return Math.exp(l[row + id] - m) / z }
    const noSpeech = soft(0, NOSPEECH)
    let prev = -1, s = '', sum = 0, n = 0
    const heard: Heard[] = []
    for (let t = 4; t < T; t++) {
      const row = t * V
      let b = 0
      for (let i = 1; i < V; i++) if (l[row + i] > l[row + b]) b = i
      if (b !== prev && b !== 0) {
        const w = this.toks[b] ?? ''
        if (!w.startsWith('<|')) { s += w; heard.push({ w, at: (t - 4) * 0.06 }); sum += Math.log(soft(row, b) + 1e-9); n++ }
      }
      prev = b
    }
    let text = s.replace(/▁/g, ' ').replace(/\s+/g, ' ').replace(/ ([,.?!%])/g, '$1').trim()
    const avg = n ? sum / n : -9
    if (noSpeech > 0.7 || !/[\p{L}\p{N}]/u.test(text)) text = ''
    const reasons: string[] = []
    if (avg < -0.45) reasons.push('Low recognition confidence')
    if (picked.p < 0.7) reasons.push('Language not certain')
    const en = whisperCode(picked.lang) === 'en'
    return { text: en ? text : '', original: en ? undefined : text, lang: picked.lang, langProb: picked.p, avgLogProb: avg, noSpeech, compression: 1, uncertain: reasons.length > 0, reasons, switches: langs.some(a => whisperCode(a) === 'en') ? switchesIn(heard) : undefined }
  }
}
