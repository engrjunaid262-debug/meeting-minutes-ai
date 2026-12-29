import type { Session } from './vault'
import { RATE } from './recorder'

/** Plays the encrypted recording piece by piece, so a two hour meeting never sits in memory. */
export class Player {
  private ctx?: AudioContext
  private starts: number[] = []; private sizes: number[] = []
  private from = 0; private t0 = 0; private gen = 0
  private live = new Set<AudioBufferSourceNode>()
  playing = false; speed = 1; duration = 0
  constructor(private s: Session, private id: string, private on: (pos: number, playing: boolean) => void) {}
  async load() { this.sizes = await this.s.audioIndex(this.id); let a = 0; this.starts = this.sizes.map(n => { const s = a; a += n; return s }); this.duration = a / RATE; return this.duration }
  get position() { return this.playing && this.ctx ? Math.min(this.duration, this.from + Math.max(0, this.ctx.currentTime - this.t0) * this.speed) : this.from }
  async play(at = this.position) {
    const g = ++this.gen
    this.halt()
    this.ctx ??= new AudioContext()
    await this.ctx.resume()
    if (at >= this.duration - 0.05) at = 0
    this.from = at; this.playing = true
    let i = this.starts.findIndex((s, k) => at * RATE < s + this.sizes[k])
    if (i < 0) return this.pause()
    let when = this.ctx.currentTime + 0.08, off = at - this.starts[i] / RATE
    this.t0 = when
    this.tick(g)
    while (i < this.sizes.length && g === this.gen) {
      if (when - this.ctx.currentTime > 8) { await new Promise(r => setTimeout(r, 400)); continue }
      const pcm = await this.s.audio(this.id, i)
      if (g !== this.gen) return
      if (pcm?.length) {
        const b = this.ctx.createBuffer(1, pcm.length, RATE), d = b.getChannelData(0)
        for (let k = 0; k < pcm.length; k++) d[k] = pcm[k] / 32768
        const n = this.ctx.createBufferSource(); n.buffer = b; n.playbackRate.value = this.speed; n.connect(this.ctx.destination)
        n.start(when, off); this.live.add(n); n.onended = () => this.live.delete(n)
        when += (pcm.length / RATE - off) / this.speed
      }
      off = 0; i++
    }
  }
  private tick(g: number) { if (g !== this.gen || !this.playing) return; const p = this.position; this.on(p, true); if (p >= this.duration) return this.pause(0); setTimeout(() => this.tick(g), 150) }
  private halt() { this.live.forEach(n => { n.onended = null; try { n.stop() } catch { /* not started */ } }); this.live.clear() }
  pause(at = this.position) { this.gen++; this.halt(); this.from = at; this.playing = false; this.on(at, false) }
  seek(t: number) { t = Math.max(0, Math.min(this.duration, t)); if (this.playing) void this.play(t); else { this.from = t; this.on(t, false) } }
  setSpeed(v: number) { const p = this.position, was = this.playing; if (was) this.pause(p); this.speed = v; if (was) void this.play(p) }
  dispose() { this.gen++; this.halt(); this.playing = false; void this.ctx?.close().catch(() => {}) }
}
export async function wavBlob(s: Session, id: string): Promise<Blob> {
  const idx = await s.audioIndex(id), n = idx.reduce((a, b) => a + b, 0)
  const h = new DataView(new ArrayBuffer(44)), str = (o: number, t: string) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); h.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true); h.setUint32(24, RATE, true); h.setUint32(28, RATE * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); str(36, 'data'); h.setUint32(40, n * 2, true)
  const parts: BlobPart[] = [h.buffer]
  for (let i = 0; i < idx.length; i++) { const p = await s.audio(id, i); if (p) parts.push(new Blob([p as Int16Array<ArrayBuffer>])) }
  return new Blob(parts, { type: 'audio/wav' })
}
