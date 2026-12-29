import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import * as V from '../src/core/vault'
import { exportBackup, importBackup } from '../src/core/backup'
import { effectiveStatus, fires, inBucket, notificationText, toIcs, zoned } from '../src/core/reminders'
import { packsFor } from '../src/core/models'

const A = (p: any = {}): any => ({ id: 'a', meetingId: 'm', kind: 'action', text: 'Submit quotation', owner: 'Ahmed', status: 'New', offsets: ['3d', '1d', '0d', '1h'], custom: [], remindAt: '09:00', tz: 'Asia/Karachi', quote: 'q', due: { date: '2027-01-15', time: null, confirmed: true, raw: '', needsConfirm: false, reason: '', nature: 'confirmed' }, ...p })
const M: any = { id: 'm', info: { title: 'Supplier meeting' } }
describe('reminders', () => {
  it('uses the stored time zone', () => { expect(new Date(zoned('2027-01-15', '09:00', 'Asia/Karachi')).toISOString()).toBe('2027-01-15T04:00:00.000Z'); expect(new Date(zoned('2027-07-01', '09:00', 'Europe/London')).toISOString()).toBe('2027-07-01T08:00:00.000Z') })
  it('schedules only confirmed, open deadlines; one hour only with a time', () => {
    expect(fires(A(), M).map(f => new Date(f.at).toISOString().slice(0, 13))).toEqual(['2027-01-12T04', '2027-01-14T04', '2027-01-15T04'])
    expect(fires(A({ due: { ...A().due, time: '15:00' } }), M)).toHaveLength(4); expect(fires(A({ status: 'Completed' }), M)).toEqual([]); expect(fires(A({ due: { ...A().due, confirmed: false } }), M)).toEqual([])
  })
  it('overdue is derived, never completed by itself', () => { const late = Date.parse('2027-01-16T00:00:00Z'); expect(effectiveStatus(A(), late)).toBe('Overdue'); expect(inBucket(A(), 'overdue', late)).toBe(true); expect(effectiveStatus(A(), Date.parse('2027-01-15T18:00:00Z'))).toBe('New'); expect(effectiveStatus(A({ status: 'Completed' }), late)).toBe('Completed') })
  it('hides details by default', () => { const f = fires(A(), M)[0]; expect(JSON.stringify(notificationText(f, false))).not.toMatch(/Supplier|Ahmed|quotation/); expect(notificationText(f, true).body).toMatch(/15 January 2027/) })
  it('writes a calendar file with alarms', () => { const s = toIcs([{ a: A(), m: M }]); expect(s.match(/BEGIN:VALARM/g)).toHaveLength(3); expect(s).toContain('DTSTART;VALUE=DATE:20270115') })
})
describe('models', () => { it('asks only for what the languages need', () => { expect(packsFor(['en', 'zh-Hans'], 'balanced').required).toEqual(['speakers', 'sense', 'notes-standard']); expect(packsFor(['ur', 'en'], 'high').required).toEqual(['speakers', 'sense', 'whisper-medium']); expect(packsFor(['ar', 'fr'], 'light').required).toEqual(['speakers', 'whisper-base']) }) })
describe('device transfer (test 20)', () => {
  it('restores one account on a clean device and nothing else', async () => {
    const mk = (title: string): any => ({ status: 'draft', tz: 'UTC', info: V.blankInfo({ title, date: '2026-12-29' }), participants: [], agenda: [], speakers: {}, audio: { samples: 0, chunks: 0, gaps: [] }, processed: { sec: 0, done: false } })
    const a = (await V.register('one1', 'One', 'Pass-word-1')).session, b = (await V.register('two2', 'Two', 'Pass-word-2')).session
    const m = await a.createMeeting(mk('Mine')); await b.createMeeting(mk('Other')); await a.addAudio(m.id, 0, Int16Array.from([5, 6, 7]))
    const file = await exportBackup(a, true); const raw = await file.text(); expect(raw).not.toContain('Mine'); expect(raw).not.toContain('two2')
    await expect(importBackup(file, b)).rejects.toThrow(/Sign in/)
    globalThis.indexedDB = new (await import('fake-indexeddb')).IDBFactory()
    expect(await importBackup(file, null)).toEqual({ username: 'one1', result: 'new' })
    await expect(V.login('one1', 'Pass-word-2')).rejects.toBeInstanceOf(V.BadLogin)
    const s = await V.login('one1', 'Pass-word-1'); expect((await s.myMeetings()).map(x => x.info.title)).toEqual(['Mine']); expect(Array.from((await s.audio(m.id, 0))!)).toEqual([5, 6, 7]); expect(await V.listUsers()).toHaveLength(1)
    await expect(importBackup(file.slice(0, file.size - 5), s)).rejects.toThrow(/incomplete/)
  }, 30000)
})
import { termsFor } from '../src/engine/translate'
import { groundingProblem as gp } from '../src/core/notes'
describe('faithful wording', () => {
  const src = 'Speaker 1: The scrap rate was 8% because the sand mould is not stable.\nSpeaker 2: I suggest changing the sand supplier.'
  it('rejects a suggestion the person never made', () => { expect(gp('Speaker 1 suggested a stable sand mould for the scrap rate.', src, false)).toBe('statement attributed wrongly') })
  it('keeps a real suggestion', () => { expect(gp('Speaker 2 suggested changing the sand supplier.', src, false)).toBeNull() })
  it('adds foundry terms only for foundry meetings', () => { expect(termsFor('zh-Hans', 'Casting review')).toContain('铸件'); expect(termsFor('zh-Hans', 'Hiring plan')).not.toContain('铸件'); expect(termsFor('ur', 'Casting')).toBe('') })
})
describe('faithful wording, second round', () => {
  const src = 'Speaker 1: Ahmed will submit the revised quotation by 15 January.\nSpeaker 1: We agreed to change the supplier.\nSpeaker 3: We must complete the installation.'
  it('does not turn plans into finished work', () => { expect(gp('Speaker 1 submitted the revised quotation by 15 January.', src, true)).toMatch(/submitted/) })
  it('needs an agreement by that person', () => { expect(gp('Speaker 3 agrees to complete the installation.', src, true)).toBe('statement attributed wrongly') })
  it('keeps faithful lines', () => { expect(gp('Ahmed will submit the revised quotation by 15 January.', src, true)).toBeNull(); expect(gp('Speaker 1 agreed to change the supplier.', src, true)).toBeNull(); expect(gp('Speaker 3 stated that the installation must be completed.', src, true)).toBeNull() })
})
import { switchesIn } from '../src/engine/sensevoice'
describe('language change inside one sentence', () => {
  const h = (s: string) => s.split(' ').map((w, i) => ({ w: w.replace('_', '▁'), at: i * 0.2 }))
  it('finds the change', () => { const r = switchesIn(h('_we _need _to _review _costs 上 个 月 废 品 率')); expect(r.map(x => x.en)).toEqual([true, false]); expect(r[1].at).toBeCloseTo(0.9) })
  it('ignores a borrowed term', () => { expect(switchesIn(h('我 们 用 _ERP _system 管 理 生 产'))).toEqual([]) })
})
