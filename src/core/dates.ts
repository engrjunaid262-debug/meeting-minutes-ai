/** Finds dates and deadlines in English text and resolves them against the meeting date.
 *  Anything open to interpretation is returned with needsConfirm = true. */
export interface FoundDate { raw: string; index: number; date: string | null; time: string | null; needsConfirm: boolean; reason: string; alternatives?: string[]; nextMeeting?: boolean }

const MON = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DAY = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const WD = '(monday|tuesday|wednesday|thursday|friday|saturday|sunday)'
const ORD: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, 'twenty-first': 21, 'twenty-second': 22, 'twenty-third': 23, 'twenty-fourth': 24, 'twenty-fifth': 25, 'twenty-sixth': 26, 'twenty-seventh': 27, 'twenty-eighth': 28, 'twenty-ninth': 29, thirtieth: 30, 'thirty-first': 31 }
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, 'forty-five': 45, sixty: 60, ninety: 90 }
const D1 = `(\\d{1,2})(?:st|nd|rd|th)?|(${Object.keys(ORD).sort((a, b) => b.length - a.length).join('|')})`
const N = `(\\d+|${Object.keys(NUM).sort((a, b) => b.length - a.length).join('|')}|(?:a )?couple of|a few|few|several)`

// Calendar arithmetic in UTC, so daylight saving never shifts a date.
const p2 = (n: number) => String(n).padStart(2, '0')
const mk = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d))
export const iso = (d: Date) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`
export const fromIso = (s: string) => { const [y, m, d] = s.split('-').map(Number); return mk(y, m - 1, d) }
export const addDays = (s: string, n: number) => { const d = fromIso(s); d.setUTCDate(d.getUTCDate() + n); return iso(d) }
export const daysBetween = (a: string, b: string) => Math.round((+fromIso(b) - +fromIso(a)) / 864e5)
const valid = (y: number, m: number, d: number) => { const x = mk(y, m, d); return x.getUTCMonth() === m && x.getUTCDate() === d }
function addMonths(s: string, n: number) {
  const d = fromIso(s); const day = d.getUTCDate()
  const last = mk(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0).getUTCDate()
  return iso(mk(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(day, last)))
}
function addWorkingDays(s: string, n: number) { let x = s; while (n > 0) { x = addDays(x, 1); const w = fromIso(x).getUTCDay(); if (w && w !== 6) n-- } return x }
export function formatDate(s: string | null | undefined): string {
  if (!s) return ''
  const d = fromIso(s)
  return `${d.getUTCDate()} ${MON[d.getUTCMonth()][0].toUpperCase()}${MON[d.getUTCMonth()].slice(1)} ${d.getUTCFullYear()}`
}
export const weekday = (s: string) => { const w = DAY[fromIso(s).getUTCDay()]; return w[0].toUpperCase() + w.slice(1) }

const monthIndex = (w: string) => MON.findIndex(m => m.startsWith(w.toLowerCase().replace('.', '').slice(0, 3)))
const num = (w: string) => { w = w.toLowerCase().trim(); return /^\d+$/.test(w) ? +w : NUM[w] ?? (w.includes('couple') ? 2 : NaN) }

export function findTime(s: string): string | null {
  let m = s.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\b\.?|p\.?\s?m\b\.?)/i)
  if (m) { let h = +m[1] % 12; if (/p/i.test(m[3])) h += 12; if (+m[1] <= 12 && +(m[2] ?? 0) < 60) return `${p2(h)}:${m[2] ?? '00'}` }
  if (/\b(at|by|before) noon\b/i.test(s)) return '12:00'
  m = s.match(/\b(?:at|by|before|until)\s+([01]?\d|2[0-3]):([0-5]\d)\b/i)
  return m ? `${p2(+m[1])}:${m[2]}` : null
}

export function findDates(text: string, ref: string): FoundDate[] {
  const out: FoundDate[] = []
  let s = text
  const refD = fromIso(ref), Y = refD.getUTCFullYear(), M = refD.getUTCMonth()
  const add = (m: RegExpMatchArray, date: string | null, needsConfirm = false, reason = '', extra: Partial<FoundDate> = {}) => {
    out.push({ raw: m[0].trim(), index: m.index!, date, time: null, needsConfirm: needsConfirm || !date, reason, ...extra })
  }
  // Run a pattern, blank out what it consumed so later patterns cannot match it again.
  const scan = (re: RegExp, f: (m: RegExpMatchArray) => boolean | void) => {
    for (const m of [...s.matchAll(re)]) if (f(m) !== false) s = s.slice(0, m.index!) + ' '.repeat(m[0].length) + s.slice(m.index! + m[0].length)
  }
  const past = (m: RegExpMatchArray) => /\b(last|previous|past)\s+$/i.test(s.slice(0, m.index!)) || /^\s*(ago|last year)\b/i.test(s.slice(m.index! + m[0].length))
  const noYear = (m: RegExpMatchArray, mi: number, d: number) => {
    if (mi < 0 || !valid(2024, mi, d)) return false
    let y = Y
    while (!valid(y, mi, d)) y++
    let date = iso(mk(y, mi, d))
    if (date < ref) { do y++; while (!valid(y, mi, d)); date = iso(mk(y, mi, d)) }
    const gap = daysBetween(ref, date)
    add(m, date, gap > 270, gap > 270 ? `No year was said. This could also be ${formatDate(iso(mk(y - 1, mi, d)))}.` : '', gap > 270 ? { alternatives: [iso(mk(y - 1, mi, d))] } : {})
  }

  // past references are never deadlines
  scan(/\b(?:last|previous|past)\s+(?:week|month|year|quarter|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\w+ (?:days|weeks|months|years))\b|\byesterday\b|\b\w+ (?:days?|weeks?|months?|years?) ago\b/gi, () => {})

  scan(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/g, m => { if (!valid(+m[1], +m[2] - 1, +m[3])) return false; add(m, iso(mk(+m[1], +m[2] - 1, +m[3]))) })
  scan(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d\d|\d\d)\b/g, m => {
    const a = +m[1], b = +m[2], y = +m[3] < 100 ? 2000 + +m[3] : +m[3]
    const dm = b <= 12 && valid(y, b - 1, a) ? iso(mk(y, b - 1, a)) : null, md = a <= 12 && valid(y, a - 1, b) ? iso(mk(y, a - 1, b)) : null
    if (!dm && !md) return false
    if (dm && md && dm !== md) add(m, dm, true, 'Day and month could be the other way round.', { alternatives: [md] })
    else add(m, dm ?? md)
  })

  // end / start / middle of a period
  scan(new RegExp(`\\b(?:the )?(end|start|beginning|middle|first week|second week|third week|last week|first half|second half) of (?:the )?(this|next|coming)?\\s*(week|month|quarter|year|${MONTH})(?:,? (20\\d\\d))?(?!\\w)`, 'gi'), m => {
    const part = m[1].toLowerCase(), nx = /next|coming/i.test(m[2] ?? ''), unit = m[3].toLowerCase()
    let s0: Date, e0: Date
    if (unit === 'week') { const dow = (refD.getUTCDay() + 6) % 7; s0 = fromIso(addDays(ref, -dow + (nx ? 7 : 0))); e0 = fromIso(addDays(iso(s0), 4)) }
    else if (unit === 'month') { s0 = mk(Y, M + (nx ? 1 : 0), 1); e0 = mk(Y, M + (nx ? 2 : 1), 0) }
    else if (unit === 'quarter') { const q = Math.floor(M / 3) * 3 + (nx ? 3 : 0); s0 = mk(Y, q, 1); e0 = mk(Y, q + 3, 0) }
    else if (unit === 'year') { s0 = mk(Y + (nx ? 1 : 0), 0, 1); e0 = mk(Y + (nx ? 1 : 0), 11, 31) }
    else { const mi = monthIndex(unit); let y = m[4] ? +m[4] : Y; if (!m[4] && mi < M) y++; s0 = mk(y, mi, 1); e0 = mk(y, mi + 1, 0) }
    const at = (n: number) => iso(mk(s0.getUTCFullYear(), s0.getUTCMonth(), n))
    if (part === 'end') return add(m, iso(e0), unit === 'week', unit === 'week' ? 'The end of the week was taken as Friday.' : '')
    const d = part.includes('first week') ? at(7) : part.includes('second week') ? at(14) : part.includes('third week') ? at(21) : part === 'last week' || part === 'second half' ? iso(e0) : part === 'middle' || part === 'first half' ? (unit === 'week' ? addDays(iso(s0), 2) : at(15)) : iso(s0)
    add(m, d, true, `"${m[0].trim()}" covers several days. The date shown is a suggestion.`)
  })
  scan(/\b(?:the )?month[- ]end\b/gi, m => add(m, iso(mk(Y, M + 1, 0))))

  scan(new RegExp(`\\b(?:the )?(?:${D1})(?: day)?(?: of)? (${MONTH})(?:,? (20\\d\\d))?(?![\\w%])`, 'gi'), m => {
    if (/^may$/.test(m[3]) && !/ of may/.test(m[0]) && !m[4]) return false   // "15 may ..." as a verb
    const d = m[1] ? +m[1] : ORD[m[2].toLowerCase()], mi = monthIndex(m[3])
    if (past(m)) return
    if (m[4]) { if (!valid(+m[4], mi, d)) return false; add(m, iso(mk(+m[4], mi, d))) } else return noYear(m, mi, d) as any
  })
  scan(new RegExp(`\\b(${MONTH}) (?:the )?(?:${D1})(?:,? (20\\d\\d))?(?![\\w%]|\\.\\d)`, 'gi'), m => {
    if (/^(may|march)$/.test(m[1])) return false
    const d = m[2] ? +m[2] : ORD[m[3].toLowerCase()], mi = monthIndex(m[1])
    if (past(m)) return
    if (m[4]) { if (!valid(+m[4], mi, d)) return false; add(m, iso(mk(+m[4], mi, d))) } else return noYear(m, mi, d) as any
  })

  scan(/\b(?:the )?day after tomorrow\b/gi, m => add(m, addDays(ref, 2)))
  scan(/\btomorrow\b/gi, m => add(m, addDays(ref, 1)))
  scan(/\b(?:today|tonight|by (?:the )?end of (?:the )?day)\b/gi, m => add(m, ref))

  // durations
  scan(new RegExp(`\\b(?:(within|in|after|over|for) )?(?:the )?(?:next |coming )?${N}[- ]?(working|business|calendar)?[- ]?(hours?|days?|weeks?|months?|years?)(?:['’]s?)?( time| from now| from today| later)?\\b`, 'gi'), m => {
    const n = num(m[2]), u = m[4].toLowerCase(), lead = m[1]?.toLowerCase()
    if (!lead && !m[5] && !/\b(next|coming)\b/i.test(m[0])) return false     // "a two week delay" is not a deadline
    if (lead === 'for' || lead === 'over') return                              // a duration, not a due date
    if (Number.isNaN(n)) return add(m, null, true, 'The exact period was not stated.')
    if (/^hour/.test(u)) { if (n < 24) return; return add(m, addDays(ref, Math.ceil(n / 24))) }
    const vague = /couple/i.test(m[2])
    if (/working|business/i.test(m[3] ?? '')) return add(m, addWorkingDays(ref, n), true, 'Counted Monday to Friday. Public holidays are not included.')
    const d = /^day/.test(u) ? addDays(ref, n) : /^week/.test(u) ? addDays(ref, n * 7) : /^month/.test(u) ? addMonths(ref, n) : addMonths(ref, n * 12)
    add(m, d, vague, vague ? '"A couple" was taken as two.' : '')
  })

  scan(new RegExp(`\\b(?:(this|coming|upcoming|next|following)\\s+)?(?:week )?${WD}(?: (?:of )?(next week|this week))?\\b(?!s)`, 'gi'), m => {
    const w = DAY.indexOf(m[2].toLowerCase()), cur = refD.getUTCDay()
    let up = (w - cur + 7) % 7
    const q = m[1]?.toLowerCase()
    const mon = (x: number) => (x + 6) % 7
    if (/next week/i.test(m[3] ?? '')) return add(m, addDays(ref, 7 - mon(cur) + mon(w)))
    if (up === 0) return add(m, addDays(ref, 7), true, `The meeting was on a ${weekday(ref)}. The date shown is the following one.`, { alternatives: [ref] })
    const a = addDays(ref, up)
    if (q === 'next' && mon(w) > mon(cur)) return add(m, addDays(a, 7), true, `"${m[0].trim()}" could mean ${formatDate(a)} or ${formatDate(addDays(a, 7))}.`, { alternatives: [a] })
    add(m, a)
  })

  scan(/\b(this|next|coming) (week|month|quarter|year)\b/gi, m => {
    const nx = !/this/i.test(m[1]), u = m[2].toLowerCase()
    const d = u === 'week' ? addDays(ref, 5 - ((refD.getUTCDay() + 6) % 7 + 1) + (nx ? 7 : 0)) : u === 'month' ? iso(mk(Y, M + (nx ? 2 : 1), 0)) : u === 'year' ? iso(mk(Y + (nx ? 1 : 0), 11, 31)) : iso(mk(Y, Math.floor(M / 3) * 3 + (nx ? 6 : 3), 0))
    add(m, d < ref ? ref : d, true, `No exact day was said. The date shown is the last working day or end of that ${u}.`)
  })
  scan(/\b(?:before|by|until|at|in) (?:the |our )?next (?:\w+ )?(?:meeting|review)\b/gi, m => add(m, null, true, 'Depends on the date of the next meeting.', { nextMeeting: true }))
  scan(new RegExp(`\\b(?:in|by|before|until|during) (${MONTH})(?: (20\\d\\d))?(?!\\w)`, 'gi'), m => {
    if (/^(may|march)$/.test(m[1])) return false
    const mi = monthIndex(m[1]); let y = m[2] ? +m[2] : Y; if (!m[2] && mi < M) y++
    add(m, /in|during/i.test(m[0].slice(0, 6)) ? iso(mk(y, mi + 1, 0)) : iso(mk(y, mi, 1)), true, 'Only the month was said.')
  })
  scan(new RegExp(`\\b(?:by|on|before|until) the (?:${D1})(?! (?:floor|time|item|point|phase|batch|quarter|shift|line|week|day|year|one|two|and|furnace|part|step|stage))(?=[\\s,.;!?]|$)`, 'gi'), m => {
    const d = m[1] ? +m[1] : ORD[m[2].toLowerCase()]
    if (!d || d > 31 || (m[1] && !/\d(st|nd|rd|th)/i.test(m[0]))) return false
    let y = Y, mo = M
    while (!valid(y, mo, d) || iso(mk(y, mo, d)) < ref) { mo++; if (mo > 11) { mo = 0; y++ } }
    add(m, iso(mk(y, mo, d)), true, 'The month was not said.')
  })
  out.sort((a, b) => a.index - b.index)
  const t = findTime(text)
  if (t && out.length) out[out.length - 1].time = t
  return out
}
