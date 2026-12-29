/** Delivers reminders. Desktop and iOS builds hand the schedule to the operating system, so it fires with the app closed.
 *  In a browser there is no such facility: reminders fire while the app is open, and missed ones show at next start. */
import { fires, notificationText, type Fire } from './reminders'
import { LocalNotifications } from './native'
import type { ActionItem, Meeting } from './types'
import type { Session } from './vault'

interface Job { id: number; at: number; title: string; body: string }
interface Desktop { schedule(group: string, jobs: Job[]): Promise<{ ok: boolean; error?: string }>; platform: string }
const w = globalThis as any
export const platform = (): 'desktop' | 'ios' | 'web' => (w.mmaiDesktop ? 'desktop' : w.Capacitor?.isNativePlatform?.() ? 'ios' : 'web')
const LN = () => LocalNotifications

export type Permission = 'granted' | 'denied' | 'default' | 'unsupported'
export async function permission(ask = false): Promise<Permission> {
  const p = platform()
  if (p === 'desktop') return 'granted'
  if (p === 'ios') { const r = ask ? await LN().requestPermissions() : await LN().checkPermissions(); return r.display === 'granted' ? 'granted' : r.display === 'denied' ? 'denied' : 'default' }
  if (!('Notification' in globalThis)) return 'unsupported'
  return ask && Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
}
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) % 2000000000 }

/** Replaces this account's whole schedule. Edited, completed and deleted actions drop out because the list is rebuilt. */
export async function scheduleNative(userId: string, list: Fire[], detail: boolean): Promise<string | null> {
  const p = platform()
  if (p === 'web') return null
  const jobs = list.filter(f => f.at > Date.now() + 5000).sort((a, b) => a.at - b.at).slice(0, 60).map(f => ({ id: hash(f.key), at: f.at, ...notificationText(f, detail) }))
  try {
    if (p === 'desktop') { const r = await (w.mmaiDesktop as Desktop).schedule(userId, jobs); return r.ok ? null : r.error ?? 'Windows did not accept the reminder schedule.' }
    const pend = (await LN().getPending()).notifications.filter((n: any) => n.extra?.u === userId)
    if (pend.length) await LN().cancel({ notifications: pend.map((n: any) => ({ id: n.id })) })
    if (jobs.length) await LN().schedule({ notifications: jobs.map(j => ({ id: j.id, title: j.title, body: j.body, schedule: { at: new Date(j.at), allowWhileIdle: true }, extra: { u: userId } })) })
    return null
  } catch (e: any) { return e?.message ?? String(e) }
}

export interface InboxItem { key: string; at: number; title: string; body: string; meetingId: string; actionId: string }
export class ReminderService {
  private timer: any
  inbox: InboxItem[] = []
  error: string | null = null
  private list: Fire[] = []
  constructor(private s: Session, private onUpdate: () => void) {}
  start() { this.refresh(); this.timer = setInterval(() => this.tick(), 15000) }
  /** On sign-out the operating system keeps the schedule, but with neutral wording only. */
  async stop() { clearInterval(this.timer); const l = this.list; this.list = []; this.inbox = []; (navigator as any).clearAppBadge?.().catch?.(() => {}); await scheduleNative(this.s.id, l, false) }
  private busy = false; private again = false
  async refresh(): Promise<void> {
    if (this.busy) { this.again = true; return }
    this.busy = true
    try {
      const [acts, prefs] = [await this.s.myActions(), await this.s.prefs()]
      this.list = acts.flatMap(({ a, m }) => fires(a, m))
      this.error = await scheduleNative(this.s.id, prefs.notifyOn ? this.list : [], prefs.notifyDetail)
      await this.tick()
    } catch { /* workspace was locked meanwhile */ } finally { this.busy = false }
    if (this.again) { this.again = false; return this.refresh() }
  }
  private async tick() {
    const now = Date.now()
    const all = this.list.filter(f => f.at <= now && f.at > now - 14 * 864e5 && !(f.a.fired ?? []).includes(f.key)).sort((a, b) => a.at - b.at)
    const due = [...new Map(all.map(f => [f.a.id, f])).values()]      // only the latest reminder of each action
    this.inbox = due.map(f => ({ key: f.key, at: f.at, ...notificationText(f, true), meetingId: f.m.id, actionId: f.a.id })).sort((a, b) => b.at - a.at)
    const nav = navigator as any
    this.inbox.length ? nav.setAppBadge?.(this.inbox.length).catch(() => {}) : nav.clearAppBadge?.().catch(() => {})
    if (platform() === 'web' && due.length && (await permission()) === 'granted') {
      const prefs = await this.s.prefs().catch(() => null)
      if (prefs?.notifyOn) for (const f of due) if (!this.shown.has(f.key)) { this.shown.add(f.key); const t = notificationText(f, prefs.notifyDetail); this.show(t.title, t.body, f.key) }
    }
    this.onUpdate()
  }
  private shown = new Set<string>()
  private async show(title: string, body: string, tag: string) {
    const o = { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' }
    const r = await navigator.serviceWorker?.getRegistration()
    if (r) await r.showNotification(title, o).catch(() => {}); else try { new Notification(title, o) } catch { /* not allowed here */ }
  }
  async dismiss(item: InboxItem) { const f = this.list.find(x => x.key === item.key); if (f) { const a: ActionItem = { ...f.a, fired: [...new Set([...(f.a.fired ?? []), ...this.list.filter(x => x.a.id === f.a.id && x.at <= Date.now()).map(x => x.key)])].slice(-40) }; await this.s.saveAction(a).catch(() => {}) } }
}
export type { Meeting }
