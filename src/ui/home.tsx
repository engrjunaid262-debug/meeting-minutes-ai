import { useState } from 'preact/hooks'
import type { Meeting, MeetingStatus } from '../core/types'
import { effectiveStatus, inBucket } from '../core/reminders'
import { formatDate } from '../core/dates'
import { Btn, Card, Empty, Icon, Input, Loading, Page, Tag, useApp, useLoad, go } from './lib'
import { langName } from '../engine/languages'
import { ActionRow } from './reminders'

const ST: Record<MeetingStatus, [string, string]> = { draft: ['Not recorded', ''], recording: ['Recording', 'bad'], recorded: ['Ready to process', 'warn'], processing: ['Processing', 'blue'], review: ['Draft minutes', 'warn'], completed: ['Completed', 'good'] }
export const StatusTag = ({ m }: { m: Meeting }) => <Tag k={ST[m.status][1]}>{ST[m.status][0]}</Tag>
export const len = (m: Meeting) => { const s = m.audio.samples / 16000; return s ? (s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`) : '' }
export const Row = ({ m, to, extra }: { m: Meeting; to?: string; extra?: any }) => <a class="item" href={to ?? `#meeting/${m.id}`}><div class="grow"><div class="t">{m.info.title || 'Untitled meeting'}</div><div class="d">{[formatDate(m.info.date), m.info.company, `${langName(m.info.lang1)} and ${langName(m.info.lang2)}`, len(m)].filter(Boolean).join(', ')}</div></div>{extra}<StatusTag m={m} /></a>

export function Dashboard() {
  const { s } = useApp()
  const { data, error } = useLoad(async () => ({ ms: await s.myMeetings(), ac: (await s.myActions()).filter(x => x.a.kind === 'action' || x.a.due) }))
  if (!data) return <Loading error={error} />
  const { ms, ac } = data, month = new Date().toISOString().slice(0, 7), st = (a: any) => effectiveStatus(a)
  const tasks = ac.filter(x => x.a.kind === 'action')
  const stats: [string, number, string, boolean?][] = [
    ['My total meetings', ms.length, 'history'], ['My meetings this month', ms.filter(m => m.info.date.startsWith(month)).length, 'history'], ['My pending actions', tasks.filter(x => !['Completed', 'Overdue'].includes(st(x.a))).length, 'actions'],
    ['My upcoming deadlines', ac.filter(x => inBucket(x.a, 'upcoming') || inBucket(x.a, 'today')).length, 'reminders/upcoming'], ['My overdue actions', ac.filter(x => st(x.a) === 'Overdue').length, 'reminders/overdue', true], ['My completed actions', tasks.filter(x => st(x.a) === 'Completed').length, 'reminders/completed'],
  ]
  const soon = ac.filter(x => ['overdue', 'today', 'upcoming'].some(b => inBucket(x.a, b as any))).sort((x, y) => (x.a.due!.date! < y.a.due!.date! ? -1 : 1)).slice(0, 6), unconf = ac.filter(x => inBucket(x.a, 'unconfirmed')).length
  const drafts = ms.filter(m => m.status === 'review')
  return <Page title={`Welcome, ${s.user.name}`} sub="Your private workspace" right={<Btn kind="primary" icon="mic" onClick={() => go('new')}>New Meeting</Btn>}>
    <div class="stats">{stats.map(([t, n, r, bad]) => <a key={t} href={'#' + r} class={bad && n ? 'bad' : ''}><b>{n}</b><span>{t}</span></a>)}</div>
    <div class="two"><div class="stack">
      <Card title="Recent meetings" right={ms.length > 0 && <a href="#history">All meetings</a>}>{ms.length ? ms.slice(0, 6).map(m => <Row key={m.id} m={m} />) : <Empty action={<Btn icon="mic" onClick={() => go('new')}>Set up a meeting</Btn>}>No meetings yet. Set one up, press Start Recording, and the minutes are written for you.</Empty>}</Card>
      {drafts.length > 0 && <Card title={`Draft minutes to approve (${drafts.length})`}>{drafts.slice(0, 5).map(m => <Row key={m.id} m={m} to={`#meeting/${m.id}/minutes`} />)}</Card>}
    </div><Card title="Deadlines" right={<a href="#reminders">Reminder Centre</a>}>
      {unconf > 0 && <a class="item" href="#reminders/unconfirmed"><Icon n="warn" /><div class="grow"><div class="t">{unconf} date{unconf > 1 ? 's need' : ' needs'} your confirmation</div><div class="d">No reminder is set until you confirm</div></div></a>}
      {soon.length ? soon.map(x => <ActionRow key={x.a.id} x={x} compact />) : <Empty>No confirmed deadlines.</Empty>}</Card></div>
  </Page>
}
export function History() {
  const { s } = useApp(); const [q, setQ] = useState(''), [f, setF] = useState('')
  const { data, error } = useLoad(async () => { const ms = await s.myMeetings(); return Promise.all(ms.map(async m => ({ m, text: [Object.values(m.info).join(' '), m.participants.map(p => p.name + ' ' + p.company).join(' '), m.agenda.map(a => a.title).join(' '), (await s.transcript(m.id)).map(x => x.text).join(' ')].join(' ').toLowerCase() }))) })
  if (!data) return <Loading error={error} />
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), list = data.filter(x => words.every(w => x.text.includes(w)) && (!f || x.m.status === f))
  return <Page title="Meeting History" sub="Search covers titles, people, agenda and everything that was said" right={<Btn kind="primary" icon="mic" onClick={() => go('new')}>New Meeting</Btn>}>
    <div class="form duo"><Input type="search" aria-label="Search meetings" placeholder="Search meetings" value={q} set={setQ} /><select aria-label="Status" value={f} onChange={e => setF(e.currentTarget.value)}><option value="">All meetings</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></div>
    <Card>{list.length ? list.map(({ m }) => <Row key={m.id} m={m} />) : <Empty>{data.length ? 'No meeting matches this search.' : 'No meetings yet.'}</Empty>}</Card></Page>
}
const KIND = { transcript: ['Transcripts', 'transcript', 'Complete English transcripts'], notes: ['Detailed Notes', 'notes', 'Structured notes for each agenda item'], mom: ['Minutes of Meeting', 'minutes', 'Short minutes for circulation'] } as const
export function DocList({ kind }: { kind: keyof typeof KIND }) {
  const { s } = useApp(); const [t, tab, sub] = KIND[kind]
  const { data, error } = useLoad(async () => { const out: Meeting[] = []; for (const m of await s.myMeetings()) if (kind === 'transcript' ? (await s.transcript(m.id)).length : await s.doc(m.id, kind)) out.push(m); return out }, [kind])
  if (!data) return <Loading error={error} />
  return <Page title={t} sub={sub}><Card>{data.length ? data.map(m => <Row key={m.id} m={m} to={`#meeting/${m.id}/${tab}`} />) : <Empty>Nothing here yet. Documents appear after a meeting has been processed.</Empty>}</Card></Page>
}
export function Shared() {
  const { s } = useApp()
  const { data, error } = useLoad(async () => { const by = []; for (const m of await s.myMeetings()) { const g = await s.grantsOf(m.id); if (g.length) by.push({ m, n: g.length }) } return { to: await s.sharedWithMe(), by } })
  if (!data) return <Loading error={error} />
  return <Page title="Shared Meetings" sub="Only the meetings listed here are shared. Everything else stays private to its owner.">
    <Card title="Shared with me">{data.to.length ? data.to.map(x => <Row key={x.meeting.id} m={x.meeting} extra={<span class="d">From {x.owner}, {x.role}</span>} />) : <Empty>Nobody has shared a meeting with you.</Empty>}</Card>
    <Card title="Shared by me">{data.by.length ? data.by.map(x => <Row key={x.m.id} m={x.m} to={`#meeting/${x.m.id}/sharing`} extra={<span class="d">{x.n} user{x.n > 1 ? 's' : ''}</span>} />) : <Empty>You have not shared any meeting. Open a meeting and choose Sharing.</Empty>}</Card></Page>
}
