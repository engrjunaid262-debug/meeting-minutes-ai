import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { listUsers } from '../core/vault'
import { NS, type ActionItem, type Doc, type Meeting, type Segment } from '../core/types'
import { Player } from '../core/player'
import { clock, speakerLabel } from '../core/notes'
import { formatDate } from '../core/dates'
import { notesModel, writeDocs } from '../core/processor'
import { deliver, keep, keptBlob, packageZip, render, type ExportRec, type Format } from '../export'
import type { DocKind } from '../export/model'
import { langName } from '../engine/languages'
import { Bar, Btn, Card, Do, Empty, Field, Icon, Loading, Note, Page, Tag, localTime, mb, useApp, useLoad, go } from './lib'
import { ActionEditor, ActionRow } from './reminders'
import { StatusTag, len } from './home'
import { live } from './live'
import { useLive } from './app'

const TABS: [string, string][] = [['', 'Overview'], ['transcript', 'Transcript'], ['notes', 'Detailed Notes'], ['minutes', 'Minutes'], ['actions', 'Actions'], ['files', 'Export'], ['sharing', 'Sharing']]
export function MeetingView({ id, tab = '', at }: { id: string; tab?: string; at?: string }) {
  const { s, ask, toast } = useApp(), L = useLive()
  const { data, error } = useLoad(async () => ({ m: await s.meeting(id), role: await s.role(id), segs: await s.transcript(id), notes: await s.doc(id, 'notes'), mom: await s.doc(id, 'mom'), actions: await s.actions(id), chunks: (await s.audioIndex(id)).length }), [id])
  if (!data) return <Loading error={error} />
  const { m, role } = data, owner = role === 'owner', edit = role !== 'viewer'
  const working = L.meeting?.id === id && !!L.status && !L.status.finished
  const stuck = owner && !working && !live.recording() && data.chunks > 0 && !m.processed.done
  const del = async () => { if (!(await ask({ title: 'Delete this meeting?', text: `"${m.info.title}" is removed with its recording, transcript, documents and reminders. This cannot be undone.`, ok: 'Delete meeting', danger: true }))) return; await s.deleteMeeting(id); toast('Meeting deleted'); go('history') }
  return <Page title={m.info.title} back={owner ? '#history' : '#shared'} sub={<>{[formatDate(m.info.date), m.info.company, len(m)].filter(Boolean).join(', ')} <StatusTag m={m} />{!owner && <> <Tag k="blue">Shared with you, {role}</Tag></>}</>}
    right={owner && <><Btn icon="edit" onClick={() => go(`edit/${id}`)}>Edit details</Btn><Do kind="danger" icon="trash" disabled={working} run={del}>Delete</Do></>}>
    {working ? <Processing id={id} /> : stuck ? <Note kind="warn"><div class="row between"><span>{m.status === 'recording' ? 'The app closed during this recording. Everything up to the last few seconds was saved.' : m.processed.sec > 1 ? `Processing stopped at ${clock(m.processed.sec)}. It continues from there.` : 'This recording has not been processed yet.'}</span><span class="row"><Btn kind="primary" onClick={() => void live.process(s, id)}>{m.processed.sec > 1 ? 'Resume processing' : 'Process recording'}</Btn><Btn onClick={() => go(`record/${id}`)}>Continue recording</Btn></span></div></Note>
      : owner && !data.chunks ? <Note><div class="row between"><span>Nothing has been recorded yet.</span><Btn kind="record" icon="mic" onClick={() => go(`record/${id}`)}>Go to recording</Btn></div></Note> : null}
    <nav class="tabs" aria-label="Meeting sections">{TABS.filter(t => owner || t[0] !== 'sharing').map(([k, t]) => <a key={k} href={`#meeting/${id}${k ? '/' + k : ''}`} class={tab === k ? 'on' : ''}>{t}</a>)}</nav>
    {tab === 'transcript' ? <TranscriptTab m={m} segs={working ? L.segs : data.segs} edit={edit && !working} at={at ? +at : undefined} hasAudio={data.chunks > 0} /> : tab === 'notes' || tab === 'minutes' ? <DocTab key={tab} m={m} kind={tab === 'notes' ? 'notes' : 'mom'} doc={tab === 'notes' ? data.notes : data.mom} actions={data.actions} edit={edit && !working} segs={data.segs} />
      : tab === 'actions' ? <ActionsTab m={m} actions={data.actions} edit={edit} /> : tab === 'files' ? <Files m={m} ready={!!data.mom} edit={edit} /> : tab === 'sharing' && owner ? <Sharing m={m} /> : <Overview m={m} segs={data.segs} actions={data.actions} edit={edit && !working} />}
  </Page>
}

function Processing({ id }: { id: string }) {
  const { s } = useApp(), st = useLive().status!
  if (st.error) return <Note kind="bad"><div class="row between"><span>{st.error} The recording is safe.</span><span class="row">{st.detail === 'models' && <Btn onClick={() => go('models')}>Install models</Btn>}<Btn kind="primary" onClick={() => void live.process(s, id)}>Try again</Btn></span></div></Note>
  // recognition, language detection and transcription advance together, segment by segment
  const phase = (i: number) => (st.stage >= 5 ? (i < st.stage && !(i === 7 && st.stage === 6) ? 'done' : i === st.stage ? 'now' : '') : i === 0 ? (st.stage > 0 ? 'done' : 'now') : st.stage >= 2 && i >= 1 && i <= 4 ? 'now' : st.stage === 1 && i === 1 ? 'now' : '')
  return <Card title="Preparing your documents" right={<strong>{st.pct}%</strong>}><Bar f={st.pct / 100} /><p class="sub" style="margin:8px 0 12px" role="status">{st.detail}{st.eta ? `. About ${st.eta < 90 ? `${Math.ceil(st.eta / 5) * 5} seconds` : `${Math.ceil(st.eta / 60)} minutes`} left for this step` : ''}</p>
    <ol class="stages" style="padding:0;margin:0">{live.STAGES.map((t, i) => { const p = i === 6 && st.stage >= 8 ? 'done' : i === 7 && st.stage === 6 ? 'done' : i === 6 && st.stage === 7 ? '' : phase(i); return <li key={t} class={p}><i>{p === 'done' ? <Icon n="check" s={13} /> : null}</i>{t}</li> })}</ol><p class="hint">Keep the app open. If it closes, processing continues from the last saved point.</p></Card>
}

function Overview({ m, segs, actions, edit }: { m: Meeting; segs: Segment[]; actions: ActionItem[]; edit: boolean }) {
  const { s, toast } = useApp(), i = m.info, un = segs.filter(x => x.uncertain && !x.reviewed).length, uc = actions.filter(a => a.due && !a.due.confirmed).length
  const facts: [string, string][] = [['Date', `${formatDate(i.date)}${i.startTime ? `, ${i.startTime}` : ''}${i.endTime ? ` to ${i.endTime}` : ''}`], ['Location', i.location], ['Subject', i.subject], ['Objective', i.objective], ['Type', i.type], ['Chairperson', i.chairperson], ['Organizer', i.organizer], ['Languages', `${langName(i.lang1)} and ${langName(i.lang2)}`]]
  return <div class="two"><div class="stack">
    {m.processed.done && <Card title="Review before you circulate">
      <a class="item" href={`#meeting/${m.id}/transcript`}><Icon n={un ? 'warn' : 'check'} /><div class="grow"><div class="t">{un ? `${un} unclear statement${un > 1 ? 's' : ''} in the transcript` : 'No unclear statements left'}</div></div></a>
      <a class="item" href={`#meeting/${m.id}/actions`}><Icon n={uc ? 'warn' : 'check'} /><div class="grow"><div class="t">{uc ? `${uc} date${uc > 1 ? 's' : ''} to confirm` : 'All dates are confirmed'}</div></div></a>
      <div class="item"><Icon n={m.approvedAt ? 'check' : 'mom'} /><div class="grow"><div class="t">{m.approvedAt ? `Minutes approved on ${localTime(m.approvedAt)}` : 'Minutes are a draft until you approve them'}</div></div>{edit && !m.approvedAt && <Do kind="primary" run={() => s.updateMeeting(m.id, q => { q.approvedAt = Date.now(); q.status = 'completed' }).then(() => toast('Minutes approved'))}>Approve minutes</Do>}</div></Card>}
    <Card title="Details"><div class="doc" style="padding:0;border:0"><dl>{facts.map(([k, v]) => <><dt>{k}</dt><dd>{v || NS}</dd></>)}</dl></div></Card></div>
    <div class="stack"><Card title={`Participants (${m.participants.length})`}>{m.participants.map(p => <div class="item" key={p.id}><div class="grow"><div class="t">{p.name}</div><div class="d">{[p.designation, p.department, p.company, p.kind].filter(Boolean).join(', ')}</div></div></div>)}{!m.participants.length && <Empty>No participants entered.</Empty>}</Card>
      <Card title="Agenda"><ol style="margin:0;padding-left:20px">{m.agenda.map(a => <li key={a.id} style="list-style:decimal">{a.title}</li>)}</ol>{!m.agenda.length && <Empty>No agenda entered.</Empty>}</Card>
      {m.audio.gaps.length > 0 && <Card title="Gaps in the recording">{m.audio.gaps.map((g, k) => <p key={k} class="sub">At {clock(g.at)}, about {Math.max(1, Math.round(g.ms / 1000))} s. {g.why}</p>)}</Card>}</div></div>
}

function TranscriptTab({ m, segs, edit, at, hasAudio }: { m: Meeting; segs: Segment[]; edit: boolean; at?: number; hasAudio: boolean }) {
  const { s, toast } = useApp()
  const [pos, setPos] = useState(at ?? 0), [playing, setPlaying] = useState(false), [dur, setDur] = useState(0), [q, setQ] = useState(''), [only, setOnly] = useState(false), [ed, setEd] = useState<string | null>(null), [txt, setTxt] = useState(''), [names, setNames] = useState(false), [max, setMax] = useState(150)
  const pl = useMemo(() => new Player(s, m.id, (p, on) => { setPos(p); setPlaying(on) }), [m.id])
  useEffect(() => { if (hasAudio) pl.load().then(d => { setDur(d); if (at) pl.seek(at) }).catch(() => {}); return () => pl.dispose() }, [pl])
  const list = segs.filter(x => (!only || (x.uncertain && !x.reviewed)) && (!q || `${x.text} ${x.original ?? ''} ${speakerLabel(m, x.spk)}`.toLowerCase().includes(q.toLowerCase())))
  const now = segs.find(x => pos >= x.start - 0.15 && pos < x.end + 0.2)?.id
  const seen = useRef(false)
  useEffect(() => { if (at !== undefined && !seen.current && segs.length) { seen.current = true; const k = segs.findIndex(x => x.end > at); if (k > max) setMax(k + 50); setTimeout(() => document.querySelector('.seg.now')?.scrollIntoView({ block: 'center' }), 120) } }, [segs.length])
  useEffect(() => { if (playing) { const e = document.querySelector('.seg.now') as HTMLElement | null; if (e) { const r = e.getBoundingClientRect(); if (r.bottom > innerHeight - 90 || r.top < 130) e.scrollIntoView({ block: 'center', behavior: 'smooth' }) } } }, [now])
  const save = async (f: (x: Segment[]) => Segment[]) => { await s.saveTranscript(m.id, f(segs)) }
  const spks = [...new Set(segs.map(x => x.spk))].sort((a, b) => a - b)
  const un = segs.filter(x => x.uncertain && !x.reviewed).length
  return <div class="stack">
    {hasAudio && dur > 0 && <div class="player"><Btn kind="primary" icon={playing ? 'pause' : 'play'} aria-label={playing ? 'Pause' : 'Play recording'} onClick={() => (playing ? pl.pause() : pl.play())} /><span class="tm">{clock(pos)}</span><input type="range" aria-label="Position" min={0} max={dur} step={0.5} value={pos} onInput={e => pl.seek(+e.currentTarget.value)} /><span class="tm">{clock(dur)}</span><select aria-label="Speed" onChange={e => pl.setSpeed(+e.currentTarget.value)}><option value="1">1x</option><option value="1.25">1.25x</option><option value="1.5">1.5x</option><option value="0.8">0.8x</option></select></div>}
    <div class="row"><input type="search" aria-label="Search transcript" placeholder="Search transcript" value={q} onInput={e => setQ(e.currentTarget.value)} style="flex:1;min-width:180px;width:auto" />{un > 0 && <Btn onClick={() => setOnly(!only)}>{only ? 'Show everything' : `Show ${un} to review`}</Btn>}{edit && spks.length > 0 && <Btn icon="user" onClick={() => setNames(!names)}>Name speakers</Btn>}</div>
    {names && <Card title="Who is speaking?"><p class="sub">Play a sample, then choose the person. Two speakers given the same name are treated as one person.</p>{spks.map(k => { const first = segs.filter(x => x.spk === k).sort((a, b) => b.end - b.start - (a.end - a.start))[0]; return <div class="item" key={k}><Btn icon="play" aria-label={`Play Speaker ${k + 1}`} onClick={() => pl.play(first.start)} /><div class="grow"><div class="t">Speaker {k + 1}</div><div class="d">{first.text.slice(0, 80)}</div></div><select aria-label={`Name of Speaker ${k + 1}`} style="width:auto;max-width:48%" value={m.speakers[k] ?? ''} onChange={e => { const v = e.currentTarget.value; void s.updateMeeting(m.id, q => { if (v) q.speakers[k] = v; else delete q.speakers[k] }) }}><option value="">Not named</option>{m.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div> })}<Note>After naming speakers or correcting text, open Detailed Notes and press Regenerate so the documents use the changes.</Note></Card>}
    <Card>{list.length ? list.slice(0, max).map(x => <div key={x.id} class={`seg ${x.id === now ? 'now' : ''} ${x.uncertain && !x.reviewed ? 'unsure' : ''}`}><button class="time" aria-label={`Play from ${clock(x.start)}`} onClick={() => pl.play(x.start)} disabled={!hasAudio}>{clock(x.start)}</button><div>
      <div class="sp">{ed === x.id ? <select aria-label="Speaker" value={x.spk} onChange={e => { const v = +e.currentTarget.value; void save(a => a.map(y => (y.id === x.id ? { ...y, spk: v, edited: true } : y))) }}>{[...spks, (spks[spks.length - 1] ?? 0) + 1].map(k => <option key={k} value={k}>{k > (spks[spks.length - 1] ?? 0) ? 'New speaker' : speakerLabel(m, k)}</option>)}</select> : speakerLabel(m, x.spk)}<Tag>{langName(x.lang)}</Tag>{x.edited && <Tag>Edited</Tag>}{x.uncertain && !x.reviewed && <Tag k="warn">{x.reasons[0] ?? 'Please check'}</Tag>}{edit && ed !== x.id && <button onClick={() => { setEd(x.id); setTxt(x.text) }}>Edit</button>}{edit && x.uncertain && !x.reviewed && ed !== x.id && <button onClick={() => save(a => a.map(y => (y.id === x.id ? { ...y, reviewed: true } : y)))}>Mark as correct</button>}</div>
      {ed === x.id ? <div class="stack" style="gap:8px;margin-top:6px"><textarea aria-label="Transcript text" value={txt} onInput={e => setTxt(e.currentTarget.value)} /><div class="row"><Do kind="primary" run={async () => { await save(a => a.map(y => (y.id === x.id ? { ...y, text: txt.trim(), edited: true, reviewed: true } : y))); setEd(null); toast('Saved') }}>Save</Do><Btn onClick={() => setEd(null)}>Cancel</Btn></div></div> : <div class="tx">{x.text || 'Translating…'}</div>}
      {x.original && <div class="orig" dir="auto">{x.original}</div>}</div></div>) : <Empty>{segs.length ? 'Nothing matches.' : m.processed.done ? 'No speech was found in this recording.' : 'The transcript appears here once the recording has been processed.'}</Empty>}{list.length > max && <Btn class="full" onClick={() => setMax(max + 200)}>Show more ({list.length - max})</Btn>}</Card></div>
}

function DocTab({ m, kind, doc, actions, edit, segs }: { m: Meeting; kind: 'notes' | 'mom'; doc: Doc | null; actions: ActionItem[]; edit: boolean; segs: Segment[] }) {
  const { s, toast, ask } = useApp(); const [ed, setEd] = useState<string | null>(null), [v, setV] = useState(''), [busy, setBusy] = useState('')
  const regen = async () => {
    if (doc?.editedAt && !(await ask({ title: 'Replace your edits?', text: 'You changed this document by hand. Regenerating writes it again from the transcript.', ok: 'Regenerate' }))) return
    if (live.busy()) throw new Error('Wait until the current meeting has finished.')
    setBusy('Loading'); try { const g = await notesModel(s, [m.info.lang1, m.info.lang2]).catch(() => null); await writeDocs(s, m.id, g, (_a, _b, d) => setBusy(d), kind === 'mom' ? 'mom' : undefined); toast(kind === 'mom' ? 'Minutes regenerated' : 'Notes, minutes and actions regenerated') } finally { setBusy('') }
  }
  if (!doc) return <Card><Empty action={edit && segs.length > 0 && <Do kind="primary" run={regen}>Prepare documents now</Do>}>{busy || 'This document appears once the recording has been processed.'}</Empty></Card>
  const table = actions.filter(a => a.kind === 'action'), full = kind === 'notes'
  const due = (a: ActionItem) => (!a.due ? NS : a.due.confirmed ? formatDate(a.due.date) : 'Date requires confirmation')
  const line = (t: string) => t.split(/(\[\d[\d:]*\])/).map((p, i) => (/^\[\d[\d:]*\]$/.test(p) ? <button key={i} class="ts" onClick={() => go(`meeting/${m.id}/transcript/${p.slice(1, -1).split(':').reduce((a, b) => a * 60 + +b, 0)}`)}>{p.slice(1, -1)}</button> : p))
  const save = async (id: string) => { await s.put(m.id, kind, { ...doc, editedAt: Date.now(), sections: doc.sections.map(x => (x.id === id ? { ...x, body: v } : x)) }); if (m.approvedAt) await s.updateMeeting(m.id, q => { delete q.approvedAt; q.status = 'review' }); setEd(null) }
  const exp = (f: Format) => async () => { const r = await render(s, m.id, kind, f); await keep(s, m.id, r.name, r.blob); await deliver(r.name, r.blob) }
  return <div class="stack"><div class="row between"><div class="row"><Do icon="file" run={exp('pdf')}>PDF</Do><Do icon="file" run={exp('docx')}>Word</Do><Do icon="file" run={exp('txt')}>Text</Do></div><div class="row">{edit && <Do run={regen}>{busy || 'Regenerate'}</Do>}{edit && !m.approvedAt && <Do kind="primary" icon="check" run={() => s.updateMeeting(m.id, q => { q.approvedAt = Date.now(); q.status = 'completed' }).then(() => toast('Approved'))}>Approve</Do>}{m.approvedAt && <Tag k="good">Approved</Tag>}</div></div>
    {!m.approvedAt && <p class="sub">Exports are marked as a draft until you approve the minutes. {doc.writer}.</p>}
    <article class="doc"><h1>{doc.title}</h1>{doc.sections.map(x => <section key={x.id}>{x.h && <h2 class={x.level === 2 ? 'l2' : ''}><span>{x.h}</span>{edit && x.kind === 'text' && x.body !== '' && ed !== x.id && <Btn kind="quiet" icon="edit" aria-label={`Edit ${x.h}`} onClick={() => { setEd(x.id); setV(x.body) }} />}</h2>}
      {ed === x.id ? <div class="stack" style="gap:8px"><textarea rows={Math.min(24, v.split('\n').length + 3)} value={v} onInput={e => setV(e.currentTarget.value)} aria-label={x.h} /><span class="hint">Start a line with "- " for a bullet point.</span><div class="row"><Do kind="primary" run={() => save(x.id)}>Save</Do><Btn onClick={() => setEd(null)}>Cancel</Btn></div></div>
        : x.kind === 'meta' ? <dl>{x.body.split('\n').filter(l => l.includes(':')).map(l => { const i = l.indexOf(':'); return <><dt>{l.slice(0, i)}</dt><dd>{l.slice(i + 1).trim()}</dd></> })}</dl>
        : x.kind === 'actions' ? (table.length ? <div class="tablewrap"><table class="cards"><thead><tr><th>Sr. No.</th><th>{full ? 'Action Required' : 'Action Item'}</th><th>Responsible Person</th>{full && <th>Department / Company</th>}<th>Target Date</th>{full && <th>Status</th>}</tr></thead><tbody>{table.map((a, i) => <tr key={a.id}><td data-l="Sr. No.">{i + 1}</td><td data-l="Action">{a.text}</td><td data-l="Responsible">{a.owner}</td>{full && <td data-l="Dept. / Company">{[a.department, a.company].filter(q => q && q !== NS).join(' / ') || NS}</td>}<td data-l="Target date">{due(a)}</td>{full && <td data-l="Status">{a.status}</td>}</tr>)}</tbody></table></div> : <p>No action item was recorded.</p>)
        : x.body.split('\n').filter(l => l.trim()).map((l, i, arr) => (/^\s*- /.test(l) ? <li key={i}>{line(l.replace(/^\s*- /, ''))}</li> : /^\s*- /.test(arr[i + 1] ?? '') ? <h4 key={i}>{l}</h4> : <p key={i}>{line(l)}</p>))}</section>)}</article></div>
}

function ActionsTab({ m, actions, edit }: { m: Meeting; actions: ActionItem[]; edit: boolean }) {
  const [add, setAdd] = useState(false)
  return <div class="stack"><div class="row between"><p class="sub">Each item links to what was said. Nothing is scheduled until its date is confirmed.</p>{edit && <Btn icon="plus" onClick={() => setAdd(true)}>Add action</Btn>}</div><Card>{actions.length ? actions.map(a => <ActionRow key={a.id} x={{ a, m }} />) : <Empty>No actions were found in this meeting.</Empty>}</Card>{add && <ActionEditor m={m} close={() => setAdd(false)} />}</div>
}

function Files({ m, ready, edit }: { m: Meeting; ready: boolean; edit: boolean }) {
  const { s, toast } = useApp(); const [z, setZ] = useState<{ f: number; t: string } | null>(null), [blob, setBlob] = useState<{ name: string; blob: Blob } | null>(null)
  const { data: ex } = useLoad(() => s.get<ExportRec[]>(m.id, 'exports'), [m.id])
  const kinds: [DocKind, string][] = [['transcript', 'Full Meeting Transcript'], ['notes', 'Detailed Meeting Notes'], ['mom', 'Short Minutes of Meeting'], ['actions', 'Action Items']]
  const exp = (k: DocKind, f: Format) => async () => { const r = await render(s, m.id, k, f); await keep(s, m.id, r.name, r.blob); await deliver(r.name, r.blob) }
  return <div class="two"><div class="stack"><Card title="Documents">{!ready && <Note>Process the recording first to get complete documents.</Note>}{kinds.map(([k, t]) => <div class="item" key={k}><div class="grow t">{t}</div><div class="row"><Do run={exp(k, 'pdf')}>PDF</Do><Do run={exp(k, 'docx')}>Word</Do><Do run={exp(k, 'txt')}>Text</Do></div></div>)}{!m.approvedAt && ready && <p class="hint">Files are marked as a draft until the minutes are approved.</p>}</Card>
    <Card title="Export Complete Meeting Package"><p>One ZIP file with the meeting information, original recording, transcript, notes, minutes and action items.</p><Note kind="warn">The ZIP file is not encrypted. Anyone who receives it can open it.</Note><div class="row" style="margin-top:12px">{blob ? <Btn kind="primary" onClick={() => deliver(blob.name, blob.blob)}>Save ZIP ({mb(blob.blob.size)})</Btn> : <Do kind="primary" icon="file" run={async () => { setZ({ f: 0, t: '' }); try { const r = await packageZip(s, m.id, (f, t) => setZ({ f, t })); await keep(s, m.id, r.name, null); setBlob(r); if (!/iPhone|iPad/.test(navigator.userAgent)) await deliver(r.name, r.blob) } finally { setZ(null) } }}>Create ZIP package</Do>}</div>{z && <><Bar f={z.f} /><p class="sub">{z.t}</p></>}</Card></div>
    <Card title="Exported earlier">{ex?.length ? ex.map(e => <div class="item" key={e.id}><div class="grow"><div class="t">{e.name}</div><div class="d">{localTime(e.at)}</div></div>{e.data && <Btn onClick={() => deliver(e.name, keptBlob(e))}>Open</Btn>}</div>) : <Empty>{edit ? 'Exports are kept here with the meeting.' : 'No exports yet.'}</Empty>}</Card></div>
}

function Sharing({ m }: { m: Meeting }) {
  const { s, toast, ask } = useApp(); const [to, setTo] = useState(''), [role, setRole] = useState<'viewer' | 'editor'>('viewer')
  const { data } = useLoad(async () => ({ users: (await listUsers()).filter(u => u.id !== s.id), grants: await s.grantsOf(m.id) }), [m.id])
  if (!data) return <Loading />
  const name = (id: string) => data.users.find(u => u.id === id)?.name ?? 'Removed user', rest = data.users.filter(u => !data.grants.some(g => g.toId === u.id))
  return <div class="stack"><Card title="Who can open this meeting" right={<Tag k={data.grants.length ? 'blue' : 'good'}>{data.grants.length ? 'Shared' : 'Private'}</Tag>}>
    <div class="item"><div class="grow"><div class="t">{s.user.name} (you)</div><div class="d">Owner</div></div></div>
    {data.grants.map(g => <div class="item" key={g.id}><div class="grow"><div class="t">{name(g.toId)}</div><div class="d">Since {localTime(g.at)}</div></div><select aria-label="Permission" style="width:auto" value={g.role} onChange={e => void s.share(m.id, g.toId, e.currentTarget.value as any).catch(x => toast(x.message, true))}><option value="viewer">Viewer</option><option value="editor">Editor</option></select><Do kind="danger" run={async () => { if (await ask({ title: `Remove access for ${name(g.toId)}?`, text: 'They lose access at once. Actions assigned to them become unassigned, and the meeting is locked again with a new key.', ok: 'Remove access', danger: true })) { await s.revoke(m.id, g.toId); toast('Access removed') } }}>Revoke</Do></div>)}</Card>
    <Card title="Share with another user on this device">{rest.length ? <div class="form duo"><Field label="User"><select value={to} onChange={e => setTo(e.currentTarget.value)}><option value="">Choose a user</option>{rest.map(u => <option key={u.id} value={u.id}>{u.name} ({u.username})</option>)}</select></Field><Field label="Permission"><select value={role} onChange={e => setRole(e.currentTarget.value as any)}><option value="viewer">Viewer, can read and listen</option><option value="editor">Editor, can also change text and actions</option></select></Field><Do kind="primary" disabled={!to} run={async () => { await s.share(m.id, to, role); setTo(''); toast('Meeting shared') }}>Share this meeting</Do></div> : <Empty>{data.users.length ? 'Everyone on this device already has access.' : 'There is no other account on this device. Others can create one from the sign-in screen.'}</Empty>}<p class="hint">Only this meeting is shared. Your other meetings, reminders and settings stay private.</p></Card></div>
}
