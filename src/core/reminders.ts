import type { ActionItem, ActionStatus, Meeting } from './types'
import { daysBetween, formatDate, iso, addDays } from './dates'

export const OFFSETS: [string, string][] = [['7d', '7 days before'], ['3d', '3 days before'], ['1d', '1 day before'], ['0d', 'On the day'], ['1h', '1 hour before (needs a time)']]

/** Local date and time in a time zone, as an instant. Handles daylight saving. */
export function zoned(date: string, time: string, tz: string): number {
  const guess = Date.parse(`${date}T${time}:00Z`)
  const off = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(t).map(x => [x.type, x.value]))
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t
  }
  const t = guess - off(guess)
  return guess - off(t)
}
export const todayIn = (tz: string, now = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
void iso

export function effectiveStatus(a: ActionItem, now = Date.now()): ActionStatus {
  if (a.status === 'Completed' || a.status === 'On Hold') return a.status
  if (!a.due?.date || !a.due.confirmed) return a.status === 'Overdue' ? 'Pending' : a.status
  const late = a.due.time ? now > zoned(a.due.date, a.due.time, a.tz) : todayIn(a.tz, now) > a.due.date
  return late ? 'Overdue' : a.status === 'Overdue' ? 'Pending' : a.status
}
export const daysLeft = (a: ActionItem, now = Date.now()) => (a.due?.date ? daysBetween(todayIn(a.tz, now), a.due.date) : null)

export interface Fire { key: string; at: number; a: ActionItem; m: Meeting; label: string }
/** Every future or recently missed reminder for an action. Only confirmed deadlines produce reminders. */
export function fires(a: ActionItem, m: Meeting): Fire[] {
  if (a.status === 'Completed' || a.status === 'On Hold') return []
  const out: Fire[] = []
  const add = (key: string, at: number, label: string) => out.push({ key: `${a.id}:${key}:${at}`, at, a, m, label })
  if (a.due?.date && a.due.confirmed) {
    const { date, time } = a.due
    for (const o of a.offsets) {
      if (o === '1h') { if (time) add(o, zoned(date, time, a.tz) - 36e5, 'Due in 1 hour') }
      else { const n = +o.replace('d', ''); add(o, zoned(addDays(date, -n), a.remindAt || '09:00', a.tz), n ? `Due in ${n} day${n > 1 ? 's' : ''}` : 'Due today') }
    }
  }
  for (const c of a.custom) add('c', zoned(c.slice(0, 10), c.slice(11, 16), a.tz), 'Reminder')
  if (a.snoozedUntil) add('s', a.snoozedUntil, 'Snoozed reminder')
  // snoozing silences everything up to the chosen moment
  return out.filter(f => !a.snoozedUntil || f.at >= a.snoozedUntil).sort((x, y) => x.at - y.at)
}
export function notificationText(f: Fire, detail: boolean) {
  if (!detail) return { title: 'Meeting Minutes AI', body: 'You have an upcoming action reminder.' }
  return { title: `${f.label}: ${f.a.text}`.slice(0, 110), body: [`Meeting: ${f.m.info.title}`, `Responsible: ${f.a.owner}`, f.a.due?.date ? `Due date: ${formatDate(f.a.due.date)}${f.a.due.time ? ` ${f.a.due.time}` : ''}` : ''].filter(Boolean).join('\n') }
}

export type Bucket = 'today' | 'upcoming' | 'week' | 'overdue' | 'completed' | 'unconfirmed'
export function inBucket(a: ActionItem, b: Bucket, now = Date.now()): boolean {
  const st = effectiveStatus(a, now), left = daysLeft(a, now)
  if (b === 'completed') return st === 'Completed'
  if (st === 'Completed') return false
  if (b === 'unconfirmed') return !!a.due && !a.due.confirmed
  if (b === 'overdue') return st === 'Overdue'
  if (!a.due?.confirmed || left === null || st === 'Overdue') return false
  if (b === 'today') return left === 0
  if (b === 'week') return left >= 0 && left <= 7
  return left > 0
}

/** Calendar file: the dependable way to be reminded on an iPhone when the web app is closed. */
export function toIcs(list: { a: ActionItem; m: Meeting }[], detail = true): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, x => '\\' + x).replace(/\n/g, '\\n')
  const utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, '')
  const fold = (l: string) => { const out: string[] = []; let s = l; while (new TextEncoder().encode(s).length > 73) { let n = Math.min(s.length, 73); while (new TextEncoder().encode(s.slice(0, n)).length > 73) n--; out.push(s.slice(0, n)); s = ' ' + s.slice(n) } out.push(s); return out.join('\r\n') }
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Qadri Group//Meeting Minutes AI//EN', 'CALSCALE:GREGORIAN']
  for (const { a, m } of list) {
    if (!a.due?.date || !a.due.confirmed || a.status === 'Completed') continue
    const at = zoned(a.due.date, a.due.time || a.remindAt || '09:00', a.tz)
    L.push('BEGIN:VEVENT', `UID:${a.id}@meeting-minutes-ai`, `DTSTAMP:${utc(Date.now())}`)
    if (a.due.time) L.push(`DTSTART:${utc(at)}`, `DTEND:${utc(at + 18e5)}`)
    else L.push(`DTSTART;VALUE=DATE:${a.due.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(a.due.date, 1).replace(/-/g, '')}`)
    L.push(`SUMMARY:${esc(detail ? `Due: ${a.text}` : 'Meeting action due')}`)
    if (detail) L.push(`DESCRIPTION:${esc(`Meeting: ${m.info.title}\nResponsible: ${a.owner}\nSaid in the meeting: "${a.quote}"`)}`)
    for (const f of fires(a, m)) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Meeting action reminder', `TRIGGER;VALUE=DATE-TIME:${utc(f.at)}`, 'END:VALARM')
    L.push('END:VEVENT')
  }
  return [...L, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'
}
