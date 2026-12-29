import type { ActionItem, Doc, Meeting, Segment } from '../core/types'
import { NS } from '../core/types'
import { clock, speakerLabel } from '../core/notes'
import { formatDate } from '../core/dates'
import { effectiveStatus } from '../core/reminders'
import { langName } from '../engine/languages'

export type Block =
  | { t: 'h'; level: 1 | 2; text: string } | { t: 'p'; text: string; bold?: boolean } | { t: 'li'; text: string }
  | { t: 'meta'; rows: [string, string][] } | { t: 'table'; head: string[]; rows: string[][]; widths: number[] }
  | { t: 'say'; who: string; time: string; text: string; flag?: string }
export interface ExportDoc { title: string; file: string; company: string; meeting: string; date: string; draft: boolean; blocks: Block[] }
export type DocKind = 'transcript' | 'notes' | 'mom' | 'actions' | 'info'

const dueText = (a: ActionItem) => !a.due ? NS : a.due.confirmed && a.due.date ? formatDate(a.due.date) + (a.due.time ? ` ${a.due.time}` : '') : `Date requires confirmation${a.due.date ? ` (${formatDate(a.due.date)}?)` : ` ("${a.due.raw}")`}`
export const people = (m: Meeting) => m.participants.map(p => `${p.name}${[p.designation, p.company].filter(Boolean).length ? ` (${[p.designation, p.company].filter(Boolean).join(', ')})` : ''}`).join('; ') || NS

function table(actions: ActionItem[], full: boolean): Block {
  const list = actions.filter(a => a.kind === 'action')
  if (!list.length) return { t: 'p', text: 'No action item was recorded.' }
  return full
    ? { t: 'table', head: ['Sr. No.', 'Action Required', 'Responsible Person', 'Department / Company', 'Target Date', 'Status'], widths: [7, 35, 16, 16, 15, 11], rows: list.map((a, i) => [String(i + 1), a.text, a.owner, [a.department, a.company].filter(x => x && x !== NS).filter((x, k, z) => z.indexOf(x) === k).join(' / ') || NS, dueText(a), effectiveStatus(a)]) }
    : { t: 'table', head: ['Sr. No.', 'Action Item', 'Responsible Person', 'Target Date'], widths: [8, 50, 22, 20], rows: list.map((a, i) => [String(i + 1), a.text, a.owner, dueText(a)]) }
}
/** Section text uses "- " for bullets; a plain line followed by bullets is a small heading. */
function textBlocks(body: string): Block[] {
  const ls = body.split('\n').map(l => l.trimEnd()).filter(l => l.trim())
  return ls.map((l, i) => (/^\s*- /.test(l) ? { t: 'li', text: l.replace(/^\s*- /, '') } : { t: 'p', text: l, bold: /^\s*- /.test(ls[i + 1] ?? '') }) as Block)
}
function docBlocks(d: Doc, actions: ActionItem[], full: boolean): Block[] {
  const out: Block[] = []
  for (const s of d.sections) {
    if (s.h) out.push({ t: 'h', level: s.level, text: s.h })
    if (s.kind === 'actions') out.push(table(actions, full))
    else if (s.kind === 'meta') out.push({ t: 'meta', rows: s.body.split('\n').filter(l => l.includes(':')).map(l => { const i = l.indexOf(':'); return [l.slice(0, i), l.slice(i + 1).trim()] as [string, string] }) })
    else out.push(...textBlocks(s.body))
  }
  return out
}
export function makeDoc(kind: DocKind, m: Meeting, x: { segs: Segment[]; notes: Doc | null; mom: Doc | null; actions: ActionItem[] }): ExportDoc {
  const i = m.info
  const base = { company: i.company, meeting: i.title, date: formatDate(i.date), draft: !m.approvedAt }
  const head: [string, string][] = [['Meeting Title', i.title || NS], ['Company', i.company || NS], ['Date', formatDate(i.date) + (i.startTime ? `, ${i.startTime}${i.endTime ? ` to ${i.endTime}` : ''}` : '')], ['Location', i.location || NS], ['Participants', people(m)], ['Languages', `${langName(i.lang1)} and ${langName(i.lang2)}`]]
  if (kind === 'transcript') {
    const gaps = m.audio.gaps.map(g => `Recording was interrupted at ${clock(g.at)} for about ${Math.max(1, Math.round(g.ms / 1000))} seconds (${g.why.replace(/\.$/, '')}).`)
    return { ...base, title: 'Full Meeting Transcript', file: 'Transcript', blocks: [{ t: 'meta', rows: head }, { t: 'h', level: 1, text: 'Discussion' }, ...gaps.map(text => ({ t: 'p', text }) as Block),
      ...(x.segs.length ? [...x.segs].sort((a, b) => a.start - b.start).map(s => ({ t: 'say', who: m.speakers[s.spk] ? `Speaker ${s.spk + 1} – ${speakerLabel(m, s.spk)}` : `Speaker ${s.spk + 1}`, time: clock(s.start), text: s.text, flag: s.uncertain && !s.reviewed ? 'Needs review' : undefined }) as Block) : [{ t: 'p', text: 'No speech was recorded.' } as Block])] }
  }
  if (kind === 'notes') return { ...base, title: 'Detailed Meeting Notes', file: 'Detailed Notes', blocks: x.notes ? docBlocks(x.notes, x.actions, true) : [{ t: 'p', text: 'Not generated yet.' }] }
  if (kind === 'mom') return { ...base, title: 'Minutes of Meeting', file: 'Minutes of Meeting', blocks: x.mom ? docBlocks(x.mom, x.actions, false) : [{ t: 'p', text: 'Not generated yet.' }] }
  if (kind === 'actions') return { ...base, title: 'Action Items', file: 'Action Items', blocks: [{ t: 'meta', rows: head.slice(0, 3) }, table(x.actions, true), ...x.actions.filter(a => a.kind === 'follow-up').flatMap((a, k) => [...(k ? [] : [{ t: 'h', level: 1, text: 'Follow-up dates' } as Block]), { t: 'li', text: `${a.text}. ${dueText(a)}` } as Block])] }
  return { ...base, title: 'Meeting Information', file: 'Meeting Information', blocks: [{ t: 'meta', rows: [...head, ['Subject', i.subject || NS], ['Objective', i.objective || NS], ['Meeting type', i.type || NS], ['Organizer', i.organizer || NS], ['Chairperson', i.chairperson || NS]] }, { t: 'h', level: 1, text: 'Participants' },
    m.participants.length ? { t: 'table', head: ['Name', 'Company', 'Designation', 'Department', 'Type', 'Speaker'], widths: [22, 20, 18, 16, 12, 12], rows: m.participants.map(p => [p.name, p.company, p.designation, p.department, p.kind, Object.keys(m.speakers).filter(k => m.speakers[k] === p.id).map(k => `Speaker ${+k + 1}`).join(', ')]) } : { t: 'p', text: NS },
    { t: 'h', level: 1, text: 'Agenda' }, ...(m.agenda.length ? m.agenda.map((a, k) => ({ t: 'p', text: `${k + 1}. ${a.title}` }) as Block) : [{ t: 'p', text: NS } as Block])] }
}
export const fileName = (d: ExportDoc, ext: string) => `${[d.company, d.meeting, d.date].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').slice(0, 90).trim() || 'Meeting'} - ${d.file}${d.draft && d.file !== 'Meeting Information' ? ' (draft)' : ''}.${ext}`

export function toTxt(d: ExportDoc): string {
  const out = [d.title.toUpperCase(), '='.repeat(d.title.length), ...(d.draft ? ['DRAFT, NOT YET APPROVED'] : []), '']
  for (const b of d.blocks) {
    if (b.t === 'h') out.push('', b.text, '-'.repeat(b.text.length))
    else if (b.t === 'p') out.push(b.bold ? `\n${b.text}:` : b.text)
    else if (b.t === 'li') out.push(`  - ${b.text}`)
    else if (b.t === 'meta') b.rows.forEach(([k, v]) => out.push(`${k}: ${v}`))
    else if (b.t === 'say') out.push('', `[${b.time}] ${b.who}${b.flag ? ` (${b.flag})` : ''}`, b.text)
    else b.rows.forEach(r => out.push('', ...r.map((c, i) => `${b.head[i]}: ${c}`)))
  }
  return out.join('\r\n') + '\r\n'
}
