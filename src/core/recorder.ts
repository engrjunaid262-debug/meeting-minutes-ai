import type { Session } from './vault'

export const RATE = 16000
export const CHUNK = RATE * 5          // each stored piece is 5 seconds, so a crash can lose at most that much
export type MicState = 'idle' | 'starting' | 'recording' | 'paused' | 'interrupted' | 'stopped'
const desk = () => (globalThis as any).mmaiDesktop
/** On Windows, ask the system whether its privacy setting is the cause; the browser engine reports that as "in use". */
/** Set on the error when a security program is the likely cause. The recording page then shows what to do. */
export interface Blocked { names: string[]; programs: string[]; codes: string }
/** Antivirus programs that guard the microphone make Windows answer "invalid parameter" or "access denied" on every sound path. */
export const looksBlocked = (codes: string) => /wasapi(-raw)? 0x(80070057|80070005)/.test(codes) && !/0xE0000001/.test(codes)
async function micFailure(e: any): Promise<Error> {
  const codes = e?.log ? micCodes(e.log) : ''
  if (desk()?.micBlockers && looksBlocked(codes) && !/denied|restricted/.test(await desk().micStatus?.().catch(() => '') ?? '')) {
    const b = await desk().micBlockers().catch(() => ({ names: [], programs: [] }))
    return Object.assign(new Error(`${b.names.length ? b.names.join(' or ') : 'A security program'} is most likely blocking the microphone for this app. The steps are shown on this page.`), { blocked: { ...b, codes } as Blocked })
  }
  return new Error(await micProblem(e))
}
async function micProblem(e: any): Promise<string> {
  if (desk() && (e?.name === 'NotReadableError' || e?.name === 'NotAllowedError' || e?.name === 'AbortError')) {
    const st = await desk().micStatus?.().catch(() => '')
    if (st === 'denied' || st === 'restricted') return 'Windows is blocking the microphone. Open Windows Settings, Privacy & security, Microphone, and turn on microphone access, including "Let desktop apps access your microphone". Then try again.'
    const tried = e?.log ? micCodes(e.log) : ''
    if (tried.includes('0xE0000002')) return `Windows reports no active microphone. Open Windows Settings, System, Sound, and enable or connect a microphone under Input. Details: ${tried}`
    return `Windows could not start any microphone. Close programs that may be using it, such as Teams, Zoom, WhatsApp or a browser call, and check that the microphone works in Windows Settings, System, Sound. If it still fails, restart the computer. Details: ${e?.name}, ${e?.message}${tried && `. Direct recording: ${tried}`}`
  }
  return micError(e)
}
/** Shortens the direct recorder's report to one entry for each way it tried, such as "wasapi 0x80070005". */
export function micCodes(log: string): string {
  return [...new Set(log.split('\n').map(l => l.split('\t')).filter(x => x[0] === 'no').map(x => `${x[1]} ${x[2]}`))].slice(0, 8).join(', ')
}
export function micError(e: any): string {
  const ios = /iPhone|iPad/.test(navigator.userAgent)
  switch (e?.name) {
    case 'NotAllowedError': return ios ? 'Microphone access is blocked. Open Settings, find this app or Safari, and allow Microphone. Then try again.' : 'Microphone access is blocked. Click the icon beside the address, allow Microphone, and check Windows Settings, Privacy, Microphone. Then try again.'
    case 'NotFoundError': return 'No microphone was found. Connect one and try again.'
    case 'NotReadableError': return ios ? 'Another app or a call is using the microphone. Close it and try again.' : 'Windows could not start the microphone. Check Windows Settings, Privacy & security, Microphone, and turn on every microphone switch, including the one for desktop apps. Close programs that may be using it, such as Teams, Zoom or WhatsApp. Then try again.'
    default: return navigator.mediaDevices ? `The microphone could not start: ${e?.message ?? e}` : 'This page cannot use the microphone. Open the app from its secure (HTTPS) address or the installed app.'
  }
}
export async function storage() { const e = await navigator.storage?.estimate?.().catch(() => null); return e?.quota ? { free: e.quota - (e.usage ?? 0), used: e.usage ?? 0 } : null }

interface Events { state(s: MicState): void; level(rms: number, peak: number): void; time(samples: number): void; chunk(pcm: Int16Array): void; warn(msg: string | null): void; fail(msg: string): void }

/** Records to the encrypted store in 5 second pieces, independently of recognition. */
export class Recorder {
  state: MicState = 'idle'
  samples = 0
  private n = 0
  private buf = new Int16Array(CHUNK); private fill = 0
  private ctx?: AudioContext; private node?: AudioWorkletNode; private stream?: MediaStream; private lock?: any
  private writes: Promise<void> = Promise.resolve()
  private gapFrom = 0
  private writing = 0
  private zero = 0
  private direct = false                    // sound comes from the Windows recorder, not from the browser engine
  private static preferDirect = false       // it was needed once, so it is tried first from then on
  constructor(private s: Session, private id: string, private ev: Events) {}

  static async mics() { try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId) } catch { return [] } }
  private set(s: MicState) { this.state = s; this.ev.state(s) }

  async start(deviceId?: string) {
    this.set('starting')
    try {
      const idx = await this.s.audioIndex(this.id)       // continue after a crash or an earlier stop
      this.n = idx.length; this.samples = idx.reduce((a, b) => a + b, 0)
      await navigator.storage?.persist?.().catch(() => false)
      await this.openMic(deviceId)
      this.set('recording')
      this.watch(); void this.wake()
      document.addEventListener('visibilitychange', this.vis)
    } catch (e) { this.release(); this.set('idle'); throw await micFailure(e) }
  }
  private async openMic(deviceId?: string) {
    // Echo cancellation and noise suppression are tuned for one near speaker and can erase people across a table.
    this.direct = false
    if (Recorder.preferDirect && (await this.openDirect(deviceId)).ok) return
    try { this.stream = await this.openAny(deviceId) } catch (e: any) {
      if (e?.name !== 'NotReadableError' && e?.name !== 'AbortError') throw e
      const r = await this.openDirect(deviceId)
      if (!r.ok) throw Object.assign(e instanceof Error ? e : new Error(String(e)), { log: r.log })
      Recorder.preferDirect = true
      return
    }
    this.ctx = new AudioContext({ latencyHint: 'playback' })
    await this.ctx.audioWorklet.addModule(new URL('recorder-worklet.js', document.baseURI).href)
    if (this.ctx.state !== 'running') await this.ctx.resume()
    const src = this.ctx.createMediaStreamSource(this.stream)
    this.node = new AudioWorkletNode(this.ctx, 'mm-recorder', { numberOfOutputs: 1 })
    src.connect(this.node); this.node.connect(this.ctx.destination)     // output is silent; the link keeps it running
    this.node.port.onmessage = e => { if (e.data.pcm) this.take(e.data) }
    const tr = this.stream.getAudioTracks()[0]
    tr.onended = () => this.interrupt('The microphone was disconnected.')
    tr.onmute = () => { if (this.state === 'recording') this.interrupt('Another app or a call took the microphone.') }
    tr.onunmute = () => { if (this.state === 'interrupted') void this.recover() }
    this.ctx.onstatechange = () => { if ((this.ctx?.state as string) === 'interrupted') this.interrupt('The system paused the microphone.'); else if (this.ctx?.state === 'running' && this.state === 'interrupted') void this.recover() }
  }
  /** Windows only: a small program beside the app opens the microphone through Windows itself. */
  private async openDirect(deviceId?: string): Promise<{ ok: boolean; log: string }> {
    const d = desk()
    if (!d?.micOpen || d.platform !== 'win32') return { ok: false, log: '' }
    const label = deviceId ? (await Recorder.mics()).find(x => x.deviceId === deviceId)?.label ?? '' : ''
    const r = await d.micOpen(label.replace(/^(Default|Communications) - /, ''), (b: Uint8Array) => {
      if (!this.direct || this.state !== 'recording') return
      const pcm = new Int16Array(b.slice().buffer); if (!pcm.length) return
      let q = 0, peak = 0; for (const v of pcm) { q += v * v; const a = Math.abs(v); if (a > peak) peak = a }
      this.take({ pcm, rms: Math.sqrt(q / pcm.length) / 32768, peak: peak / 32768 })
    }, () => { if (this.direct) this.interrupt('The microphone was disconnected.') })
    this.direct = r.ok
    return r
  }
  /** Some Windows sound drivers refuse one mode or one entry of the device list and accept another, so every combination is tried. */
  private async openAny(deviceId?: string): Promise<MediaStream> {
    const plain = { echoCancellation: false, noiseSuppression: false }
    const get = (id: string | undefined, c: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ audio: { ...(id ? { deviceId: { exact: id } } : {}), ...c } })
    const modes: MediaTrackConstraints[] = [{ ...plain, channelCount: 1, autoGainControl: true }, { ...plain, autoGainControl: false }, {}]
    const retry = (e: any) => e?.name === 'NotReadableError' || e?.name === 'AbortError' || e?.name === 'OverconstrainedError'
    let first: any
    for (const c of modes) try { return await get(deviceId, c) } catch (e) { first ??= e; if (!retry(e)) throw e; await new Promise(r => setTimeout(r, 300)) }
    for (const d of await Recorder.mics()) {
      if (d.deviceId === deviceId || (!deviceId && d.deviceId === 'default')) continue
      for (const c of modes) try { const s = await get(d.deviceId, c); this.ev.warn(`The chosen microphone did not start. Recording with: ${d.label || 'another microphone'}.`); return s } catch { /* try the next one */ }
    }
    throw first
  }
  private take({ pcm, rms, peak }: { pcm: Int16Array; rms: number; peak: number }) {
    this.ev.level(rms, peak)
    let o = 0
    while (o < pcm.length) {
      const k = Math.min(CHUNK - this.fill, pcm.length - o)
      this.buf.set(pcm.subarray(o, o + k), this.fill); this.fill += k; o += k
      if (this.fill === CHUNK) this.flushChunk()
    }
    this.samples += pcm.length
    // a real microphone is never perfectly silent: a mute key or a security program sends pure zeros
    const quiet = peak === 0 ? this.zero + pcm.length : 0
    if (quiet >= RATE * 5 && this.zero < RATE * 5) this.ev.warn('Only silence arrives from the microphone. Check its mute key, and that your antivirus allows this app to use the microphone.')
    else if (!quiet && this.zero >= RATE * 5) this.ev.warn(null)
    this.zero = quiet
    this.ev.time(this.samples)
  }
  private flushChunk() {
    if (!this.fill) return
    const pcm = this.buf.slice(0, this.fill), n = this.n++
    this.fill = 0
    this.writing++
    this.writes = this.writes.then(async () => {
      for (let i = 0; ; i++) {
        try { await this.s.addAudio(this.id, n, pcm); break } catch (e: any) {
          if (e?.name === 'QuotaExceededError' || i >= 4) { this.ev.fail(e?.name === 'QuotaExceededError' ? 'Storage is full. Recording stopped. Everything up to this moment is saved.' : `Saving failed: ${e?.message}. Recording stopped.`); void this.stop(); return }
          await new Promise(r => setTimeout(r, 300 * (i + 1)))
        }
      }
      this.writing--
      this.ev.chunk(pcm)
      if (n % 6 === 0) {
        await this.s.updateMeeting(this.id, m => { m.audio.samples = Math.max(m.audio.samples, this.samples); m.audio.chunks = this.n }, true)
        const st = await storage()
        this.ev.warn(st && st.free < 300e6 ? `Storage is running low. About ${Math.max(0, Math.floor(st.free / 32000 / 60 / 1.05))} minutes of recording can still be saved.` : null)
      }
    })
  }
  get unsaved() { return this.writing }
  pause() { if (this.state !== 'recording') return; this.node?.port.postMessage('pause'); this.set('paused') }
  async resume() { if (this.state === 'interrupted') return this.recover(); if (this.state !== 'paused') return; await this.ctx?.resume(); this.node?.port.postMessage('resume'); this.set('recording'); void this.wake() }

  private interrupt(why: string) {
    if (this.state !== 'recording') return
    this.gapFrom = Date.now(); this.why = why
    this.set('interrupted')
    this.ev.warn(`${why} Nothing is being recorded right now. Tap Resume.`)
  }
  private why = ''
  private async recover() {
    try {
      const live = this.stream?.getAudioTracks()[0]
      if (this.direct) await this.openMic()
      else if (!live || live.readyState === 'ended') { this.node?.disconnect(); await this.ctx?.close().catch(() => {}); await this.openMic() } else await this.ctx?.resume()
      const ms = Date.now() - this.gapFrom, at = this.samples / RATE, why = this.why
      this.set('recording'); this.ev.warn(null)
      await this.s.updateMeeting(this.id, m => { m.audio.gaps.push({ at, ms, why }) }, true)
      void this.wake()
    } catch (e) { this.ev.warn((await micFailure(e)).message) }
  }
  // If audio stops arriving without any event (seen on phones), say so instead of showing a running clock.
  private dog?: any
  private watch() { let last = -1; this.dog = setInterval(() => { if (this.state === 'recording') { if (last === this.samples) this.interrupt('Sound stopped arriving from the microphone.'); last = this.samples } }, 4000) }
  private vis = () => { if (!document.hidden) { void this.wake(); if (this.state === 'recording' && !this.direct && this.ctx?.state !== 'running') this.interrupt('Recording stopped while the app was in the background.') } }
  private async wake() { try { this.lock = await (navigator as any).wakeLock?.request('screen') } catch { /* not available */ } }

  async stop() {
    if (this.state === 'stopped' || this.state === 'idle') return
    this.set('stopped')
    clearInterval(this.dog)
    document.removeEventListener('visibilitychange', this.vis)
    if (this.node && this.ctx?.state === 'running') await new Promise<void>(ok => { const t = setTimeout(ok, 800); this.node!.port.onmessage = e => { if (e.data.pcm) this.take(e.data); if (e.data.end) { clearTimeout(t); ok() } }; this.node!.port.postMessage('end') })
    this.release()
    this.flushChunk()
    await this.writes
    await this.s.updateMeeting(this.id, m => { m.audio.samples = this.samples; m.audio.chunks = this.n })
  }
  private release() { if (this.direct) { this.direct = false; void desk()?.micClose?.() } this.stream?.getTracks().forEach(t => { t.onended = t.onmute = null; t.stop() }); void this.ctx?.close().catch(() => {}); this.ctx = undefined; void this.lock?.release?.().catch(() => {}) }
}
