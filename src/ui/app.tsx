import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import * as V from '../core/vault'
import { ReminderService, platform } from '../core/notify'
import { freeLlm } from '../core/llm'
import { AppCtx, Btn, Icon, Loading, type Ask, type Ctx } from './lib'
import { Login } from './auth'
import { live } from './live'
import { states, tierReady } from '../core/models'
import { autoSetup, installer } from './setup-models'
import { Dashboard, History, DocList, Shared } from './home'
import { MeetingForm, Record } from './setup'
import { MeetingView } from './meeting'
import { ActionList, Reminders } from './reminders'
import { Backup, Models, Profile, Settings, Users, Privacy } from './settings'

const NAV: [string, [string, string, string][]][] = [
  ['Meetings', [['', 'Dashboard', 'home'], ['new', 'New Meeting', 'mic'], ['history', 'Meeting History', 'list'], ['transcripts', 'Transcripts', 'text'], ['notes', 'Detailed Notes', 'notes'], ['minutes', 'Minutes of Meeting', 'mom'], ['shared', 'Shared Meetings', 'share']]],
  ['Follow-up', [['actions', 'Action Items', 'check'], ['reminders', 'Reminder Centre', 'bell'], ['reminders/upcoming', 'Upcoming Deadlines', 'cal'], ['reminders/overdue', 'Overdue Actions', 'warn']]],
  ['Account and device', [['models', 'Language & AI Models', 'chip'], ['backup', 'Backup & Restore', 'disk'], ['privacy', 'Privacy & Security', 'shield'], ['settings', 'Application Settings', 'gear'], ['profile', 'My Profile', 'user'], ['users', 'User Management', 'share']]],
]
export function useLive() { const [, f] = useState(0); useEffect(() => live.sub(() => f(x => x + 1)), []); return live.get() }

export function App() {
  const [s, setS] = useState<V.Session | null>(null), [boot, setBoot] = useState(true)
  useEffect(() => { V.resume().then(r => { if (r) setS(r) }).finally(() => setBoot(false)) }, [])
  if (boot) return <Loading />
  return s ? <Workspace key={s.id + s.user.createdAt} s={s} out={() => setS(null)} /> : <Login done={(x, first) => { location.hash = first ? 'models' : ''; setS(x) }} />
}

function Workspace({ s, out }: { s: V.Session; out: () => void }) {
  const [route, setRoute] = useState(location.hash.slice(1)), [prefs, setPrefs] = useState<V.Prefs | null>(null), [tick, setTick] = useState(0)
  const [toasts, setToasts] = useState<{ id: number; t: string; bad?: boolean }[]>([]), [ask, setAsk] = useState<(Ask & { ok2: (v: boolean) => void }) | null>(null), [menu, setMenu] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const rem = useMemo(() => new ReminderService(s, () => setTick(x => x + 1)), [s])
  const L = useLive(), [inst, setInst] = useState(installer.get())
  useEffect(() => installer.sub(() => setInst(installer.get())), [])
  const reloadPrefs = useCallback(async () => setPrefs(await s.prefs()), [s])
  const toast = useCallback((t: string, bad?: boolean) => { const id = Math.random(); setToasts(x => [...x.slice(-2), { id, t, bad }]); setTimeout(() => setToasts(x => x.filter(y => y.id !== id)), bad ? 9000 : 4500) }, [])
  const logout = useCallback(async () => {
    if (live.busy() && !(await new Promise<boolean>(r => setAsk({ title: 'Stop and sign out?', text: 'A meeting is being recorded or processed. What has been saved so far is kept, and processing can be resumed later.', ok: 'Stop and sign out', danger: true, ok2: r })))) return
    await live.reset(); await rem.stop(); await V.forgetSession(); s.close(); void freeLlm()
    // nothing of this account stays in the address bar, the history entry or memory
    history.replaceState(null, '', location.pathname); out()
  }, [s, rem])
  useEffect(() => {
    void (async () => {
      // a web address that does not hold the larger models starts with Lightweight, so that everything offered can be installed
      try { const p = await s.prefs(); if (p.tier !== 'light' && !tierReady(p.tier, await states())) await s.setPrefs({ tier: 'light' }) } catch { /* the model page reports it */ }
      await reloadPrefs()
    })(); rem.start()
    void s.prefs().then(p => autoSetup(p.tier)).then(done => done && toast('Ready for offline use'), () => {})
    const h = () => { setRoute(location.hash.slice(1)); setMenu(false); window.scrollTo(0, 0) }
    const off = s.onChange(() => { clearTimeout(t); t = setTimeout(() => { void rem.refresh() }, 500) }); let t: any
    const on = () => setOnline(navigator.onLine)
    const guard = (e: BeforeUnloadEvent) => { if (live.busy()) e.preventDefault() }
    addEventListener('hashchange', h); addEventListener('online', on); addEventListener('offline', on); addEventListener('beforeunload', guard)
    return () => { removeEventListener('hashchange', h); removeEventListener('online', on); removeEventListener('offline', on); removeEventListener('beforeunload', guard); off(); clearTimeout(t) }
  }, [])
  // lock after inactivity, but never in the middle of a recording
  const last = useRef(Date.now())
  useEffect(() => {
    if (!prefs?.autoLockMin) return
    const act = () => { last.current = Date.now() }
    const ev = ['pointerdown', 'keydown', 'scroll', 'touchstart']; ev.forEach(e => addEventListener(e, act, { passive: true, capture: true }))
    const iv = setInterval(async () => { if (live.busy()) return act(); if (Date.now() - last.current > prefs.autoLockMin * 6e4) { clearInterval(iv); await rem.stop(); await V.forgetSession(); s.close(); void freeLlm(); await live.reset(); history.replaceState(null, '', location.pathname); out() } }, 5000)
    return () => { clearInterval(iv); ev.forEach(e => removeEventListener(e, act, { capture: true })) }
  }, [prefs?.autoLockMin])
  if (!prefs) return <Loading />
  const ctx: Ctx = { s, prefs, reloadPrefs, rem, tick, logout, toast, ask: q => new Promise(r => setAsk({ ...q, ok2: r })) }
  const [p, a, b] = route.split('/')
  const view = p === 'new' ? <MeetingForm key="new" /> : p === 'edit' ? <MeetingForm key={a} id={a} /> : p === 'record' ? <Record id={a} /> : p === 'meeting' ? <MeetingView key={a} id={a} tab={b} at={route.split('/')[3]} />
    : p === 'history' ? <History /> : p === 'transcripts' ? <DocList kind="transcript" /> : p === 'notes' ? <DocList kind="notes" /> : p === 'minutes' ? <DocList kind="mom" /> : p === 'actions' ? <ActionList /> : p === 'reminders' ? <Reminders tab={a} />
    : p === 'shared' ? <Shared /> : p === 'models' ? <Models /> : p === 'backup' ? <Backup /> : p === 'privacy' ? <Privacy /> : p === 'settings' ? <Settings /> : p === 'profile' ? <Profile /> : p === 'users' ? <Users /> : <Dashboard />
  const n = rem.inbox.length
  const cur = p === 'reminders' && (a === 'upcoming' || a === 'overdue') ? `reminders/${a}` : p
  return <AppCtx.Provider value={ctx}>
    <div class="app">
      <aside class={`side ${menu ? 'open' : ''}`}>
        <div class="brand"><img src="icons/logo-print.jpg" alt="Qadri Group" /><div>Meeting Minutes AI<small>Qadri Group</small></div></div>
        <nav aria-label="Main">{NAV.map(([h, items]) => <div key={h}><h3>{h}</h3>{items.map(([r, t, i]) => <a key={r} href={'#' + r} class={cur === r ? 'on' : ''} aria-current={cur === r ? 'page' : undefined} onClick={() => setMenu(false)}><Icon n={i} s={19} />{t}{r === 'reminders' && n > 0 && <span class="count">{n}</span>}</a>)}</div>)}</nav>
        <div class="who"><Icon n="user" /><a href="#profile">{s.user.name}</a><Btn kind="quiet" icon="out" onClick={logout} aria-label="Sign out" title="Sign out" /></div>
      </aside>
      <div class="main">
        <div class="topbar"><span class={`pill`} title="Recording, recognition, notes and exports never use the internet">{online ? <>Works offline<span class="wide">. Nothing is uploaded</span></> : 'Offline mode'}</span>{(inst.run || inst.error) && <a href="#models" class="pill wait">{inst.run ? `Setting up ${Math.round(inst.run.f * 100)}%` : 'Setup not finished'}</a>}<span class="grow" />
          <a class="btn quiet" href="#reminders" aria-label={`Reminders, ${n} due`}><Icon n="bell" />{n > 0 && <span class="count">{n}</span>}</a><Btn kind="quiet" icon="lock" class="locker" onClick={logout}>Lock</Btn></div>
        {live.recording() && p !== 'record' && <div class="recbanner"><span>Recording: {L.meeting?.info.title || 'Meeting'}</span><a href={`#record/${L.meeting?.id}`}>Return to recording</a></div>}
        <main>{view}</main>
      </div>
      <nav class="tabbar" aria-label="Quick navigation">{([['', 'Home', 'home'], ['history', 'Meetings', 'list'], [live.recording() ? `record/${L.meeting?.id}` : 'new', live.recording() ? 'Recording' : 'New', 'mic'], ['reminders', 'Reminders', 'bell']] as const).map(([r, t, i], k) => <a key={t} href={'#' + r} class={`${p === r ? 'on' : ''} ${k === 2 ? 'new' : ''}`} onClick={() => setMenu(false)}><i><Icon n={i} s={22} /></i>{t}{r === 'reminders' && n > 0 && <span class="count">{n}</span>}</a>)}<button onClick={() => setMenu(!menu)} class={menu ? 'on' : ''}><i><Icon n={menu ? 'x' : 'more'} s={22} /></i>More</button></nav>
      <div class="toasts" aria-live="polite">{toasts.map(t => <div key={t.id} class={`toast ${t.bad ? 'bad' : ''}`}>{t.t}</div>)}</div>
      {ask && <Dialog q={ask} close={v => { ask.ok2(v); setAsk(null) }} />}
    </div>
  </AppCtx.Provider>
}
function Dialog({ q, close }: { q: Ask; close: (v: boolean) => void }) {
  const [t, setT] = useState(''); const r = useRef<HTMLDivElement>(null)
  useEffect(() => { r.current?.querySelector<HTMLElement>('input,button')?.focus(); const k = (e: KeyboardEvent) => e.key === 'Escape' && close(false); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  return <div class="modal" onClick={e => e.target === e.currentTarget && close(false)}><div ref={r} role="alertdialog" aria-modal="true" aria-label={q.title}><h1>{q.title}</h1><div>{q.text}</div>{q.type && <label class="field"><span class="lab">Type {q.type} to confirm</span><input value={t} onInput={e => setT(e.currentTarget.value)} /></label>}<div class="row"><Btn kind={q.danger ? 'record' : 'primary'} disabled={!!q.type && t !== q.type} onClick={() => close(true)}>{q.ok}</Btn><Btn onClick={() => close(false)}>Cancel</Btn></div></div></div>
}
void platform
