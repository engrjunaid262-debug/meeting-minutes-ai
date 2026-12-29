import type * as Ort from 'onnxruntime-web'
import { SR, kaldiFbank } from './dsp'
import type { OrtLike } from './whisper'

const SHIFT = 270            // samples per frame of the segmentation model
const WIN = 160000           // 10 s window
const HOPF = 296             // frames between windows
const HOP = HOPF * SHIFT     // ~5 s
const F = (sec: number) => Math.round((sec * SR) / SHIFT)

export interface Piece { start: number; end: number }                       // sample positions
export interface Turn { start: number; end: number; slot: number; overlap: number; pieces: Piece[] }

const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]

/** Finds speech and speaker changes in a continuous stream. Feed audio with push(), finish with flush(). */
export class TurnFinder {
  private buf = new Float32Array(0)
  private bufStart = 0            // absolute sample of buf[0]
  private nextWin = 0             // index of the next window
  private act: Float32Array[] = []// per absolute frame: [spk0, spk1, spk2]
  private actBase = 0             // absolute frame of act[0]
  private done = 0                // absolute frame up to which turns were emitted

  constructor(private ort: OrtLike, private sess: Ort.InferenceSession, startSample = 0) {
    // resume support: windows are aligned to the resume point
    this.origin = startSample
    this.bufStart = startSample
  }
  private origin: number

  /** Absolute sample up to which every turn has been emitted. */
  get settled() { return this.origin + this.done * SHIFT }

  async push(pcm: Float32Array): Promise<Turn[]> {
    const b = new Float32Array(this.buf.length + pcm.length)
    b.set(this.buf); b.set(pcm, this.buf.length)
    this.buf = b
    const out: Turn[] = []
    while (this.origin + this.nextWin * HOP + WIN <= this.bufStart + this.buf.length) {
      await this.window(false)
      out.push(...this.collect(this.nextWin * HOPF, false))
    }
    return out
  }

  async flush(): Promise<Turn[]> {
    const end = this.bufStart + this.buf.length
    while (this.origin + this.nextWin * HOP < end - 400 && (this.nextWin === 0 || this.origin + (this.nextWin - 1) * HOP + WIN < end)) await this.window(true)
    return this.collect(Math.floor((end - this.origin) / SHIFT), true)
  }

  private async window(pad: boolean) {
    const s0 = this.origin + this.nextWin * HOP
    const x = new Float32Array(WIN)
    const src = this.buf.subarray(s0 - this.bufStart, s0 - this.bufStart + WIN)
    x.set(src)
    // The model expects a comfortable speech level.
    let pk = 1e-4
    for (let i = 0; i < src.length; i += 7) { const a = Math.abs(src[i]); if (a > pk) pk = a }
    const g = Math.min(12, 0.5 / pk)
    if (g > 1.2) for (let i = 0; i < x.length; i++) x[i] *= g
    const r = await this.sess.run({ x: new this.ort.Tensor('float32', x, [1, 1, WIN]) })
    const y = r.y.data as Float32Array
    const n = r.y.dims[1]
    const cur: Float32Array[] = []
    for (let i = 0; i < n; i++) {
      const p = Array.from(y.subarray(i * 7, i * 7 + 7), Math.exp)
      cur.push(Float32Array.of(p[1] + p[4] + p[5], p[2] + p[4] + p[6], p[3] + p[5] + p[6]))
    }
    const base = this.nextWin * HOPF
    const have = this.actBase + this.act.length
    let perm = PERMS[0]
    if (have > base) {
      let best = -Infinity
      for (const p of PERMS) {
        let s = 0
        for (let i = 0; i < have - base && i < n; i++) { const a = this.act[base - this.actBase + i]; for (let k = 0; k < 3; k++) s += a[k] * cur[i][p[k]] }
        if (s > best) { best = s; perm = p }
      }
    }
    for (let i = 0; i < n; i++) {
      const c = Float32Array.of(cur[i][perm[0]], cur[i][perm[1]], cur[i][perm[2]])
      const j = base + i - this.actBase
      if (j < this.act.length) { const a = this.act[j]; const w = i / Math.max(1, have - base); for (let k = 0; k < 3; k++) a[k] = a[k] * (1 - w) + c[k] * w }
      else this.act.push(c)
    }
    this.nextWin++
    void pad
    // drop audio that no later window needs
    const keepFrom = this.origin + this.nextWin * HOP
    if (keepFrom > this.bufStart) {
      const cut = Math.min(this.buf.length, keepFrom - this.bufStart)
      this.buf = this.buf.slice(cut); this.bufStart += cut
    }
  }

  /** Emit turns that are certainly finished before frame `upto`. */
  private collect(upto: number, final: boolean): Turn[] {
    upto = Math.min(upto, this.actBase + this.act.length)
    const n = upto - this.done
    if (n <= 0) return []
    const off = this.done - this.actBase
    const lab = new Int8Array(n), ov = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      const a = this.act[off + i]
      let m = 0
      if (a[1] > a[m]) m = 1
      if (a[2] > a[m]) m = 2
      lab[i] = a[m] > 0.45 ? m : -1
      ov[i] = (a[0] > 0.5 ? 1 : 0) + (a[1] > 0.5 ? 1 : 0) + (a[2] > 0.5 ? 1 : 0) > 1 ? 1 : 0
    }
    let runs = toRuns(lab)
    // remove blips: very short speech, and very short speaker flips
    runs = absorb(runs, F(0.22), r => r.l >= 0)
    runs = absorb(runs, F(0.18), r => r.l < 0)
    // pieces: speech of one slot, split at pauses
    const pieces = runs.filter(r => r.l >= 0)
    const turns: Turn[] = []
    // short remarks stay together; once a turn is long enough, the next natural pause ends it so that live text keeps up
    const MAX = F(20), gap = (len: number) => (len > F(6) ? F(0.45) : F(1.4))
    for (const p of pieces.flatMap(p => splitLong(p, F(24), i => { const a = this.act[off + i]; return Math.max(a[0], a[1], a[2]) }))) {
      const t = turns[turns.length - 1] as any
      const ps = { start: p.s, end: p.e }
      if (t && t.slot === p.l && p.s - t.end <= gap(t.end - t.start) && p.e - t.start <= MAX) { t.pieces.push(ps); t.end = p.e }
      else turns.push({ start: p.s, end: p.e, slot: p.l, overlap: 0, pieces: [ps] })
    }
    // the last turn may continue in the next window
    let keep = turns
    let doneTo = n
    if (!final && turns.length) {
      const last = turns[turns.length - 1]
      if (n - last.end <= gap(last.end - last.start) && n - last.start < MAX) { keep = turns.slice(0, -1); doneTo = Math.max(0, last.start - F(0.1)) }
      else if (n - last.end < F(0.3)) doneTo = last.end
    }
    const abs = (f: number) => this.origin + (this.done + f) * SHIFT
    const res = keep.filter(t => t.end - t.start >= F(0.3)).map(t => {
      let o = 0
      for (let i = t.start; i < t.end; i++) o += ov[i]
      return { start: abs(t.start), end: abs(t.end), slot: t.slot, overlap: o / (t.end - t.start), pieces: t.pieces.map(p => ({ start: abs(p.start), end: abs(p.end) })) }
    })
    this.done += doneTo
    const drop = Math.min(this.done, this.nextWin * HOPF) - this.actBase
    if (drop > 0) { this.act.splice(0, drop); this.actBase += drop }
    return res
  }
}

interface Run { l: number; s: number; e: number }
function toRuns(lab: Int8Array): Run[] {
  const r: Run[] = []
  for (let i = 0; i < lab.length; i++) {
    const p = r[r.length - 1]
    if (p && p.l === lab[i]) p.e = i + 1
    else r.push({ l: lab[i], s: i, e: i + 1 })
  }
  return r
}
function absorb(runs: Run[], min: number, pick: (r: Run) => boolean): Run[] {
  const out: Run[] = []
  runs.forEach((r, i) => {
    const prev = out[out.length - 1]
    const next = runs[i + 1]
    let l = r.l
    if (pick(r) && r.e - r.s < min && prev && next) l = prev.l === next.l ? prev.l : r.l >= 0 ? (prev.l >= 0 ? prev.l : next.l) : r.l
    if (prev && prev.l === l) prev.e = r.e
    else out.push({ l, s: r.s, e: r.e })
  })
  return out
}
function splitLong(r: Run, max: number, p: (i: number) => number): Run[] {
  if (r.e - r.s <= max) return [r]
  // cut at the least speech-like point in the later part
  let at = r.s + max - 1, v = Infinity
  for (let i = r.s + (max >> 1); i < r.s + max; i++) { let s = 0; for (let k = -4; k <= 4; k++) s += p(i + k); if (s < v) { v = s; at = i } }
  return [{ l: r.l, s: r.s, e: at }, ...splitLong({ l: r.l, s: at, e: r.e }, max, p)]
}

export async function embed(ort: OrtLike, sess: Ort.InferenceSession, x: Float32Array): Promise<Float32Array | null> {
  if (x.length < SR * 0.5) return null
  const max = SR * 10
  const y = x.length > max ? x.subarray((x.length - max) >> 1, ((x.length - max) >> 1) + max) : x
  const { data, frames } = kaldiFbank(y)
  const r = await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', data, [1, frames, 80]) })
  const e = Float32Array.from(r[sess.outputNames[0]].data as Float32Array)
  let n = 0
  for (const v of e) n += v * v
  n = Math.sqrt(n) || 1
  for (let i = 0; i < e.length; i++) e[i] /= n
  return e
}

const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }

/** Average-linkage clustering of voice prints. Returns a speaker number per item, in order of first appearance. */
export function clusterSpeakers(items: { emb: Float32Array | null; dur: number }[], opt: { threshold?: number; count?: number } = {}): number[] {
  const thr = opt.threshold ?? 0.42
  // reliable voice prints form the clusters; short remarks are attached afterwards
  const strong = items.map((it, i) => i).filter(i => items[i].emb && items[i].dur >= 1.6)
  const base = strong.length ? strong : items.map((_, i) => i).filter(i => items[i].emb)
  // cap the cubic step for very long meetings: pre-merge through centroids beyond 700 items
  const LIM = 700
  const seeds = base.length > LIM ? base.filter((_, k) => k % Math.ceil(base.length / LIM) === 0) : base
  let cl = seeds.map(i => ({ idx: [i], sum: Float32Array.from(items[i].emb!), n: 1 }))
  const sim: number[][] = cl.map(a => cl.map(b => dot(a.sum, b.sum)))
  while (cl.length > 1) {
    let bi = -1, bj = -1, bv = -Infinity
    for (let i = 0; i < cl.length; i++) for (let j = i + 1; j < cl.length; j++) if (sim[i][j] > bv) { bv = sim[i][j]; bi = i; bj = j }
    if (opt.count ? cl.length <= opt.count : bv < thr) break
    const a = cl[bi], b = cl[bj]
    for (let k = 0; k < cl.length; k++) if (k !== bi && k !== bj) sim[bi][k] = sim[k][bi] = (sim[bi][k] * a.n + sim[bj][k] * b.n) / (a.n + b.n)
    for (let i = 0; i < a.sum.length; i++) a.sum[i] += b.sum[i]
    a.n += b.n; a.idx.push(...b.idx)
    cl.splice(bj, 1); sim.splice(bj, 1); sim.forEach(r => r.splice(bj, 1))
  }
  const cent = cl.map(c => { const v = Float32Array.from(c.sum); const n = Math.sqrt(dot(v, v)) || 1; return v.map(q => q / n) })
  const lab = new Array(items.length).fill(-1)
  cl.forEach((c, k) => c.idx.forEach(i => (lab[i] = k)))
  items.forEach((it, i) => {
    if (lab[i] >= 0 || !it.emb || !cent.length) return
    let b = 0, v = -Infinity
    cent.forEach((c, k) => { const s = dot(c, it.emb!); if (s > v) { v = s; b = k } })
    lab[i] = b
  })
  for (let i = 0; i < lab.length; i++) if (lab[i] < 0) lab[i] = i ? lab[i - 1] : 0
  const map = new Map<number, number>()
  return lab.map(l => { if (!map.has(l)) map.set(l, map.size); return map.get(l)! })
}
