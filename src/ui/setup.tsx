import { useEffect, useRef, useState } from 'preact/hooks'
import { blankInfo } from '../core/vault'
import { missingPacks, packsFor, states, type Pack } from '../core/models'
import { type Blocked, Recorder, storage } from '../core/recorder'
import { importAudio } from '../core/import-audio'
import { uid, type AgendaItem, type Meeting, type MeetingInfo, type Participant } from '../core/types'
import { clock, speakerLabel } from '../core/notes'
import { langName, pairProblem } from '../engine/languages'
import { Btn, Card, Do, Field, Icon, Input, LangPicker, Loading, Note, Page, Tag, mb, useApp, useLoad, go } from './lib'
import { live } from './live'
import { installer } from './setup-models'
import { useLive } from './app'

const TYPES = ['Internal meeting', 'Management meeting', 'Production meeting', 'Quality control meeting', 'Technical meeting', 'Project review', 'Procurement meeting', 'Commercial negotiation', 'Supplier meeting', 'Customer meeting', 'Financial meeting', 'Board meeting', 'Other']
const AGENDA = ['Introduction and meeting objective', 'Review of previous meeting decisions', 'Technical discussion', 'Production and quality concerns', 'Commercial discussion', 'Decisions and action plan', 'Any other business']
const person = (company = ''): Participant => ({ id: uid(), name: '', company, designation: '', department: '', kind: 'Internal' })
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function MissingNote({ langs }: { langs: [string, string] }) {
  const { prefs } = useApp(); const [p, setP] = useState<Pack[] | null>(null), [inst, setInst] = useState(installer.get())
  useEffect(() => installer.sub(() => setInst(installer.get())), [])
  useEffect(() => { let on = true; if (pairProblem(...langs)) { setP([]); return } states().then(() => missingPacks(packsFor(langs, prefs.tier).required)).then(x => on && setP(x), () => on && setP([])); return () => { on = false } }, [langs.join(), prefs.tier])
  return p?.length ? <Note kind="warn">These languages need {mb(p.reduce((a, x) => a + x.size, 0))} of models that are not installed yet: {p.map(x => x.name).join(', ')}. {p.some(x => x.id === 'notes-gemma') && 'The Urdu set is large, but gives much better English. '}You can record now and process the meeting later. <Btn disabled={!!inst.run} onClick={() => { void installer.start(p.map(x => x.id)).then(ok => ok && setP([])) }}>{inst.run ? inst.run.what : 'Install now'}</Btn>{inst.error && <span class="err">{inst.error}</span>}</Note>
    : langs.includes('ur') && !(globalThis as any).mmaiDesktop ? <Note kind="warn">Urdu is weak in this version. The Windows program has a much stronger Urdu set.</Note> : null
}

export function MeetingForm({ id }: { id?: string }) {
  const { s, prefs, toast } = useApp()
  const [i, setI] = useState<MeetingInfo | null>(null), [ps, setPs] = useState<Participant[]>([]), [ag, setAg] = useState<AgendaItem[]>([]), [err, setErr] = useState<Record<string, string>>({}), [m0, setM0] = useState<Meeting | null>(null), [item, setItem] = useState('')
  useEffect(() => { (async () => {
    if (id) { const m = await s.meeting(id); setM0(m); setI(m.info); setPs(m.participants); setAg(m.agenda) }
    else { const last = (await s.myMeetings())[0]; setI(blankInfo({ company: prefs.company || last?.info.company || '', date: today(), startTime: new Date().toTimeString().slice(0, 5), lang1: last?.info.lang1 ?? 'en', lang2: last?.info.lang2 ?? 'zh-Hans', glossary: last?.info.glossary ?? '' })); setPs([{ ...person(prefs.company), name: s.user.name }]); setAg([]) }
  })().catch(e => toast(e.message, true)) }, [id])
  if (!i) return <Loading />
  const set = (k: keyof MeetingInfo) => (v: string) => setI({ ...i, [k]: v })
  const setP = (k: number, f: keyof Participant, v: string) => setPs(ps.map((p, n) => (n === k ? { ...p, [f]: v } : p)))
  const move = (k: number, d: number) => { const a = [...ag]; const [x] = a.splice(k, 1); a.splice(k + d, 0, x); setAg(a) }
  const addItem = () => { if (item.trim()) { setAg([...ag, { id: uid(), title: item.trim() }]); setItem('') } }
  const save = async (next: 'record' | 'open') => {
    const e: Record<string, string> = {}
    if (!i.title.trim()) e.title = 'Enter a meeting title.'
    if (!i.date) e.date = 'Choose the meeting date.'
    const lp = pairProblem(i.lang1, i.lang2); if (lp) e.lang = lp
    setErr(e)
    if (Object.keys(e).length) { document.querySelector('.page')?.scrollIntoView(); throw new Error('Some details are missing.') }
    const people = ps.filter(p => p.name.trim()), info = { ...i, expectedSpeakers: +i.expectedSpeakers || 0 }
    let mid = id
    if (id) await s.updateMeeting(id, m => { m.info = info; m.participants = people; m.agenda = ag.filter(a => a.title.trim()) })
    else mid = (await s.createMeeting({ status: 'draft', tz: Intl.DateTimeFormat().resolvedOptions().timeZone, info, participants: people, agenda: ag.filter(a => a.title.trim()), speakers: {}, audio: { samples: 0, chunks: 0, gaps: [] }, processed: { sec: 0, done: false } })).id
    if (!id && i.company && !prefs.company) await s.setPrefs({ company: i.company })
    go(next === 'record' ? `record/${mid}` : `meeting/${mid}`)
  }
  const recorded = !!m0?.audio.samples
  return <Page title={id ? 'Edit meeting details' : 'New Meeting'} sub="These details appear at the top of every document" back={id ? `#meeting/${id}` : '#'}>
    <Card title="Meeting Language Configuration"><div class="langs">
      <div><label class="lab" for="l1">Language 1</label><LangPicker id="l1" value={i.lang1} other={i.lang2} set={set('lang1')} /></div>
      <div><label class="lab" for="l2">Language 2</label><LangPicker id="l2" value={i.lang2} other={i.lang1} set={set('lang2')} /></div></div>
      {err.lang && <span class="err">{err.lang}</span>}<p class="hint">People can switch between these two at any time. Everything is written in English.{recorded ? ' Changing a language applies when the recording is processed again.' : ''}</p>
      <MissingNote langs={[i.lang1, i.lang2]} /></Card>
    <Card title="Meeting details"><div class="form">
      <Field label="Company name"><Input value={i.company} set={set('company')} /></Field><Field label="Meeting title" error={err.title}><Input value={i.title} set={set('title')} name="title" /></Field><Field label="Meeting subject"><Input value={i.subject} set={set('subject')} /></Field>
      <Field label="Meeting date" error={err.date}><Input type="date" value={i.date} set={set('date')} /></Field><Field label="Start time"><Input type="time" value={i.startTime} set={set('startTime')} /></Field><Field label="End time" hint="Filled in when recording stops"><Input type="time" value={i.endTime} set={set('endTime')} /></Field>
      <Field label="Location"><Input value={i.location} set={set('location')} /></Field><Field label="Meeting type"><select value={i.type} onChange={e => set('type')(e.currentTarget.value)}>{TYPES.map(t => <option key={t}>{t}</option>)}</select></Field><Field label="Organizer"><Input value={i.organizer} set={set('organizer')} list="ppl" /></Field>
      <Field label="Chairperson"><Input value={i.chairperson} set={set('chairperson')} list="ppl" /></Field><Field label="Number of speakers" hint="0 finds it automatically"><Input type="number" min={0} max={20} inputmode="numeric" value={i.expectedSpeakers} set={v => setI({ ...i, expectedSpeakers: +v })} /></Field><Field label="Names and technical terms" hint="Separate with commas. Helps names come out right"><Input value={i.glossary} set={set('glossary')} /></Field>
      <Field label="Meeting objective" wide><textarea value={i.objective} onInput={e => set('objective')(e.currentTarget.value)} /></Field></div><datalist id="ppl">{ps.map(p => <option key={p.id} value={p.name} />)}</datalist></Card>
    <Card title="Participants" right={<Btn icon="plus" onClick={() => setPs([...ps, person(i.company)])}>Add participant</Btn>}>
      {ps.map((p, k) => <div class="person" key={p.id}><Field label="Name"><Input value={p.name} set={v => setP(k, 'name', v)} /></Field><Field label="Company"><Input value={p.company} set={v => setP(k, 'company', v)} /></Field><Field label="Designation"><Input value={p.designation} set={v => setP(k, 'designation', v)} /></Field><Field label="Department"><Input value={p.department} set={v => setP(k, 'department', v)} /></Field><Field label="Type"><select value={p.kind} onChange={e => setP(k, 'kind', e.currentTarget.value)}><option>Internal</option><option>External</option></select></Field><Btn kind="quiet" icon="trash" aria-label={`Remove ${p.name || 'participant'}`} onClick={() => setPs(ps.filter((_, n) => n !== k))} /></div>)}
      {!ps.length && <p class="sub">No participants added.</p>}</Card>
    <Card title="Agenda" right={!ag.length && <Btn onClick={() => setAg(AGENDA.map(title => ({ id: uid(), title })))}>Use the standard agenda</Btn>}>
      {ag.map((a, k) => <div class="agenda" key={a.id}><b>{k + 1}.</b><Input aria-label={`Agenda item ${k + 1}`} value={a.title} set={v => setAg(ag.map((x, n) => (n === k ? { ...x, title: v } : x)))} /><Btn kind="quiet" icon="up" disabled={!k} aria-label="Move up" onClick={() => move(k, -1)} /><Btn kind="quiet" icon="down" disabled={k === ag.length - 1} aria-label="Move down" onClick={() => move(k, 1)} /><Btn kind="quiet" icon="trash" aria-label="Delete item" onClick={() => setAg(ag.filter((_, n) => n !== k))} /></div>)}
      <form class="agenda" onSubmit={e => { e.preventDefault(); addItem() }}><Input aria-label="New agenda item" placeholder="Add an agenda item" value={item} set={setItem} /><Btn icon="plus" type="submit" onClick={addItem}>Add</Btn></form></Card>
    <div class="row">{!recorded && <Do kind="primary" icon="mic" run={() => save('record')}>Save and go to recording</Do>}<Do kind={recorded ? 'primary' : 'plain'} run={() => save('open')}>Save</Do></div>
  </Page>
}

export function Record({ id }: { id: string }) {
  const { s, prefs, toast, ask } = useApp(), L = useLive()
  const mine = L.meeting?.id === id && live.recording()
  const { data: m, error } = useLoad(() => s.meeting(id), [id])
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]), [mic, setMic] = useState(''), [free, setFree] = useState<number | null>(null), [liveText, setLive] = useState(prefs.live), box = useRef<HTMLDivElement>(null), [micBad, setMicBad] = useState(''), [blocked, setBlocked] = useState<Blocked | null>(null)
  useEffect(() => { void Recorder.mics().then(setMics); void storage().then(x => setFree(x?.free ?? null)) }, [mine])
  useEffect(() => { const b = box.current; if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 160) b.scrollTop = b.scrollHeight }, [L.segs.length])
  if (!m) return <Loading error={error} />
  const phone = /iPhone|iPad|Android/.test(navigator.userAgent), mins = free ? Math.floor(free / 32000 / 60 / 1.05) : null
  const langs = [m.info.lang1, m.info.lang2]
  const start = async () => {
    if (mins !== null && mins < 10 && !(await ask({ title: 'Storage is almost full', text: `There is room for about ${mins} minutes of recording. Free some space for a longer meeting.`, ok: 'Record anyway' }))) return
    setMicBad(''); setBlocked(null)
    try { await live.start(s, m, { mic: mic || undefined, liveText }) } catch (e: any) { if (e.blocked) { setBlocked(e.blocked); return } setMicBad(e.message); throw e }
  }
  const stop = async () => { if (!(await ask({ title: 'Finish this meeting?', text: 'Recording stops and the transcript, notes and minutes are prepared.', ok: 'Stop recording', danger: true }))) return; await live.stop(s); go(`meeting/${id}`); void live.process(s, id) }
  const st = mine ? L.mic : 'idle', state: Record<string, string> = { idle: 'Ready to record', starting: 'Starting the microphone', recording: 'Listening', paused: 'Paused', interrupted: 'Interrupted, not recording' }
  return <div class="page"><div class="rec">
    <div class="pagehead">{!mine && <a class="backlink" href={`#meeting/${id}`} aria-label="Back"><Icon n="back" /></a>}<div class="grow"><h1>{m.info.title}</h1><p class="sub">{m.info.company}</p></div></div>
    <div class="recpanel"><div class="recstate" role="status"><span class={`dot ${st === 'recording' ? 'live' : ''}`} />{state[st]}</div>
      <div class="clock" aria-label="Recording time">{clock(mine ? L.samples / 16000 : m.audio.samples / 16000)}</div>
      <div class="wave" aria-hidden="true">{(mine ? L.levels : new Array(48).fill(0)).map((v, k) => <i key={k} style={{ height: `${Math.max(5, v * 100)}%`, opacity: st === 'recording' ? 1 : 0.35 }} />)}</div>
      <div class="reclangs">{langs.map(l => <span key={l} class={mine && L.info?.lang === l && st === 'recording' ? 'on' : ''}>{langName(l)}</span>)}</div>
      <div class="recbtns">{!mine ? <Do kind="record" icon="mic" run={start}>{m.audio.samples ? 'Continue Recording' : 'Start Recording'}</Do> : <>
        {st === 'recording' ? <Btn icon="pause" onClick={() => live.pause()}>Pause</Btn> : <Do icon="play" disabled={st === 'starting'} run={async () => { await live.resume() }}>Resume</Do>}<Do kind="record" icon="stop" disabled={st === 'starting'} run={stop}>Stop</Do></>}</div>
      <div class="recfacts">{mine ? <><span>Saved every 5 seconds</span>{L.info && L.info.spk >= 0 && <span>Now speaking: {speakerLabel(m, L.info.spk)}</span>}{L.info && L.info.behind > 20 && st !== 'paused' && <span>Transcript is {Math.round(L.info.behind)} s behind</span>}</> : mins !== null && <span>Room for about {mins > 6000 ? 'more than 100 hours' : mins > 180 ? `${Math.floor(mins / 60)} hours` : `${mins} minutes`} of recording</span>}</div></div>
    {mine && L.warn && <Note kind="bad">{L.warn}</Note>}
    {!mine && blocked && <BlockedNote b={blocked} />}
    {!mine && micBad && <><Note kind="bad">{micBad}</Note>{(globalThis as any).mmaiDesktop?.micSettings && <Btn icon="mic" onClick={() => void (globalThis as any).mmaiDesktop.micSettings()}>Open Windows microphone settings</Btn>}</>}
    {!mine && <Card title="Before you start"><div class="form duo"><Field label="Microphone"><select value={mic} onChange={e => setMic(e.currentTarget.value)}><option value="">Default microphone</option>{mics.filter(d => d.deviceId !== 'default' && d.label).map(d => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select></Field>
      <label class="check"><input type="checkbox" checked={liveText} onChange={e => setLive(e.currentTarget.checked)} /><span>Show the transcript during the meeting. Turn this off to save battery; the full transcript is made afterwards.</span></label></div>
      {phone && <Note kind="warn">Keep this screen open and unlocked. A phone stops the microphone when the screen locks, another app opens or a call arrives. What was recorded before that is safe.</Note>}
      <MissingNote langs={langs as [string, string]} />
      <p class="hint">Place the device near the middle of the table. Tell everyone that the meeting is being recorded.</p>
      {!m.audio.samples && <label class="btn">Use an existing audio file<input type="file" accept="audio/*,video/mp4" hidden onChange={async e => { const f = e.currentTarget.files?.[0]; if (!f) return; try { toast('Reading the audio file'); await importAudio(s, id, f); go(`meeting/${id}`); void live.process(s, id) } catch (x: any) { toast(x.message, true) } }} /></label>}</Card>}
    {mine && <Card title="Live English transcript" right={L.info?.threads === 1 ? <Tag k="warn">Slow mode</Tag> : null}>
      {L.engine && <p class="sub"><span class="spin" /> {L.engine}. Recording is already running.</p>}{L.engineError && <Note kind="warn">{L.engineError} Recording continues, and the transcript can be made afterwards.</Note>}
      {L.segs.some(x => x.rough && !x.text) && <p class="sub">Urdu is shown here as a quick draft. The better translation is made after you stop.</p>}
      <div class="livebox" ref={box} aria-live="off">{L.segs.slice(-60).map(x => <div key={x.id} class={`seg ${x.uncertain ? 'unsure' : ''}`}><span class="sub">{clock(x.start)}</span><div><div class="sp">{speakerLabel(m, x.spk)} <Tag>{langName(x.lang)}</Tag></div><div class="tx">{x.text || x.rough || 'Translating…'}</div></div></div>)}{!L.segs.length && !L.engine && !L.engineError && <p class="sub">{liveText ? 'Text appears a few seconds after people speak.' : 'The live transcript is off. The full transcript is made after the meeting.'}</p>}</div></Card>}
  </div></div>
}

/** The microphone is refused by a security program. Only the person can allow it, so say exactly where. */
function BlockedNote({ b }: { b: Blocked }) {
  const { toast } = useApp(), who = b.names.join(', '), d = (globalThis as any).mmaiDesktop
  const kasp = /kaspersky/i.test(who), eset = /eset/i.test(who), bit = /bitdefender/i.test(who)
  const it = `Please allow microphone access for the program "Meeting Minutes AI" on my computer${who ? ` in ${who}` : ''}.\n${kasp ? 'In Kaspersky Endpoint Security it must be in the Trusted group, or have the right to access sound recording devices (Host Intrusion Prevention).\n' : ''}Programs:\n${b.programs.join('\n')}\nWindows answers: ${b.codes}`
  return <Card title={who ? `${who} is most likely blocking the microphone` : 'A security program is most likely blocking the microphone'}><div class="stack" data-test="blocked">
    <p>Windows refuses the microphone to this app in the way that is typical for antivirus protection. The antivirus has to allow it once.</p>
    <ol class="steps">
      {kasp ? <><li>Open Kaspersky, then <b>Security</b>, <b>Intrusion Prevention</b>, <b>Manage applications</b>.</li><li>Double-click <b>Meeting Minutes AI</b> and open the <b>Rights</b> tab.</li><li>Go to <b>Operating system modification</b>, <b>Suspicious modifications in the operating system</b>, <b>Access sound recording devices</b>. Choose <b>Allow</b>, then <b>Save</b>.</li><li>Do the same for <b>mmrec.exe</b> if it is in the list.</li></>
        : eset ? <><li>Open ESET, then <b>Advanced setup</b>, <b>Protections</b>, <b>Device control</b>, <b>Microphone Monitor</b>.</li><li>Open the rules and allow the two programs below.</li></>
        : bit ? <><li>Open Bitdefender, then <b>Privacy</b>, <b>Video &amp; Audio Protection</b>, <b>Settings</b>, <b>Audio Protection</b>.</li><li>Press <b>Add application</b>, choose the two programs below and allow them.</li></>
        : <><li>Open your antivirus and find its microphone, privacy or application control settings.</li><li>Allow the two programs below, or add them to the trusted programs.</li></>}
      <li>Close this app, open it again and press <b>Start Recording</b>.</li></ol>
    <p class="sub" style="word-break:break-all">{b.programs.map(x => <div key={x}>{x}</div>)}</p>
    <p>On a company computer these settings may be locked. Send the request to your IT department:</p>
    <div class="row"><Do run={async () => { await navigator.clipboard.writeText(it); toast('Copied. Paste it into a message to IT.') }}>Copy the request for IT</Do></div>
    <p><b>To record today:</b> use the Windows Sound Recorder, which antivirus programs normally allow. Save the recording, then choose <b>Use an existing audio file</b> below. The transcript and minutes are made in the same way.</p>
    {d?.soundRecorder && <div class="row"><Btn icon="mic" onClick={() => void d.soundRecorder()}>Open Windows Sound Recorder</Btn></div>}
    <p class="sub">Windows codes: {b.codes}</p></div></Card>
}
