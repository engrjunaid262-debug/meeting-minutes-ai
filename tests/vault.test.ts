import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import * as V from '../src/core/vault'
import type { ActionItem } from '../src/core/types'

const mk = (title: string): any => ({ status: 'draft', tz: 'Asia/Karachi', info: V.blankInfo({ title, date: '2026-12-29' }), participants: [], agenda: [], speakers: {}, audio: { samples: 0, chunks: 0, gaps: [] }, processed: { sec: 0, done: false } })
const act = (m: string, text: string): ActionItem => ({ id: crypto.randomUUID(), meetingId: m, kind: 'action', text, owner: '', company: '', department: '', agendaId: '', segId: '', at: 0, quote: '', due: null, followUp: null, status: 'New', confidence: 1, comments: [], offsets: [], custom: [], remindAt: '09:00', tz: 'UTC' })
const P = 'Correct-horse-1'
let a: V.Session, b: V.Session, c: V.Session, ma: any, ma2: any, mb: any, rkA: string
const denied = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(V.AccessDenied)

beforeAll(async () => {
  const r = await V.register('Junaid', 'Junaid S', P); a = r.session; rkA = r.recoveryKey
  b = (await V.register('ali@example.com', 'Ali', P + 'b')).session
  c = (await V.register('sara', 'Sara', P + 'c')).session
  ma = await a.createMeeting(mk('Supplier secret price')); ma2 = await a.createMeeting(mk('Board plan')); mb = await b.createMeeting(mk('Ali private'))
  await a.addAudio(ma.id, 0, Int16Array.from([1, 2, 3])); await a.saveAction(act(ma.id, 'A task')); await b.saveAction(act(mb.id, 'B task'))
}, 60000)

describe('accounts', () => {
  it('rejects weak and duplicate accounts', async () => { await expect(V.register('x1y', '', 'short')).rejects.toThrow(); await expect(V.register('JUNAID', '', P)).rejects.toThrow(/taken/) })
  it('rejects a wrong password', async () => { await expect(V.login('junaid', 'nope-nope-1')).rejects.toBeInstanceOf(V.BadLogin) })
  it('stores nothing readable', async () => {
    const dbs = await indexedDB.databases(); let dump = ''
    for (const d of dbs) { const db = await new Promise<IDBDatabase>(ok => { const r = indexedDB.open(d.name!); r.onsuccess = () => ok(r.result) }); for (const s of db.objectStoreNames) { const rows: any[] = await new Promise(ok => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result) }); for (const x of rows) dump += JSON.stringify(x, (_, v) => (v instanceof Uint8Array ? new TextDecoder('latin1').decode(v) : v)) } db.close() }
    expect(dump).toContain('junaid'); for (const s of ['Supplier secret', 'Board plan', 'Ali private', 'A task', P]) expect(dump).not.toContain(s)
  })
})
describe('isolation (tests 14, 15, 17, 18)', () => {
  it('lists only own meetings and reminders', async () => {
    expect((await a.myMeetings()).map(m => m.info.title).sort()).toEqual(['Board plan', 'Supplier secret price']); expect((await b.myMeetings()).map(m => m.info.title)).toEqual(['Ali private']); expect(await c.myMeetings()).toEqual([])
    expect((await a.myActions()).map(x => x.a.text)).toEqual(['A task']); expect((await b.myActions()).map(x => x.a.text)).toEqual(['B task'])
  })
  it('denies direct ids for every operation', async () => {
    await denied(b.meeting(ma.id)); await denied(b.transcript(ma.id)); await denied(b.audio(ma.id, 0)); await denied(b.audioIndex(ma.id)); await denied(b.doc(ma.id, 'mom')); await denied(b.actions(ma.id)); await denied(b.put(ma.id, 'mom', {})); await denied(b.saveTranscript(ma.id, [])); await denied(b.deleteMeeting(ma.id)); await denied(b.share(ma.id, c.id, 'viewer')); await denied(b.saveAction(act(ma.id, 'x'))); await denied(b.addAudio(ma.id, 1, new Int16Array(1))); await denied(b.updateMeeting(ma.id, () => {}))
  })
  it('administrator cannot read others', async () => { expect(a.user.admin).toBe(true); await denied(a.meeting(mb.id)); await expect(b.deleteAccount(c.id)).rejects.toBeInstanceOf(V.AccessDenied) })
  it('a copied record does not open in another account', async () => {
    const sealed = await a.sealed(); await b.merge({ recs: sealed.recs.filter(r => r.k[0] === ma2.id), keys: sealed.keys.filter(k => k.m === ma2.id), gone: [] })
    await expect(b.meeting(ma2.id)).rejects.toThrow(); expect((await b.myMeetings()).map(m => m.info.title)).toEqual(['Ali private'])
    expect((await a.meeting(ma2.id)).info.title).toBe('Board plan')
  })
  it('a closed session reads nothing', async () => { const s = await V.login('sara', P + 'c'); s.close(); await denied(s.myMeetings()); await denied(s.prefs()) })
})
describe('sharing (test 16)', () => {
  it('viewer sees one meeting and cannot write', async () => {
    await a.share(ma.id, b.id, 'viewer')
    expect((await b.sharedWithMe()).map(s => [s.meeting.info.title, s.role, s.owner])).toEqual([['Supplier secret price', 'viewer', 'Junaid S']])
    expect(Array.from((await b.audio(ma.id, 0))!)).toEqual([1, 2, 3]); await expect(b.meeting(ma2.id)).rejects.toThrow()
    await denied(b.put(ma.id, 'mom', {})); await denied(b.share(ma.id, c.id, 'viewer')); await denied(c.meeting(ma.id)); expect((await b.myActions()).map(x => x.a.text)).toEqual(['B task'])
  })
  it('assigned user gets only that action and can only move it forward', async () => {
    const [t] = await a.actions(ma.id); await a.saveAction(act(ma.id, 'Other task')); await expect(a.saveAction({ ...t, assignedTo: c.id })).rejects.toThrow(/Share/)
    await a.saveAction({ ...t, assignedTo: b.id }); expect((await b.myActions()).map(x => x.a.text).sort()).toEqual(['A task', 'B task'])
    await b.saveAction({ ...t, text: 'changed', status: 'Completed' }); const n = (await a.actions(ma.id)).find(x => x.id === t.id)!; expect([n.text, n.status]).toEqual(['A task', 'Completed'])
  })
  it('a viewer grant edited in storage stops working instead of gaining rights', async () => {
    const db = await new Promise<IDBDatabase>(ok => { const r = indexedDB.open('mmai-accounts'); r.onsuccess = () => ok(r.result) })
    const all: any[] = await new Promise(ok => { const r = db.transaction('grants').objectStore('grants').getAll(); r.onsuccess = () => ok(r.result) }); const g = all[0]
    const put = (x: any) => new Promise<void>(ok => { const t = db.transaction('grants', 'readwrite'); t.objectStore('grants').put(x); t.oncomplete = () => ok() })
    await put({ ...g, role: 'editor' }); await expect(b.put(ma.id, 'mom', {})).rejects.toThrow(); const b2 = await V.login('ali@example.com', P + 'b'); await expect(b2.put(ma.id, 'mom', {})).rejects.toThrow(); await put(g); db.close(); b2.close()
  })
  it('editor can write, revoke is immediate and re-keys', async () => {
    await a.share(ma.id, b.id, 'editor'); await a.share(ma.id, c.id, 'viewer'); await c.meeting(ma.id); await b.put(ma.id, 'mom', { title: 'x' }); expect(((await a.doc(ma.id, 'mom')) as any).title).toBe('x')
    await a.revoke(ma.id, b.id); await denied(b.meeting(ma.id)); expect(await b.sharedWithMe()).toEqual([])
    expect((await c.meeting(ma.id)).info.title).toBe('Supplier secret price'); expect(Array.from((await a.audio(ma.id, 0))!)).toEqual([1, 2, 3]); expect((await a.actions(ma.id)).every(x => x.assignedTo !== b.id)).toBe(true)
  })
})
describe('recovery', () => {
  it('recovery key sets a new password and old one stops working', async () => {
    const r = await V.recover('junaid', rkA.toLowerCase(), 'New-password-9'); expect((await r.session.myMeetings()).length).toBe(2); expect(r.recoveryKey).not.toBe(rkA)
    await expect(V.login('junaid', P)).rejects.toBeInstanceOf(V.BadLogin); expect((await (await V.login('junaid', 'New-password-9')).myMeetings()).length).toBe(2)
  }, 30000)
  it('slows down guessing', async () => { for (let i = 0; i < 5; i++) await V.login('sara', 'wrong-pass-1').catch(() => {}); await expect(V.login('sara', P + 'c')).rejects.toThrow(/Too many/) }, 30000)
})
