import { langName } from './languages'

/** Text generation, provided by the local language model. */
export type Generate = (system: string, user: string, maxTokens: number) => Promise<string>

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const WORDS: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90, hundred: 100, first: 1, second: 2, third: 3, half: 0.5 }

/** All numeric values in an English sentence, including number words and month names. */
export function numbersIn(s: string): Set<number> {
  const t = s.toLowerCase().replace(/(\d)[,\s](?=\d{3}\b)/g, '$1')
  const out = new Set<number>()
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(thousand|million|billion|k\b|m\b)?/g)) {
    const v = +m[1], u = m[2]
    out.add(v)
    if (u) out.add(v * (u[0] === 't' || u === 'k' ? 1e3 : u[0] === 'm' ? 1e6 : 1e9))
  }
  for (const w of t.match(/[a-z]+/g) ?? []) {
    if (w in WORDS) out.add(WORDS[w])
    const i = MONTHS.findIndex(m => m === w || (w.length === 3 && m.startsWith(w)))
    if (i >= 0) out.add(i + 1)
  }
  if (/\b(noon|p\.?m)\b/.test(t)) for (const v of [...out]) if (v < 12) out.add(v + 12)
  return out
}

const toLatinDigits = (s: string) => s.replace(/[٠-٩۰-۹०-९০-৯０-９]/g, c => String((c.codePointAt(0)! & 0xf) - (/[०-९০-৯]/.test(c) ? 6 : 0)))

/** Values in the source sentence that must survive translation. Each entry lists acceptable readings. */
export function sourceNumbers(src: string): number[][] {
  const t = toLatinDigits(src).replace(/(\d)[,،٬](?=\d{3}(?!\d))/g, '$1')
  return [...t.matchAll(/(\d+(?:\.\d+)?)\s*(万|萬|亿|億|千|百|만|억)?/g)].map(m => {
    const v = +m[1], k = ({ 万: 1e4, 萬: 1e4, 만: 1e4, 亿: 1e8, 億: 1e8, 억: 1e8, 千: 1e3, 百: 100 } as any)[m[2]]
    return k ? [v * k, (v * k) / 1e3, (v * k) / 1e6] : [v, v > 12 && v < 24 ? v - 12 : v]
  })
}
export const missingNumbers = (src: string, en: string) => { const have = numbersIn(en); return sourceNumbers(src).filter(a => !a.some(v => have.has(v))).map(a => a[0]) }

const SYSTEM = 'You translate business meeting speech into English. The text comes from speech recognition and may contain wrongly recognised words that sound similar; use the context of an industrial business meeting to choose the intended meaning. Keep every number, percentage, date, name, unit and product code. Do not add anything and do not leave anything out. Reply with the English translation only.'

/** Trade words with their usual English. They let the model recover words that recognition confused with a similar sound. */
const TRADE = '供应商 supplier, 报价 quotation, 交货 delivery, 付款 payment, 合同 contract, 原材料 raw materials, 设备 equipment, 安装 installation, 质量 quality'
const FOUNDRY = '铸件 casting, 砂型 sand mould, 废品率 scrap rate, 熔炼 melting, 炉 furnace, 模具 pattern, 机加工 machining, 缺陷 defect'
export function termsFor(lang: string, topic: string, glossary = ''): string {
  const own = glossary.split(/[,;\n]/).map(x => x.trim().replace(/\s*[=:]\s*/, ' ')).filter(Boolean).slice(0, 20)
  if (lang.startsWith('zh') || lang === 'yue') { if (/\b(cast|foundr|mou?ld|furnace|steel|iron|metal|machin|forg)/i.test(topic + ' ' + glossary)) own.push(FOUNDRY); own.push(TRADE) }
  return own.join(', ')
}

export async function translate(gen: Generate, text: string, lang: string, terms = '', hint = ''): Promise<{ text: string; problems: string[] }> {
  const sys = terms ? `${SYSTEM} Vocabulary: ${terms}.` : SYSTEM          // in the user text a small model would translate the list itself
  const ask = async (extra: string) => clean(await gen(sys, `${hint}${extra}${langName(lang).replace(/ \(.*/, '')}: ${text}`, Math.min(400, 40 + text.length * 2)))
  let out = await ask('')
  let miss = missingNumbers(text, out)
  if (miss.length || bad(out)) {
    const second = await ask(`The translation must contain these numbers: ${sourceNumbers(text).map(a => a[0]).join(', ') || 'none'}.\n`)
    const m2 = missingNumbers(text, second)
    if (!bad(second) && (bad(out) || m2.length < miss.length)) { out = second; miss = m2 }
  }
  const problems: string[] = []
  if (miss.length) problems.push(`Check the number ${miss.join(', ')} against the recording`)
  if (bad(out)) problems.push('Translation needs checking')
  return { text: out, problems }
}
const clean = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*(English|Translation)\s*:\s*/i, '').split('\n').map(x => x.trim()).filter(Boolean).join(' ').replace(/^"(.*)"$/, '$1')
/** Not English, or the model talked about the task instead of doing it. */
const bad = (s: string) => !s || (s.match(/[^\x00-\u024F\u2000-\u20CF]/g)?.length ?? 0) > 2 || /\b(translation|as an ai|speech recognition|vocabulary|terms:)/i.test(s)
