import { afterEach, describe, expect, it, vi } from 'vitest'
import { Recorder, looksBlocked, micCodes } from '../src/core/recorder'
const err = (n: string) => Object.assign(new Error('Could not start audio source'), { name: n })
function setup(open: any, name = 'NotReadableError') {
  const g = globalThis as any, audio: Int16Array[] = [], meeting = { audio: { samples: 0, chunks: 0, gaps: [] as any[] } }, st: string[] = []
  vi.stubGlobal('navigator', { userAgent: 'Windows', mediaDevices: { getUserMedia: async () => { throw err(name) }, enumerateDevices: async () => [] } })
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {}, hidden: false })
  let data: any, end: any; const closed = vi.fn()
  g.mmaiDesktop = { platform: 'win32', micStatus: async () => 'granted', micClose: closed, micOpen: async (_l: string, d: any, e: any) => { data = d; end = e; return open } }
  const s: any = { audioIndex: async () => [], addAudio: async (_: string, _n: number, p: Int16Array) => { audio.push(p) }, updateMeeting: async (_: string, f: any) => f(meeting) }
  const r = new Recorder(s, 'm', { state: x => st.push(x), level() {}, time() {}, chunk() {}, warn() {}, fail() {} })
  return { r, audio, meeting, st, closed, data: (n: number) => data(new Uint8Array(new Int16Array(n).fill(1000).buffer)), end: () => end('') }
}
afterEach(() => { vi.unstubAllGlobals(); delete (globalThis as any).mmaiDesktop; (Recorder as any).preferDirect = false })
describe('Direct Windows recording', () => {
  it('takes over when the browser engine cannot open the microphone, and keeps every sample', async () => {
    const t = setup({ ok: true, log: '' }); await t.r.start(); expect(t.r.state).toBe('recording')
    t.data(90000); t.r.pause(); t.data(5000); await t.r.resume(); t.data(1000); await t.r.stop()
    expect(t.audio.map(a => a.length)).toEqual([80000, 11000]); expect(t.meeting.audio.samples).toBe(91000); expect(t.closed).toHaveBeenCalledOnce()
  })
  it('notices a disconnected microphone and continues after Resume', async () => {
    const t = setup({ ok: true, log: '' }); await t.r.start(); t.data(100); t.end(); expect(t.r.state).toBe('interrupted')
    await t.r.resume(); expect(t.r.state).toBe('recording'); t.data(100); await t.r.stop(); expect(t.r.samples).toBe(200); expect(t.meeting.audio.gaps.length).toBe(1)
  })
  it('explains a refusal with the Windows code', async () => {
    const log = 'no\twasapi\t0x80070005\tMic\nno\twasapi-raw\t0x80070005\tMic\nno\twavein\t0x00000001\tMic\n'
    expect(micCodes(log)).toBe('wasapi 0x80070005, wasapi-raw 0x80070005, wavein 0x00000001')
    await expect(setup({ ok: false, log: 'no\twasapi\t0x88890008\tMic\n' }).r.start()).rejects.toThrow(/Direct recording: wasapi 0x88890008/)
  })
  it('recognises a block by a security program, as reported from a real computer', async () => {
    const log = 'no\twasapi\t0x80070057\tMic\nno\twasapi-raw\t0x80070057\tMic\nno\twavein\t0x0000000B\tMic\n', t = setup({ ok: false, log })
    ;(globalThis as any).mmaiDesktop.micBlockers = async () => ({ names: ['Kaspersky'], programs: ['C:\\a.exe', 'C:\\mmrec.exe'] })
    const e: any = await t.r.start().catch(x => x)
    expect(e.message).toMatch(/^Kaspersky is most likely blocking/); expect(e.blocked.codes).toBe('wasapi 0x80070057, wasapi-raw 0x80070057, wavein 0x0000000B')
    expect(looksBlocked('wasapi 0x8889000A')).toBe(false)
  })
  it('warns when only pure silence arrives', async () => {
    const w: any[] = [], t = setup({ ok: true, log: '' }); (t.r as any).ev.warn = (x: any) => w.push(x)
    await t.r.start(); (t.r as any).take({ pcm: new Int16Array(81000), rms: 0, peak: 0 }); t.data(10); await t.r.stop()
    expect(w[0]).toMatch(/Only silence/); expect(w).toContain(null)
  })
  it('is not used when the person refused access', async () => { const t = setup({ ok: true, log: '' }, 'NotAllowedError'); await expect(t.r.start()).rejects.toThrow() })
})
