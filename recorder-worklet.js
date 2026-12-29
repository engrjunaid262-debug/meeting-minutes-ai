// Resamples the microphone to 16 kHz mono and hands over 16-bit blocks. Runs on the audio thread.
class Rec extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 16000
    const half = 24, cut = Math.min(1, 1 / this.ratio) * 0.94
    this.half = Math.ceil(half * Math.max(1, this.ratio))
    this.phases = 64
    this.table = []
    for (let p = 0; p <= this.phases; p++) {
      const row = new Float32Array(this.half * 2)
      let sum = 0
      for (let i = 0; i < row.length; i++) {
        const x = i - this.half + 1 - p / this.phases
        const s = x === 0 ? 1 : Math.sin(Math.PI * x * cut) / (Math.PI * x * cut)
        row[i] = s * (0.5 + 0.5 * Math.cos((Math.PI * x) / (this.half + 1))); sum += row[i]
      }
      for (let i = 0; i < row.length; i++) row[i] /= sum
      this.table.push(row)
    }
    this.hist = new Float32Array(this.half * 2); this.pos = this.half
    this.out = new Int16Array(3200); this.n = 0; this.on = true; this.sq = 0; this.pk = 0
    this.port.onmessage = e => { if (e.data === 'pause') { this.on = false; this.send() } else if (e.data === 'resume') this.on = true; else if (e.data === 'end') { this.send(); this.port.postMessage({ end: true }); this.dead = true } }
  }
  send() {
    if (!this.n) return
    const b = this.out.slice(0, this.n)
    this.port.postMessage({ pcm: b, rms: Math.sqrt(this.sq / this.n), peak: this.pk }, [b.buffer])
    this.n = 0; this.sq = 0; this.pk = 0
  }
  process(inputs) {
    if (this.dead) return false
    const ch = inputs[0]
    const len = ch[0] ? ch[0].length : 128
    const buf = new Float32Array(this.hist.length + len)
    buf.set(this.hist)
    for (const c of ch) for (let i = 0; i < c.length; i++) buf[this.hist.length + i] += c[i] / ch.length
    let p = this.pos
    while (p + this.half < buf.length) {
      const i0 = Math.floor(p), row = this.table[Math.round((p - i0) * this.phases)]
      let s = 0
      const st = i0 - this.half + 1
      for (let i = 0; i < row.length; i++) s += buf[st + i] * row[i]
      if (this.on) {
        const v = Math.max(-1, Math.min(1, s))
        this.out[this.n++] = Math.round(v * 32767); this.sq += v * v; if (Math.abs(v) > this.pk) this.pk = Math.abs(v)
        if (this.n === this.out.length) this.send()
      }
      p += this.ratio
    }
    this.hist = buf.slice(buf.length - this.half * 2); this.pos = p - (buf.length - this.half * 2)
    return true
  }
}
registerProcessor('mm-recorder', Rec)
