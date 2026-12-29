import { describe, expect, it } from 'vitest'
import { findDates } from '../src/core/dates'
import { classify, extract, buildNotes, splitSentences, groundingProblem } from '../src/core/notes'
import { missingNumbers } from '../src/engine/translate'
import { NS } from '../src/core/types'

const REF = '2026-12-29' // a Tuesday
const d = (s: string) => { const f = findDates(s, REF)[0]; return f ? [f.date, f.needsConfirm] : null }
describe('dates', () => {
  it.each([
    ['We will complete this activity by 15 January.', '2027-01-15', false],
    ['The next technical review will take place on February 10th.', '2027-02-10', false],
    ['Finish by the fifteenth of January 2027', '2027-01-15', false],
    ['The supplier will deliver the material next Friday.', '2027-01-08', true],
    ['The trial must be completed by Monday.', '2027-01-04', false],
    ['test it next Monday', '2027-01-04', false],
    ['this coming Friday', '2027-01-01', false],
    ['We need to submit the revised quotation within two weeks.', '2027-01-12', false],
    ['Please complete the installation before the end of this month.', '2026-12-31', false],
    ['before the end of the month', '2026-12-31', false],
    ['by the end of January', '2027-01-31', false],
    ['We will review this issue again after 30 days.', '2027-01-28', false],
    ['Within 30 working days we deliver', '2027-02-09', true],
    ['do it tomorrow', '2026-12-30', false],
    ['within seven days', '2027-01-05', false],
    ['In the first week of next month', '2027-01-07', true],
    ['on 05/06/2027', '2027-06-05', true],
    ['on 25/06/2027', '2027-06-25', false],
    ['by the 15th', '2027-01-15', true],
    ['in two months', '2027-02-28', false],
    ['before the next meeting', null, true],
    ['in a few weeks', null, true],
    ['deliver on Wednesday next week', '2027-01-06', false],
    ['by 1 November', '2027-11-01', true],
  ])('%s', (s, date, conf) => expect(d(s)).toEqual([date, conf]))
  it.each(['The rate was 8.5 percent last month.', 'We may buy 15 machines', 'It caused a two week delay', 'three days ago', 'The first item is quality', 'It ran for two weeks', 'We march on', 'Production is 50 tons per day'])('no deadline: %s', s => expect(findDates(s, REF)).toEqual([]))
  it('reads times', () => { const f = findDates('held on 10 February at 10 a.m. sharp', REF)[0]; expect([f.date, f.time]).toEqual(['2027-02-10', '10:00']) })
  it('finds several dates', () => expect(findDates('Submit by 5 January and install by 20 January', REF).map(x => x.date)).toEqual(['2027-01-05', '2027-01-20']))
})
describe('classification', () => {
  it.each([
    ['We agreed to change the sand supplier.', 'decision'], ['Agreed. ', 'decision'], ['It has been decided that the price is fixed.', 'decision'], ['We accept the five percent discount.', 'decision'],
    ['I do not agree with buying a new furnace now.', 'disagreement'], ['The budget is not approved.', 'disagreement'],
    ['I propose that we buy a new furnace, but the cost is 120,000 dollars.', 'proposal'], ['We should replace the pump.', 'proposal'], ['If the budget is approved, we could buy it.', 'proposal'],
    ['I suggest changing the supplier of sand, but it has not yet been decided finally.', 'pending'], ['No final decision has been made.', 'pending'],
    ['Ahmed will submit the revised quotation by 15 January.', 'action'], ['Please complete the installation before the end of this month.', 'action'], ['The production trial must be completed by Monday.', 'action'],
    ['The next meeting will be held on 10 February at 10 a.m.', 'follow-up'], ['We will review this issue again after 30 days.', 'follow-up'],
    ['The casting rejection rate was 8.5 percent in November.', 'observation'], ['The furnace temperature was very low.', 'concern'], ['What is the main reason for the defects', 'question'],
    ['Today we will discuss the delivery schedule.', 'statement'], ['The price will be higher.', 'statement'], ['Once approved we will start.', 'action'],
    ['As agreed in the previous meeting the sample was sent.', 'statement'],
  ])('%s', (s, k) => expect(classify(s)).toBe(k))
  it('splits sentences around figures and times', () => expect(splitSentences('Rate is 8.5 percent. Meet at 10 a.m. on Monday. Ok?')).toHaveLength(3))
})
const seg = (i: number, spk: number, text: string) => ({ id: 's' + i, start: i * 10, end: i * 10 + 8, spk, text, lang: 'en', conf: 0.95, uncertain: false, reasons: [] })
const M: any = { id: 'm', tz: 'Asia/Karachi', info: { date: REF, title: 'T', company: 'Qadri Group', lang1: 'en', lang2: 'zh-Hans' }, speakers: { 0: 'p1' }, participants: [{ id: 'p1', name: 'Junaid Shahzad', company: 'Qadri Group', designation: '', department: 'Production', kind: 'Internal' }, { id: 'p2', name: 'Ahmed Khan', company: 'QG', designation: '', department: 'Sales', kind: 'Internal' }],
  agenda: [{ id: 'a1', title: 'Review of previous meeting decisions' }, { id: 'a2', title: 'Production and quality concerns' }, { id: 'a3', title: 'Commercial discussion' }] }
const T = ['Good morning. Let us start with the review of the previous meeting decisions.', 'The casting rejection rate was 8.5 percent in November, and the target is 5 percent.', 'I propose that we buy a new furnace, but the cost is 120,000 dollars.', 'I do not agree with buying a new furnace now. The budget is not approved.', 'We agreed to change the sand supplier. Ahmed will submit the revised quotation by 15 January.', 'I will complete the production trial within two weeks.', 'The supplier will deliver the material next Friday.', 'We could visit the supplier on 20 January.', 'The next meeting will be held on 10 February at 10 a.m.'].map((t, i) => seg(i, [0, 1, 2, 0, 1, 0, 1, 2, 0][i], t))
describe('extraction', () => {
  const x = extract(M, T)
  it('keeps decisions and proposals apart', () => { const dec = x.sentences.filter(s => s.kind === 'decision').map(s => s.text); expect(dec).toEqual(['We agreed to change the sand supplier.']) })
  it('links owners and dates', () => {
    const q = x.actions.find(a => /quotation/.test(a.text))!
    expect([q.text, q.owner, q.due?.date, q.due?.confirmed]).toEqual(['Submit the revised quotation', 'Ahmed Khan', '2027-01-15', true])
    const t = x.actions.find(a => /trial/.test(a.text))!
    expect([t.text, t.owner, t.department, t.due?.date]).toEqual(['Complete the production trial', 'Junaid Shahzad', 'Production', '2027-01-12'])
    const s = x.actions.find(a => /material/.test(a.text))!
    expect([s.text, s.owner, s.due?.needsConfirm, s.due?.confirmed]).toEqual(['Deliver the material', 'Supplier', true, false])
    const c = x.actions.find(a => /sand supplier/.test(a.text))!
    expect([c.owner, c.due]).toEqual([NS, null])
  })
  it('never confirms a proposed date', () => { const v = x.actions.find(a => /[Vv]isit/.test(a.text))!; expect([v.due?.nature, v.due?.confirmed]).toEqual(['proposed', false]) })
  it('finds the next meeting', () => expect([x.nextMeeting?.date, x.nextMeeting?.time]).toEqual(['2027-02-10', '10:00']))
  it('builds both documents without a model', async () => {
    const { notes, mom } = await buildNotes(M, x, null)
    expect(notes.sections.map(s => s.h[0])).toContain('H'); expect(mom.sections.find(s => /Decisions/.test(s.h))!.body).not.toMatch(/furnace/)
    expect(mom.sections.find(s => /Next/.test(s.h))!.body).toBe('10 February 2027 at 10:00')
  })
  it('puts talk under the right agenda item', () => { const a = (i: number) => x.sentences.find(s => s.seg.id === 's' + i)!.agendaId; expect([a(0), a(1)]).toEqual(['a1', 'a2']) })
})
describe('guards', () => {
  it('spots a lost number', () => { expect(missingNumbers('供应商在1月15日之前交付50吨原材料。', 'Supply of raw materials delivered before January 15th.')).toEqual([50]); expect(missingNumbers('成本是12万', 'The cost is 120,000')).toEqual([]); expect(missingNumbers('خصم ٥ في المئة', 'a five percent discount')).toEqual([]) })
  it('rejects unsupported summary lines', () => {
    const src = 'Speaker 1: The rejection rate was 8.5 percent.\nSpeaker 2: I propose a new furnace.'
    expect(groundingProblem('The rejection rate was 9.5 percent.', src, false)).toMatch(/number/)
    expect(groundingProblem('It was agreed to buy a new furnace.', src, false)).toMatch(/decision/)
    expect(groundingProblem('Speaker 2 proposed a new furnace to Rashid.', src, false)).toMatch(/name/)
    expect(groundingProblem('Speaker 2 proposed a new furnace.', src, false)).toBeNull()
  })
})
