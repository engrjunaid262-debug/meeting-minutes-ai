/** Signal processing used by the local speech models. No dependencies. */
export const SR = 16000

/** In-place radix-2 FFT. re/im length must be a power of two. */
export function fft(re: Float32Array, im: Float32Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t
      t = im[i]; im[i] = im[j]; im[j] = t
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const half = len >> 1
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k)
      for (let i = k; i < n; i += len) {
        const j = i + half
        const xr = re[j] * wr - im[j] * wi
        const xi = re[j] * wi + im[j] * wr
        re[j] = re[i] - xr; im[j] = im[i] - xi
        re[i] += xr; im[i] += xi
      }
    }
  }
}

// ---------- Whisper log-mel (n_fft 400, hop 160, slaney mel, 80 bins) ----------
const NF = 400, HOP = 160, BINS = 201
let wm: { cos: Float32Array; sin: Float32Array; fb: { s: number; w: Float32Array }[] } | null = null

function slaneyMel(nMels: number) {
  const fsp = 200 / 3, minLog = 1000, minLogMel = minLog / fsp, logstep = Math.log(6.4) / 27
  const h2m = (f: number) => (f >= minLog ? minLogMel + Math.log(f / minLog) / logstep : f / fsp)
  const m2h = (m: number) => (m >= minLogMel ? minLog * Math.exp(logstep * (m - minLogMel)) : m * fsp)
  const maxMel = h2m(SR / 2)
  const pts = Array.from({ length: nMels + 2 }, (_, i) => m2h((maxMel * i) / (nMels + 1)))
  return Array.from({ length: nMels }, (_, m) => {
    const [l, c, r] = [pts[m], pts[m + 1], pts[m + 2]]
    const enorm = 2 / (r - l)
    let s = -1
    const w: number[] = []
    for (let k = 0; k < BINS; k++) {
      const f = (k * SR) / NF
      const v = Math.max(0, Math.min((f - l) / (c - l), (r - f) / (r - c))) * enorm
      if (v > 0) { if (s < 0) s = k; w.push(v) } else if (s >= 0) break
    }
    return { s: Math.max(0, s), w: Float32Array.from(w) }
  })
}

function whisperTables() {
  if (wm) return wm
  // Windowed DFT folded on the symmetric Hann window.
  const cos = new Float32Array(BINS * NF), sin = new Float32Array(BINS * NF)
  for (let n = 0; n < NF; n++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / NF)
    for (let k = 0; k < BINS; k++) {
      const a = (2 * Math.PI * ((k * n) % NF)) / NF
      cos[k * NF + n] = Math.cos(a) * win
      sin[k * NF + n] = Math.sin(a) * win
    }
  }
  return (wm = { cos, sin, fb: slaneyMel(80) })
}

/** Returns [80 x T] log-mel for the samples, followed by `tailFrames` of silence. */
export function whisperMel(x: Float32Array, tailFrames: number): { data: Float32Array; frames: number } {
  const { cos, sin, fb } = whisperTables()
  const total = Math.floor(x.length / HOP)
  const frames = Math.min(3000, total + tailFrames)
  const nM = 80
  const mel = new Float32Array(nM * frames).fill(-10)
  const buf = new Float32Array(NF)
  const pow = new Float32Array(BINS)
  let max = -Infinity
  const at = (i: number) => (i < 0 ? x[Math.min(x.length - 1, -i)] : i < x.length ? x[i] : 0)
  for (let t = 0; t < Math.min(total + 2, frames); t++) {
    for (let n = 0; n < NF; n++) buf[n] = at(t * HOP - NF / 2 + n) || 0
    for (let k = 0; k < BINS; k++) {
      let a = 0, b = 0
      const o = k * NF
      for (let n = 0; n < NF; n++) { a += buf[n] * cos[o + n]; b += buf[n] * sin[o + n] }
      pow[k] = a * a + b * b
    }
    for (let m = 0; m < nM; m++) {
      const { s, w } = fb[m]
      let e = 0
      for (let i = 0; i < w.length; i++) e += pow[s + i] * w[i]
      const v = Math.log10(Math.max(1e-10, e))
      mel[m * frames + t] = v
      if (v > max) max = v
    }
  }
  const floor = Math.max(max, -10) - 8
  for (let i = 0; i < mel.length; i++) mel[i] = (Math.max(mel[i], floor) + 4) / 4
  return { data: mel, frames }
}

// ---------- Kaldi fbank (25/10 ms, povey window, 80 mel) for speaker embeddings ----------
let kd: Record<string, { win: Float32Array; fb: { s: number; w: Float32Array }[] }> = {}
/** `hamming` + `raw` match the SenseVoice front end; the defaults match the speaker model. */
export function kaldiFbank(x: Float32Array, o: { hamming?: boolean; raw?: boolean } = {}): { data: Float32Array; frames: number } {
  const L = 400, S = 160, N = 512, M = 80
  const key = o.hamming ? 'h' : 'p'
  if (!kd[key]) {
    const win = new Float32Array(L)
    for (let i = 0; i < L; i++) { const c = Math.cos((2 * Math.PI * i) / (L - 1)); win[i] = o.hamming ? 0.54 - 0.46 * c : Math.pow(0.5 - 0.5 * c, 0.85) }
    const mel = (f: number) => 1127 * Math.log(1 + f / 700)
    const lo = mel(20), hi = mel(SR / 2), d = (hi - lo) / (M + 1)
    const fb = Array.from({ length: M }, (_, m) => {
      const l = lo + m * d, c = l + d, r = c + d
      let s = -1
      const w: number[] = []
      for (let k = 0; k < N / 2; k++) {
        const v = mel((k * SR) / N)
        if (v > l && v < r) { if (s < 0) s = k; w.push(v <= c ? (v - l) / d : (r - v) / d) } else if (s >= 0) break
      }
      return { s: Math.max(0, s), w: Float32Array.from(w) }
    })
    kd[key] = { win, fb }
  }
  const { win, fb } = kd[key]
  const scale = o.raw ? 32768 : 1
  const frames = x.length < L ? 0 : 1 + Math.floor((x.length - L) / S)
  const out = new Float32Array(frames * M)
  const re = new Float32Array(N), im = new Float32Array(N)
  for (let t = 0; t < frames; t++) {
    re.fill(0); im.fill(0)
    let mean = 0
    for (let i = 0; i < L; i++) mean += x[t * S + i]
    mean /= L
    for (let i = 0; i < L; i++) re[i] = (x[t * S + i] - mean) * scale
    for (let i = L - 1; i > 0; i--) re[i] -= 0.97 * re[i - 1]
    re[0] -= 0.97 * re[0]
    for (let i = 0; i < L; i++) re[i] *= win[i]
    fft(re, im)
    for (let m = 0; m < M; m++) {
      const { s, w } = fb[m]
      let e = 0
      for (let i = 0; i < w.length; i++) e += (re[s + i] ** 2 + im[s + i] ** 2) * w[i]
      out[t * M + m] = Math.log(Math.max(1.1920929e-7, e))
    }
  }
  if (o.raw) return { data: out, frames }
  // per-utterance mean normalisation, as the embedding model expects
  for (let m = 0; m < M; m++) {
    let mean = 0
    for (let t = 0; t < frames; t++) mean += out[t * M + m]
    mean /= frames || 1
    for (let t = 0; t < frames; t++) out[t * M + m] -= mean
  }
  return { data: out, frames }
}

export function rms(x: Float32Array) {
  let s = 0
  for (let i = 0; i < x.length; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, x.length))
}

/** Lift quiet far-field speech to a workable level; never amplifies by more than 12x. */
export function normalizeLevel(x: Float32Array): Float32Array {
  const step = 800
  const levels: number[] = []
  for (let i = 0; i + step <= x.length; i += step) levels.push(rms(x.subarray(i, i + step)))
  if (!levels.length) return x
  levels.sort((a, b) => a - b)
  const loud = levels[Math.floor(levels.length * 0.9)]
  const gain = Math.min(12, 0.1 / Math.max(1e-5, loud))
  if (gain < 1.25 && gain > 0.8) return x
  const y = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) y[i] = Math.max(-1, Math.min(1, x[i] * gain))
  return y
}
