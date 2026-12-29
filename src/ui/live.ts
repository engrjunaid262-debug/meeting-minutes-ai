/** The recording in progress lives here, outside any screen, so moving around the app cannot stop it. */
import { Recorder, type MicState } from '../core/recorder'
import { Processor, STAGES, type LiveInfo, type Status } from '../core/processor'
import type { Session } from '../core/vault'
import type { Meeting, Segment } from '../core/types'

export interface LiveState { meeting: Meeting | null; mic: MicState; samples: number; warn: string | null; segs: Segment[]; info: LiveInfo | null; engine: string; engineError: string | null; status: Status | null; levels: number[] }
const blank = (): LiveState => ({ meeting: null, mic: 'idle', samples: 0, warn: null, segs: [], info: null, engine: '', engineError: null, status: null, levels: [] })
let st = blank(), rec: Recorder | null = null, proc: Processor | null = null
const subs = new Set<() => void>()
let raf = 0
const emit = () => { if (!raf) raf = setTimeout(() => { raf = 0; subs.forEach(f => f()) }, 60) as any }
export const live = {
  get: () => st, sub: (f: () => void) => { subs.add(f); return () => { subs.delete(f) } },
  /** True while leaving, locking or closing would interrupt work. */
  busy: () => ['starting', 'recording', 'paused', 'interrupted'].includes(st.mic) || (!!st.status && !st.status.finished && !st.status.error),
  recording: () => ['starting', 'recording', 'paused', 'interrupted'].includes(st.mic),

  async start(s: Session, m: Meeting, o: { mic?: string; liveText: boolean }) {
    if (live.busy()) throw new Error('Another meeting is still being recorded or processed.')
    st = { ...blank(), meeting: m, levels: new Array(48).fill(0) }
    let queue: Int16Array[] | null = o.liveText ? [] : null
    rec = new Recorder(s, m.id, {
      state: x => { st.mic = x; emit() }, time: n => { st.samples = n; emit() }, warn: w => { st.warn = w; emit() },
      level: r => { st.levels.push(Math.min(1, Math.sqrt(r) * 2.2)); st.levels.shift(); emit() },
      chunk: c => { if (queue) queue.push(c); else if (proc && !st.engineError) proc.feed(c) },
      fail: w => { st.warn = w; void s.updateMeeting(m.id, q => { q.status = 'recorded' }).catch(() => {}); emit() },
    })
    await rec.start(o.mic)
    st.meeting = await s.updateMeeting(m.id, q => { q.status = 'recording'; q.info.startTime ||= new Date().toTimeString().slice(0, 5) })
    if (o.liveText) {
      // Recording is already running and saved; recognition joins when its models are ready.
      const p = new Processor(s, m, { segs: x => { st.segs = [...x]; emit() }, info: i => { st.info = { ...i }; emit() }, error: e => { st.engineError = e; emit() } })
      void p.init(t => { st.engine = t; emit() }).then(() => { if (!live.recording()) return p.dispose(); proc = p; st.engine = ''; const q = queue ?? []; queue = null; q.forEach(c => p.feed(c)); emit() }, e => { queue = null; void p.dispose(); st.engine = ''; st.engineError = e.message; emit() })
    }
    emit()
  },
  pause() { rec?.pause() }, resume() { return rec?.resume() },
  async stop(s: Session) {
    const m = st.meeting!
    st.status = { stage: 0, pct: 0, detail: 'Saving the last seconds', eta: null }; emit()
    await rec?.stop(); rec = null
    st.meeting = await s.updateMeeting(m.id, q => { q.status = 'recorded'; q.info.endTime = new Date().toTimeString().slice(0, 5) })
    return m.id
  },
  /** Runs or resumes processing. Safe to call again after an interruption. */
  async process(s: Session, id: string) {
    if (st.status && !st.status.finished && !st.status.error && st.status.stage > 0) return
    if (proc && proc.m.id !== id) { await proc.dispose(); proc = null }
    if (proc && st.engineError) { await proc.dispose(); proc = null }
    const m = await s.meeting(id)
    const on = { segs: (x: Segment[]) => { st.segs = [...x]; emit() }, status: (x: Status) => { st.status = x; emit() }, info: (i: LiveInfo) => { st.info = { ...i }; emit() }, error: (e: string) => { st.engineError = e; emit() } }
    st = { ...st, meeting: m, status: { stage: 0, pct: 0, detail: 'Starting', eta: null }, engineError: null, mic: 'stopped' }; emit()
    if (!proc) proc = new Processor(s, m, on); else (proc as any).on = on
    const p = proc
    try { await p.finish() } catch (e: any) {
      await p.dispose(); st.status = { ...(st.status as Status), error: e.message, detail: e.name === 'MissingModels' ? 'models' : '' }
      await s.updateMeeting(id, q => { if (q.status === 'processing') q.status = 'recorded' }).catch(() => {})
    }
    if (proc === p) proc = null
    emit()
  },
  async reset() { if (rec) { await rec.stop().catch(() => {}); rec = null } if (proc) { await proc.dispose(); proc = null } st = blank(); emit() },
  STAGES,
}
