import { useState } from 'preact/hooks'
import { NS, uid, type ActionItem, type ActionStatus, type Meeting } from '../core/types'
import { OFFSETS, daysLeft, effectiveStatus, inBucket, toIcs, type Bucket } from '../core/reminders'
import { formatDate, weekday, addDays } from '../core/dates'
import { clock } from '../core/notes'
import { permission, platform } from '../core/notify'
import { deliver } from '../export'
import { listUsers } from '../core/vault'
import { Btn, Card, Do, Empty, Field, Input, Loading, Note, Page, Tag, localTime, useApp, useLoad, go } from './lib'

type X = { a: ActionItem; m: Meeting }
const STAT: ActionStatus[] = ['New', 'Pending', 'In Progress', 'On Hold', 'Completed']
const K: Record<string, string> = { Overdue: 'bad', Completed: 'good', 'In Progress': 'blue', 'On Hold': 'warn' }
const left = (a: ActionItem) => { const n = daysLeft(a); return n === null ? '' : n < 0 ? `${-n} day${n === -1 ? '' : 's'} late` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `${n} days left` }

export function ActionRow({ x, compact }: { x: X; compact?: boolean }) {
  const { a, m } = x, { s, toast } = useApp(); const [ed, setEd] = useState(false), st = effectiveStatus(a)
  const agenda = m.agenda.find(q => q.id === a.agendaId)?.title
  const role = useLoad(() => s.role(m.id), [m.id]).data
  const mine = a.assignedTo === s.id, can = role === 'owner' || role === 'editor' || mine
  const setStatus = (status: ActionStatus) => s.saveAction({ ...a, status, completedAt: status === 'Completed' ? Date.now() : undefined, snoozedUntil: status === 'Completed' ? undefined : a.snoozedUntil })
  const confirm = async (date: string) => { await s.saveAction({ ...a, due: { ...a.due!, date, confirmed: true, needsConfirm: false, nature: a.due!.nature === 'follow-up' ? 'follow-up' : 'confirmed' } }); toast(`Confirmed for ${formatDate(date)}. Reminders are set.`) }
  if (compact) return <a class="item" href={`#meeting/${m.id}/actions`}><div class="grow"><div class="t">{a.text}</div><div class="d">{formatDate(a.due!.date)}, {a.owner}</div></div><Tag k={st === 'Overdue' ? 'bad' : daysLeft(a)! < 3 ? 'warn' : ''}>{left(a)}</Tag></a>
  const NAT = { proposed: 'Proposed, not agreed', suggested: 'Requested', background: 'Background', 'follow-up': 'Follow-up date', confirmed: '' }
  return <div class="act"><div class="row between"><span class="t grow">{a.text}</span><Tag k={K[st]}>{st}</Tag></div>
    <div class="d"><span>Responsible: {a.owner}{a.company !== NS && a.company && a.company !== a.owner ? `, ${a.company}` : ''}</span>{a.due?.confirmed && <span>Due {weekday(a.due.date!)}, {formatDate(a.due.date)}{a.due.time ? ` at ${a.due.time}` : ''}{st !== 'Completed' ? ` (${left(a)})` : ''}</span>}{agenda && <span>Agenda: {agenda}</span>}<span>Meeting: {m.info.title}</span>{a.due && NAT[a.due.nature] && <span>{NAT[a.due.nature]}</span>}{!a.manual && <span>Extraction confidence {Math.round(a.confidence * 100)}%</span>}</div>
    {a.quote && <blockquote>“{a.quote}” <button class="btn quiet" style="min-height:28px;padding:1px 6px" onClick={() => go(`meeting/${m.id}/transcript/${Math.floor(a.at)}`)}>Listen at {clock(a.at)}</button></blockquote>}
    {a.due && !a.due.confirmed && st !== 'Completed' && <Note kind="warn"><strong>Date Requires Confirmation.</strong> They said “{a.due.raw}”. {a.due.reason}{can && !(mine && role === 'viewer') && <div class="row" style="margin-top:8px">{a.due.date && <Do kind="primary" run={() => confirm(a.due!.date!)}>Confirm {weekday(a.due.date).slice(0, 3)} {formatDate(a.due.date)}</Do>}{a.due.alternatives?.map(d => <Do key={d} run={() => confirm(d)}>Use {weekday(d).slice(0, 3)} {formatDate(d)}</Do>)}<Btn onClick={() => setEd(true)}>Choose a date</Btn><Do kind="quiet" run={() => s.saveAction({ ...a, due: null })}>Not a deadline</Do></div>}</Note>}
    {can && <div class="row">{st !== 'Completed' ? <Do icon="check" run={() => setStatus('Completed').then(() => toast('Completed. Its reminders are cancelled.'))}>Mark completed</Do> : <Do run={() => setStatus('Pending')}>Reopen</Do>}<Btn icon="edit" onClick={() => setEd(true)}>{mine && role === 'viewer' ? 'Update' : 'Edit or reschedule'}</Btn>
      {st !== 'Completed' && a.due?.confirmed && <select aria-label="Snooze" style="width:auto" value="" onChange={e => { const v = +e.currentTarget.value; if (v) void s.saveAction({ ...a, snoozedUntil: Date.now() + v * 36e5 }).then(() => toast('Snoozed'), z => toast(z.message, true)); e.currentTarget.value = '' }}><option value="">Snooze</option><option value="1">1 hour</option><option value="4">4 hours</option><option value="24">1 day</option><option value="72">3 days</option><option value="168">1 week</option></select>}{a.snoozedUntil && a.snoozedUntil > Date.now() && <span class="sub">Snoozed until {localTime(a.snoozedUntil)}</span>}</div>}
    {a.comments.map(c => <p key={c.at} class="sub">{c.by}, {localTime(c.at)}: {c.text}</p>)}
    {ed && <ActionEditor m={m} a={a} limited={mine && role === 'viewer'} close={() => setEd(false)} />}</div>
}

export function ActionEditor({ m, a, close, limited }: { m: Meeting; a?: ActionItem; close: () => void; limited?: boolean }) {
  const { s, prefs, ask, toast } = useApp()
  const [v, set] = useState<ActionItem>(() => a ?? { id: uid(), meetingId: m.id, kind: 'action', text: '', owner: '', company: '', department: '', agendaId: m.agenda[0]?.id ?? '', segId: '', at: 0, quote: '', due: null, followUp: null, status: 'New', confidence: 1, comments: [], offsets: prefs.offsets, custom: [], remindAt: prefs.remindAt, manual: true, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
  const [c, setC] = useState(''), [cu, setCu] = useState(''), up = (p: Partial<ActionItem>) => set({ ...v, ...p })
  const { data: users } = useLoad(async () => { const g = await s.grantsOf(m.id).catch(() => []); const u = await listUsers(); return g.map(x => ({ id: x.toId, name: u.find(q => q.id === x.toId)?.name ?? '' })) }, [m.id])
  const due = (p: any) => up({ due: { raw: '', reason: '', needsConfirm: false, nature: 'confirmed', time: null, date: null, ...(v.due ?? {}), confirmed: true, ...p } as any })
  const save = async () => { if (!v.text.trim()) throw new Error('Describe the action.'); const d = v.due && !v.due.date ? null : v.due; await s.saveAction({ ...v, owner: v.owner || NS, company: v.company || NS, department: v.department || NS, due: d, manual: a?.manual ?? true, fired: a?.due?.date === d?.date && a?.due?.time === d?.time ? v.fired : [], comments: c.trim() ? [...v.comments, { at: Date.now(), by: s.user.name, text: c.trim() }] : v.comments }); toast('Saved'); close() }
  return <div class="modal"><div role="dialog" aria-modal="true" aria-label="Action"><h1>{a ? 'Edit action' : 'Add action'}</h1>
    {!limited && <><Field label="Action"><textarea value={v.text} onInput={e => up({ text: e.currentTarget.value })} /></Field>
      <div class="form duo"><Field label="Responsible person"><Input list="own" value={v.owner} set={x => { const p = m.participants.find(q => q.name === x); up(p ? { owner: x, company: p.company, department: p.department } : { owner: x }) }} /></Field><datalist id="own">{m.participants.map(p => <option key={p.id} value={p.name} />)}</datalist><Field label="Company"><Input value={v.company} set={company => up({ company })} /></Field><Field label="Department"><Input value={v.department} set={department => up({ department })} /></Field><Field label="Agenda item"><select value={v.agendaId} onChange={e => up({ agendaId: e.currentTarget.value })}><option value="">None</option>{m.agenda.map(g => <option key={g.id} value={g.id}>{g.title}</option>)}</select></Field>
        <Field label="Deadline" hint={v.due?.date ? weekday(v.due.date) : 'No deadline'}><Input type="date" value={v.due?.date ?? ''} set={x => (x ? due({ date: x }) : up({ due: null }))} /></Field><Field label="Time" hint="Leave empty if no time was agreed"><Input type="time" value={v.due?.time ?? ''} disabled={!v.due?.date} set={x => due({ time: x || null })} /></Field></div></>}
    <Field label="Status"><select value={v.status === 'Overdue' ? 'Pending' : v.status} onChange={e => up({ status: e.currentTarget.value as any, completedAt: e.currentTarget.value === 'Completed' ? Date.now() : undefined })}>{STAT.map(x => <option key={x}>{x}</option>)}</select></Field>
    {!limited && <><fieldset style="border:0;padding:0;margin:0"><legend class="lab">Remind me</legend>{OFFSETS.map(([k, t]) => <label class="check" key={k}><input type="checkbox" checked={v.offsets.includes(k)} disabled={k === '1h' && !v.due?.time} onChange={e => up({ offsets: e.currentTarget.checked ? [...v.offsets, k] : v.offsets.filter(o => o !== k) })} />{t}</label>)}</fieldset>
      <div class="form duo"><Field label="Reminder time of day"><Input type="time" value={v.remindAt} set={remindAt => up({ remindAt: remindAt || '09:00' })} /></Field><Field label="Add a custom reminder"><div class="row" style="flex-wrap:nowrap"><Input type="datetime-local" value={cu} set={setCu} /><Btn icon="plus" aria-label="Add reminder" onClick={() => { if (cu) { up({ custom: [...v.custom, cu] }); setCu('') } }} /></div></Field></div>
      {v.custom.map(x => <div class="row" key={x}><span>{x.replace('T', ' ')}</span><Btn kind="quiet" icon="x" aria-label="Remove reminder" onClick={() => up({ custom: v.custom.filter(q => q !== x) })} /></div>)}
      {!!users?.length && <Field label="Assign to a user of this app" hint="They get the reminder in their own account"><select value={v.assignedTo ?? ''} onChange={e => up({ assignedTo: e.currentTarget.value || undefined })}><option value="">Keep with me</option>{users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>}</>}
    <Field label="Add a comment"><Input value={c} set={setC} /></Field>
    <div class="row"><Do kind="primary" run={save}>Save</Do><Btn onClick={close}>Cancel</Btn>{a && !limited && <Do kind="danger" run={async () => { if (await ask({ title: 'Delete this action?', text: 'The action and its reminders are removed. The transcript is not changed.', ok: 'Delete', danger: true })) { await s.deleteAction(m.id, a.id); close() } }}>Delete</Do>}</div></div></div>
}

function useFilters(list: X[]) {
  const [f, set] = useState({ q: '', m: '', o: '', d: '', c: '', s: '', from: '', to: '' })
  const opt = (g: (x: X) => string) => [...new Set(list.map(g).filter(v => v && v !== NS))].sort()
  const sel = (k: keyof typeof f, label: string, o: string[]) => <select aria-label={label} value={f[k]} onChange={e => set({ ...f, [k]: e.currentTarget.value })}><option value="">{label}</option>{o.map(x => <option key={x}>{x}</option>)}</select>
  const ui = <details class="card"><summary style="cursor:pointer;font-weight:500">Filter{Object.values(f).some(Boolean) ? ' (on)' : ''}</summary><div class="filters" style="margin-top:12px">{sel('m', 'Any meeting', opt(x => x.m.info.title))}{sel('o', 'Any person', opt(x => x.a.owner))}{sel('d', 'Any department', opt(x => x.a.department))}{sel('c', 'Any company', opt(x => x.a.company))}{sel('s', 'Any status', ['New', 'Pending', 'In Progress', 'Overdue', 'On Hold', 'Completed'])}<Field label="Due from"><Input type="date" value={f.from} set={v => set({ ...f, from: v })} /></Field><Field label="Due to"><Input type="date" value={f.to} set={v => set({ ...f, to: v })} /></Field></div><Btn kind="quiet" onClick={() => set({ q: '', m: '', o: '', d: '', c: '', s: '', from: '', to: '' })}>Clear filters</Btn></details>
  const out = list.filter(({ a, m }) => (!f.m || m.info.title === f.m) && (!f.o || a.owner === f.o) && (!f.d || a.department === f.d) && (!f.c || a.company === f.c) && (!f.s || effectiveStatus(a) === f.s) && (!f.from || (a.due?.date ?? '') >= f.from) && (!f.to || (!!a.due?.date && a.due.date <= f.to)))
  return { ui, out }
}
const byDue = (x: X, y: X) => ((x.a.due?.date ?? '9') < (y.a.due?.date ?? '9') ? -1 : 1)
export function ActionList() {
  const { s } = useApp(), { data, error } = useLoad(() => s.myActions()), f = useFilters(data ?? [])
  if (!data) return <Loading error={error} />
  const l = f.out.sort(byDue)
  return <Page title="Action Items" sub="Everything agreed or requested in your meetings">{f.ui}<Card>{l.length ? l.map(x => <ActionRow key={x.a.id} x={x} />) : <Empty>No action items.</Empty>}</Card></Page>
}
const B: [Bucket, string][] = [['today', "Today's Reminders"], ['upcoming', 'Upcoming Reminders'], ['week', 'Due This Week'], ['overdue', 'Overdue Actions'], ['completed', 'Completed Actions'], ['unconfirmed', 'Unconfirmed Deadlines']]
export function Reminders({ tab }: { tab?: string }) {
  const { s, rem, tick, prefs } = useApp(), { data, error } = useLoad(() => s.myActions()), f = useFilters(data ?? []), perm = useLoad(() => permission(), [tick])
  if (!data) return <Loading error={error} />
  const cur = (tab as Bucket) || (data.some(x => inBucket(x.a, 'today')) ? 'today' : 'upcoming'), l = f.out.filter(x => inBucket(x.a, cur)).sort(byDue), web = platform() === 'web'
  const conf = data.filter(x => x.a.due?.confirmed && effectiveStatus(x.a) !== 'Completed')
  return <Page title="Reminder Centre" sub="Deadlines and follow-ups found in your meetings" right={<Do icon="cal" disabled={!conf.length} run={() => deliver('Meeting deadlines.ics', new Blob([toIcs(conf)], { type: 'text/calendar' }))}>Add to calendar</Do>}>
    {rem.inbox.length > 0 && <Card title={`Notifications (${rem.inbox.length})`}>{rem.inbox.slice(0, 8).map(i => <div class="item" key={i.key}><div class="grow"><div class="t">{i.title}</div><div class="d" style="white-space:pre-line">{i.body}</div></div><Btn onClick={() => go(`meeting/${i.meetingId}/actions`)}>Open</Btn><Do kind="quiet" icon="x" aria-label="Dismiss" run={() => rem.dismiss(i)} /></div>)}</Card>}
    <Note kind={perm.data === 'granted' && !web && !rem.error ? 'good' : web ? 'warn' : 'info'}>{rem.error ? rem.error : !prefs.notifyOn ? <>Notifications are turned off in <a href="#settings">Settings</a>.</> : perm.data !== 'granted' ? <div class="row between"><span>{perm.data === 'unsupported' ? 'This browser cannot show notifications. On an iPhone, add the app to the Home Screen first.' : perm.data === 'denied' ? 'Notifications are blocked for this app in the browser or system settings.' : 'Notifications are not enabled yet.'}</span>{perm.data === 'default' && <Do run={async () => { await permission(true); perm.reload() }}>Enable notifications</Do>}</div> : web ? 'Notifications are enabled, and appear while the app is open. A browser cannot deliver them after the app is closed. For that, use Add to calendar, or the installed Windows or iPhone build.' : 'Notifications are scheduled with this device and arrive even when the app is closed.'}</Note>
    <div class="tabs" role="tablist">{B.map(([k, t]) => <a key={k} role="tab" aria-selected={cur === k} href={`#reminders/${k}`} class={cur === k ? 'on' : ''}>{t} ({data.filter(x => inBucket(x.a, k)).length})</a>)}</div>{f.ui}
    <Card>{l.length ? l.map(x => <ActionRow key={x.a.id} x={x} />) : <Empty>{cur === 'unconfirmed' ? 'No dates are waiting for confirmation.' : 'Nothing here.'}</Empty>}</Card></Page>
}
void addDays
