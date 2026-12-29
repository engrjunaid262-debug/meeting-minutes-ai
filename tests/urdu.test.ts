import { describe, expect, it } from 'vitest'
import { Recognizer } from '../src/engine/recognizer'
import { Words, beamSearch } from '../src/engine/omni'
import { translateUrdu, urduHints } from '../src/engine/translate'
import { URDU_NUMBERS, URDU_TERMS } from '../src/engine/urdu-terms'

describe('Urdu', () => {
  it('reads the vocabulary', () => { expect(URDU_TERMS.get('سپلائر')).toBe('supplier'); expect(URDU_TERMS.get('خام مال')).toBe('raw material'); expect(URDU_NUMBERS.get('پندرہ')).toBe(15); for (const [k, v] of URDU_TERMS) { expect(k).not.toMatch(/[A-Za-z]/); expect(v).toMatch(/[A-Za-z]/) } })
  it('prefers a real word when the sounds are close', () => {
    const toks = ['', 'ک', 'م', 'ن', ' '], P = (o: Record<number, number>) => toks.map((_, i) => Math.log(o[i] ?? 1e-6))
    const l = Float32Array.from([...P({ 1: 0.98 }), ...P({ 0: 0.98 }), ...P({ 3: 0.55, 2: 0.44 })])
    expect(beamSearch(l, 3, 5, toks, 0, new Words('70 کم'), { width: 8, alpha: 0, beta: 0 }).text).toBe('کن')
    expect(beamSearch(l, 3, 5, toks, 0, new Words('70 کم')).text).toBe('کم')
  })
  it('gives hints, and hears seven before percent', async () => {
    let asked = ''
    const r = await translateUrdu(async (_s, u) => { asked = u; return 'The rejection rate was 7 percent.' }, 'ریجیکشن ریٹ ساتھ فیصد رہا', 'Rejection was 7%')
    expect(asked).toContain('سات = 7'); expect(asked).toContain('ریجیکشن = rejection'); expect(r.problems).toEqual([])
  })
  it('flags a number that was lost or that the two versions disagree on', async () => {
    expect((await translateUrdu(async () => 'We have steel left.', 'ہمارے پاس بیس ٹن سٹیل ہے')).problems[0]).toMatch(/20/)
    expect((await translateUrdu(async () => 'We have 2 tons of steel left.', 'دو ٹن سٹیل باقی ہے', 'We have only 200 tons')).problems[0]).toMatch(/200/)
    expect((await translateUrdu(async () => 'The budget is 1400 degrees.', 'چودہ سو ڈگری')).problems).toEqual([])
  })
  it('hears two before weeks, and asks for a check', async () => {
    let asked = ''
    const r = await translateUrdu(async (_s, u) => { asked = u; return 'We will complete this work in two weeks.' }, 'ہم یہ کام تو ہفتوں میں مکمل کریں گے')
    expect(asked).toContain('دو ہفتوں'); expect(asked).toContain('دو = 2'); expect(r.problems).toEqual(['Check the number 2 against the recording'])
  })
  it('uses the person\'s own words', () => expect(urduHints('یہ قدری والا ہے', 'قدری = Qadri')).toContain('قدری = Qadri'))
})

describe('Unclear language', () => {
  const make = (p: number, foreign: number) => new Recognizer(null, { detect: async () => ({ lang: 'en', p }), run: async (_: any, o: any) => ({ text: 'rough', lang: o.forceLang, reasons: [] }) } as any, { translateLater: true, keepOriginal: false }, { foreign: async () => foreign, run: async () => ({ text: '', original: 'ہم یہ کام', lang: 'ur', reasons: [] }) } as any)
  const x = new Float32Array(16000)
  it('is settled by the letters the Urdu model writes', async () => { const r = await make(0.6, 0).run(x, ['en', 'ur']); expect([r.lang, r.original, r.rough]).toEqual(['ur', 'ہم یہ کام', 'rough']) })
  it('stays English when it is not Urdu, or when it was clear', async () => { expect((await make(0.6, 0.7).run(x, ['en', 'ur'])).lang).toBe('en'); expect((await make(0.99, 0).run(x, ['en', 'ur'])).lang).toBe('en') })
  it('does not use letters between two languages that share them', async () => expect((await make(0.6, 0).run(x, ['ar', 'ur'])).lang).toBe('en'))
})
