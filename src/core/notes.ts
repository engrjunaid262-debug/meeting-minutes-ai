/** Turns the English transcript into notes, decisions and actions.
 *  Everything here is extracted from what was said. Each item keeps the segment it came from. */
import { NS, uid, type ActionItem, type AgendaItem, type Doc, type DocSection, type Due, type Meeting, type Participant, type Segment } from './types'
import { findDates, formatDate, type FoundDate } from './dates'
import { langName } from '../engine/languages'
import { numbersIn, type Generate } from '../engine/translate'

export type Kind = 'decision' | 'action' | 'request' | 'proposal' | 'disagreement' | 'concern' | 'pending' | 'follow-up' | 'observation' | 'question' | 'statement'
export interface Sentence { text: string; seg: Segment; kind: Kind; agendaId: string; dates: FoundDate[]; accepted?: Segment }

export function splitSentences(t: string): string[] {
  const guard = t.replace(/\b(a|p)\.\s?m\./gi, '$1\u0001m\u0001').replace(/\b(Mr|Mrs|Ms|Dr|Eng|Engr|No|Ltd|Co|Inc|approx|etc|vs|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\./g, '$1\u0001').replace(/(\d)\.(?=\d)/g, '$1\u0001')
  return (guard.match(/[^.!?。！？]+[.!?。！？]*/g) ?? []).map(s => s.replace(/\u0001/g, '.').trim()).filter(s => /\w/.test(s))
}

const NEG = /\b(not|never|no|cannot|can't|won't|don't|didn't|doesn't|haven't|hasn't|isn't|wasn't|weren't|aren't|yet to|without|nobody|neither)\b/i
const HEDGE = /\b(if|once|unless|until|when|whether|should be|needs? to be|to be|must be|waiting|pending|propos\w*|suggest\w*|recommend\w*|maybe|perhaps|might|would|could)\b/i
const DECIDED = /\b(agreed|decided|resolved|approved|finali[sz]ed|concluded|settled)\b/i
const BEFORE = /\b(previous(ly)?|last (meeting|time|month|week|year)|earlier meeting|already)\b/i
const LEAD = /^(?:(?:so|and|then|ok|okay|well|yes|right|alright|also|now|but|finally|therefore|first|second|good|sure|fine|in addition|after that|from our side|for this|regarding this)\b[,.]?\s*)+/i
const STATIVE = /^(?:also |now |not |then |all |only |probably )*(be|have|need|cost|increase|decrease|rise|fall|see|like|depend|happen|take place|become|mean|know|think|remain|discuss|talk|help|affect|result|cause|get|seem|start with|begin with|come|want)\b/i

export const isQuestion = (s: string) => /\?\s*$/.test(s) || /^(what|why|how|when|where|who|which|whose|is|are|do|does|did|can|could|would|will|shall|should|have|has)\s+(the|this|that|there|it|you|we|they|i|your|our|is|are|was|were|do|does|did|much|many|long|about|can|could|should|will|would|any|anyone|please)\b/i.test(s.replace(LEAD, ''))

export function classify(raw: string): Kind {
  const s = raw.trim()
  const c = s.replace(LEAD, '')
  if (/^(could|can|would|will) you (please |kindly )?(?!explain|tell|hear|repeat|give us (?:a|an|some) (?:discount|better))\w+/i.test(c)) return 'request'
  if (isQuestion(s)) return 'question'
  if (/\b(do(es)? not agree|don't agree|disagree|cannot (agree|accept)|can't (agree|accept)|not (agreed|acceptable|accept|approved)|object to|reject(ed)? (the|this|your) (proposal|idea|offer|price)|against (this|the) (idea|proposal))\b/i.test(s)) return 'disagreement'
  if (/\b(not|n't|no)\b[^.]{0,30}\b(decided|finali[sz]ed|concluded|agreed|settled|resolved|confirmed|final decision|conclusion)\b|\b(final )?decision\b[^.]{0,20}\b(pending|later|next)\b|\b(still|remains?|is|are) (pending|open|under discussion|unresolved)\b|\bto be (decided|confirmed|finali[sz]ed)\b|\b(decide|finali[sz]e|discuss) (it |this |that )?(further |again )?(later|next (time|meeting|week))\b|\bpostpone/i.test(s)) return 'pending'
  const d = s.match(DECIDED)
  if (d && !BEFORE.test(s)) {
    const pre = s.slice(0, d.index)
    if (!NEG.test(pre) && !HEDGE.test(pre) && !/\bnot\b/i.test(s.slice(d.index!, d.index! + 14)) &&
      (/\b(we|it|they|everyone|everybody|all|both|management|board|committee|team|parties|sides?|budget|proposal|price|is|was|were|has been|have been|have|has|are)\b/i.test(pre) || /^(agreed|approved|decided)\b/i.test(c))) return 'decision'
  }
  if (/\b(the (final )?decision is|we accept|we (all )?agree (to|on|that|with)|let(?:'s| us) go (ahead )?with|we will go (ahead )?with|we are in agreement)\b/i.test(s) && !NEG.test(s) && !HEDGE.test(s.split(/\bagree|accept|decision|go\b/i)[0])) return 'decision'
  if (/\b(i|we|they|he|she) (would |also |strongly )*(suggest|propose|recommend)|\b(my|our|one) (suggestion|proposal|recommendation)|\bhow about\b|\bwhat if\b|\b(maybe|perhaps) (we|you|it)\b|\bwe (could|should|might|can)\b|\bit (would|might) be better\b|\bwhy not\b|\bpropos(ed|al)\b|\bsuggested\b/i.test(s)) return 'proposal'
  if (/\b(next|follow[- ]?up|upcoming|another|second|technical|progress|project) (\w+ )?(meeting|review|visit|audit|call|session|inspection)\b[^.]*\b(will|is|on|at|scheduled|held|take place)\b|\b(meet|review|discuss|check|follow up)\b[^.]{0,40}\b(again|after \w+ (days|weeks|months))\b|\bwill (take place|be held)\b/i.test(s) && !/^(please|today)/i.test(c)) return 'follow-up'
  if (/^(please|kindly)\b|\bplease (?!note|be)\w+/i.test(c)) return 'action'
  const w = c.match(/\b(will|shall|'ll|(?:is|are|am) going to|must|needs? to|has to|have to|is responsible for|are responsible for|promise to|commit to|undertake to)\s+(.*)/i)
  if (w && !/^(today|now)\b/i.test(c) && !/\b(will|shall) (not|never)\b/i.test(c) && !/\bif\b/i.test(c.slice(0, w.index)) && !/\blet (me|us)\b/i.test(c.slice(0, w.index)) ) {
    if (!STATIVE.test(w[2]) || /^be (completed|finished|done|delivered|submitted|installed|sent|prepared|repaired|replaced|provided|paid|issued|inspected|tested|checked|shipped|updated|arranged)\b/i.test(w[2])) return 'action'
  }
  if (/\b(problem|issue|concern(ed)?|risk|defects?|delay(ed|s)?|shortage|fail(ed|ure|s)?|too (high|low|much|late|expensive)|worr(y|ied)|unstable|instability|unfortunately|difficult|complain(t|ts)?|damage[ds]?|crack(s|ed)?|break ?down|not (working|enough|available|possible|stable)|cannot|very low|very high|main (reason|cause))\b/i.test(s)) return 'concern'
  if (/\d/.test(s) || /\b(we (found|observed|noticed|measured)|result(s)? (show|is|are|was|were)|according to|increased|decreased|improved|reduced)\b/i.test(s)) return 'observation'
  return 'statement'
}

// ---------- agenda ----------
const STOP = new Set('the a an and or of to in on at for with by from is are was were be been we i you they he she it this that these those our your their will shall must have has had do does did not no yes so as if but about into over than then there here what which who how when why all any some more most very can could should would may might please also just now one two previous meeting item discussion introduction review other business objective'.split(' '))
const stem = (w: string) => w.replace(/(ations?|ments?|ings?|ed|ies|es|s|ly|er|al|ion)$/, '')
const words = (s: string) => (s.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? []).filter(w => !STOP.has(w)).map(stem).filter(w => w.length > 2)
const FIELD: [RegExp, string][] = [
  [/quality|reject|defect/i, 'quality rejection defect scrap casting crack yield inspection sand mould shrinkage hardness'],
  [/commercial|price|cost|financ|budget/i, 'price cost discount payment quotation offer budget dollar rupee invoice purchase order margin'],
  [/production|performance|capacity/i, 'production capacity output furnace melting line shift target tons yield machine foundry'],
  [/deliver|schedul|logistic|supply|supplier|procure/i, 'delivery supplier shipment material deliver transport order stock vendor'],
  [/technical|engineer|design|drawing/i, 'technical drawing specification design test trial installation equipment machine tolerance'],
  [/decision|action|next step/i, 'agreed decided action responsible deadline'],
  [/safety|hse/i, 'safety accident protective incident training'],
]
export const GENERAL = 'general'
export function assignAgenda(segs: Segment[], agenda: AgendaItem[]): Map<string, string> {
  const map = new Map<string, string>()
  if (!agenda.length) { segs.forEach(s => map.set(s.id, GENERAL)); return map }
  const own = agenda.map(a => new Set(words(a.title)))
  const rel = agenda.map(a => new Set(FIELD.filter(([re]) => re.test(a.title)).flatMap(([, w]) => w.split(' ').map(stem))))
  const K = agenda.length
  const score = segs.map(s => {
    const w = new Set(words(s.text))
    const cue = /\b(next (item|point|topic|agenda)|move (on )?to|let us (start|begin|discuss|review|talk)|now (we|let)|agenda|regarding|coming to)\b/i.test(s.text) ? 2 : 1
    return agenda.map((a, k) => {
      let v = 0
      w.forEach(x => { if (own[k].has(x)) v += 2.2 * cue; else if (rel[k].has(x)) v += 0.8 })
      if (/any other/i.test(a.title) && /any other (business|matter|point)|anything else/i.test(s.text)) v += 8
      if (/introduc|opening|welcome/i.test(a.title) && /\b(welcome|good (morning|afternoon|evening)|introduc)/i.test(s.text)) v += 4
      if (/previous|last meeting/i.test(a.title) && /\b(previous|last) (meeting|minutes|decision)/i.test(s.text)) v += 5
      return v
    })
  })
  // best path: stay on an item unless there is evidence to move; moving back costs more than moving on
  let best = Array.from({ length: K }, (_, k) => -k * 0.6)
  const back: number[][] = []
  score.forEach(sc => {
    const nb: number[] = [], bk: number[] = []
    for (let k = 0; k < K; k++) {
      let bi = k, bv = best[k]
      for (let j = 0; j < K; j++) if (j !== k) { const v = best[j] - (k > j ? 1.6 + 0.2 * (k - j) : 3); if (v > bv) { bv = v; bi = j } }
      nb.push(bv + sc[k]); bk.push(bi)
    }
    best = nb; back.push(bk)
  })
  let k = best.indexOf(Math.max(...best))
  for (let i = segs.length - 1; i >= 0; i--) { map.set(segs[i].id, agenda[k].id); k = back[i][k] }
  return map
}

// ---------- people ----------
export function speakerLabel(m: Meeting, spk: number): string {
  const p = m.participants.find(x => x.id === m.speakers[spk])
  return p?.name || `Speaker ${spk + 1}`
}
const lev = (a: string, b: string) => { const d = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t } } return d[b.length] }
export function matchParticipant(name: string, ps: Participant[]): Participant | undefined {
  const n = name.toLowerCase().replace(/^(mr|mrs|ms|dr|engr|eng|miss)\.?\s+/, '').trim()
  if (n.length < 2) return
  const hit = ps.filter(p => { const full = p.name.toLowerCase(); return full === n || full.split(/\s+/).includes(n) || (n.length > 4 && full.split(/\s+/).some(w => w.length > 4 && lev(w, n) <= 1)) })
  return hit.length === 1 ? hit[0] : undefined
}
const NOT_NAME = /^(The|This|That|These|It|We|I|You|They|He|She|There|Our|Your|Please|Next|Today|Tomorrow|After|Before|If|When|Everyone|Everybody|All|And|But|So|Then|Also|Production|Quality|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)$/

function findOwner(s: string, seg: Segment, m: Meeting): { owner: string; company: string; department: string; clear: boolean } {
  const none = { owner: NS, company: NS, department: NS, clear: false }
  const person = (p: Participant) => ({ owner: p.name, company: p.company || NS, department: p.department || NS, clear: true })
  const c = s.replace(LEAD, '').replace(/^(?:we|it was|it is) (?:have |has been )?(?:agreed|decided)(?: that)?\s+/i, '')
  const modal = "(?:will|shall|must|needs? to|has to|have to|is going to|are going to|is responsible|are responsible|'ll|promised? to)"
  const who = c.match(new RegExp(`^(.{1,60}?)\\s*\\b${modal}`, 'i')) ?? c.match(/^(I)'ll\b/)
  const voc = c.match(/^((?:Mr\.?|Mrs\.?|Ms\.?|Dr\.?|Engr\.?)?\s?[A-Z][a-z]+(?: [A-Z][a-z]+)?),? (?:please|kindly|can you|could you|will you)\b/) ?? c.match(/\bplease,? ([A-Z][a-z]+(?: [A-Z][a-z]+)?),/) ?? s.match(/[,.] ([A-Z][a-z]+)[.?!]?$/)
  if (voc && !NOT_NAME.test(voc[1].trim())) { const p = matchParticipant(voc[1].trim(), m.participants); if (p) return person(p); if (/please|you/.test(voc[0])) return { ...none, owner: voc[1].trim(), clear: true } }
  const agent = c.match(/\bby (?:the |our )([a-z][a-z ]*?(?:team|department|supplier|contractor|vendor|manager|foundry|customer))\b/i)
  if (who) {
    const w = who[1].trim().replace(/,.*$/, '')
    if (/^i$/i.test(w)) { const p = m.participants.find(x => x.id === m.speakers[seg.spk]); return p ? person(p) : { ...none, owner: speakerLabel(m, seg.spk), clear: true } }
    if (/^(we|us|our side)$/i.test(w)) { const p = m.participants.find(x => x.id === m.speakers[seg.spk]); return { ...none, company: p?.company || NS } }
    const cap = w.match(/^((?:Mr\.?|Mrs\.?|Ms\.?|Dr\.?|Engr\.?)\s)?([A-Z][\w'-]+(?: [A-Z][\w'-]+)*)$/)
    if (cap && !NOT_NAME.test(cap[2].split(' ')[0])) { const p = matchParticipant(cap[2], m.participants); return p ? person(p) : { ...none, owner: w, clear: true } }
    const grp = w.match(/^(?:the|our|your) ([a-z ]*?(?:team|department|supplier|suppliers|contractor|vendor|manager|engineer|foundry|customer|company|office|section|side))$/i)
    if (grp) { const g = grp[1][0].toUpperCase() + grp[1].slice(1); return /department|team|section/i.test(g) ? { ...none, owner: g, department: g, clear: true } : { ...none, owner: g, company: /supplier|vendor|contractor|customer|company/i.test(g) ? g : NS, clear: true } }
  }
  if (agent) { const g = agent[1][0].toUpperCase() + agent[1].slice(1); return { ...none, owner: g, clear: true } }
  return none
}

function actionText(s: string, dates: FoundDate[]): string {
  let c = s.replace(LEAD, '')
  for (const d of dates) c = c.replace(new RegExp(`\\s*,?\\s*(?:\\b(?:by|before|on|until|within|no later than|not later than|latest by|in)\\s+)?${d.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s+at\\s+[\\d:.]+\\s*(?:[ap]\\.?m\\.?)?)?`, 'i'), '')
  const passive = c.match(/^(.*?)\b(?:must|will|shall|needs? to|has to|have to)\s+be\s+(completed|finished|done|delivered|submitted|installed|sent|prepared|repaired|replaced|provided|paid|issued|inspected|tested|checked|shipped|updated|arranged)\b(.*)$/i)
  if (passive) {
    const base: Record<string, string> = { done: 'Do', sent: 'Send', paid: 'Pay', shipped: 'Ship', submitted: 'Submit', delivered: 'Deliver', installed: 'Install', repaired: 'Repair', finished: 'Finish', inspected: 'Inspect', tested: 'Test', checked: 'Check' }
    const v = passive[2].toLowerCase()
    c = `${base[v] ?? v[0].toUpperCase() + v.slice(1).replace(/d$/, '')} ${passive[1].trim().replace(/^The /, 'the ').replace(/^(This|That|It)$/, x => x.toLowerCase())}${passive[3].replace(/\bby the .*$/i, '')}`
  } else {
    c = c.replace(/^(?:could|can|would|will) you (?:please |kindly )?/i, '').replace(/^.{0,60}?\b(?:agreed|decided) (?:to|that)\s+/i, '')
      .replace(/^.{0,60}?\b(?:will|shall|must|needs? to|has to|have to|(?:is|are|am) going to|(?:is|are) responsible for|'ll|promised? to|commit(?:ted)? to)\s+/i, '')
      .replace(/^.{0,40}?\b(?:please|kindly),?\s+/i, '')
  }
  c = c.replace(/\s+([.,;?!])/g, '$1').replace(/[\s,.;?!]+$/, '').replace(/\s{2,}/g, ' ').trim()
  return c ? c[0].toUpperCase() + c.slice(1) : s
}

// ---------- extraction ----------
export interface Extracted { sentences: Sentence[]; actions: ActionItem[]; nextMeeting: { date: string | null; time: string | null; sentence: Sentence; found: FoundDate | null } | null }

export function extract(m: Meeting, segs: Segment[]): Extracted {
  const agendaOf = assignAgenda(segs, m.agenda)
  const sentences: Sentence[] = segs.flatMap(seg => splitSentences(seg.text).map(text => ({ text, seg, kind: classify(text), agendaId: agendaOf.get(seg.id)!, dates: findDates(text, m.info.date) })))
  // A proposal or request counts as accepted only when someone else says so straight away.
  sentences.forEach((s, i) => {
    if (s.kind !== 'proposal' && s.kind !== 'request') return
    for (let j = i + 1; j <= i + 2 && j < sentences.length; j++) {
      const r = sentences[j]
      if (r.seg.spk === s.seg.spk) continue
      if (/^(yes,? )?(agreed|approved|accepted|we agree|i agree|we accept|let(?:'s| us) do (it|that|this))\b/i.test(r.text.replace(LEAD, '')) && !NEG.test(r.text)) s.accepted = r.seg
      else if (s.kind === 'request' && /^(yes|sure|okay|ok|of course|certainly|i will|will do|no problem)\b/i.test(r.text) && !/\b(but|not|no)\b/i.test(r.text.replace(/no problem/i, ''))) s.accepted = r.seg
      break
    }
  })

  let nextMeeting: Extracted['nextMeeting'] = null
  for (const s of sentences) if (/\b(next|follow[- ]?up)\b.*\b(meeting|review)\b|\bmeet again\b/i.test(s.text) && s.kind === 'follow-up' && s.dates.length && !s.dates[0].nextMeeting) nextMeeting = { date: s.dates[0].date, time: s.dates[0].time, sentence: s, found: s.dates[0] }

  const actions: ActionItem[] = []
  for (const s of sentences) {
    const hasDate = s.dates.length > 0
    const decisionTask = s.kind === 'decision' && /\b(agreed|decided|agree) to (?!the\b|a\b|an\b|this\b|that\b|your\b|our\b)\w+/i.test(s.text)
    const wanted = s.kind === 'action' || s.kind === 'request' || s.kind === 'follow-up' || decisionTask || (s.kind === 'proposal' && hasDate) || (s.kind === 'decision' && hasDate)
    if (!wanted) continue
    const found = s.dates.filter(d => !(d.date && d.date < m.info.date))
    const f = found.find(d => /^\b(by|before|within|until)/i.test(s.text.slice(Math.max(0, d.index - 8), d.index).trim().split(' ').pop() ?? '')) ?? found[0]
    const committed = s.kind === 'action' || s.kind === 'follow-up' || s.kind === 'decision' || (s.kind === 'request' && !!s.accepted) || (s.kind === 'proposal' && !!s.accepted)
    let due: Due | null = null
    if (f) {
      let date = f.date, needs = f.needsConfirm, reason = f.reason
      if (f.nextMeeting && nextMeeting?.date) { date = nextMeeting.date; reason = 'Taken from the next meeting date mentioned in this meeting.' }
      if (s.seg.uncertain) { needs = true; reason = [reason, 'The recording was unclear here.'].filter(Boolean).join(' ') }
      if (!committed) { needs = true; reason = [reason, s.kind === 'proposal' ? 'This date was proposed, not agreed.' : 'This was requested; nobody clearly accepted it.'].filter(Boolean).join(' ') }
      due = { date, time: f.time, raw: f.raw, needsConfirm: needs || !date, reason, alternatives: f.alternatives, nature: s.kind === 'follow-up' ? 'follow-up' : committed ? 'confirmed' : s.kind === 'proposal' ? 'proposed' : 'suggested', confirmed: !needs && !!date }
    }
    const who = findOwner(s.text, s.seg, m)
    const text = s.kind === 'follow-up' ? s.text.replace(LEAD, '').replace(/[.\s]+$/, '') : actionText(s.text, f ? [f] : [])
    let confidence = 0.55 + (who.clear ? 0.15 : 0) + (f && !f.needsConfirm ? 0.15 : 0) + (s.kind === 'action' || s.kind === 'decision' ? 0.1 : 0)
    confidence = Math.min(0.97, confidence * (s.seg.uncertain ? 0.6 : 1) * (0.7 + 0.3 * Math.min(1, s.seg.conf)))
    // the same task again, unless it now has another person or another date
    const dup = actions.find(a => a.text.toLowerCase() === text.toLowerCase() && (a.owner === who.owner || a.owner === NS || who.owner === NS) && (!a.due?.date || !due?.date || a.due.date === due.date))
    if (dup) { if (!dup.due && due) dup.due = due; if (dup.owner === NS && who.owner !== NS) Object.assign(dup, who); continue }
    actions.push({
      id: uid(), meetingId: m.id, kind: s.kind === 'follow-up' ? 'follow-up' : 'action', text, owner: who.owner, company: who.company, department: who.department,
      agendaId: s.agendaId, segId: s.seg.id, at: s.seg.start, quote: s.text, due, followUp: null, status: 'New', confidence: Math.round(confidence * 100) / 100,
      comments: [], offsets: ['3d', '1d', '0d'], custom: [], remindAt: '09:00', tz: m.tz,
    })
  }
  return { sentences, actions, nextMeeting }
}

// ---------- documents ----------
export const clock = (sec: number) => { const h = Math.floor(sec / 3600), mi = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60); return `${h ? h + ':' : ''}${String(mi).padStart(2, '0')}:${String(s).padStart(2, '0')}` }
const bullets = (a: string[], empty: string) => (a.length ? a.map(x => `- ${x}`).join('\n') : empty)
const doubt = (s: Sentence) => s.seg.uncertain && !s.seg.reviewed
const flag = (s: Sentence) => (doubt(s) ? ' (unclear, please check)' : '')
const stamp = (s: Sentence) => ` [${clock(s.seg.start)}]${flag(s)}`
const full = (m: Meeting, s: Sentence) => `${speakerLabel(m, s.seg.spk)}: ${s.text}${stamp(s)}`
const decisionLine = (m: Meeting, s: Sentence) => (s.kind === 'decision' ? s.text : `${s.text} (proposed by ${speakerLabel(m, s.seg.spk)}, accepted by ${speakerLabel(m, s.accepted!.spk)} at ${clock(s.accepted!.start)})`)
/** The same thing said again is listed once, at the first time it was said. */
const uniq = (a: Sentence[], anyone = false) => { const seen = new Set<string>(); return a.filter(s => { const k = (anyone ? '' : s.seg.spk + '|') + s.text.toLowerCase().replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ').trim(); return !seen.has(k) && !!seen.add(k) }) }
export const decisionsOf = (x: Extracted) => uniq(x.sentences.filter(s => s.kind === 'decision' || (s.kind === 'proposal' && s.accepted)), true)

function tfidfTop(list0: Sentence[], all: Sentence[], n: number): Sentence[] {
  const list = uniq(list0)
  const df = new Map<string, number>()
  all.forEach(s => new Set(words(s.text)).forEach(w => df.set(w, (df.get(w) ?? 0) + 1)))
  const boost: Partial<Record<Kind, number>> = { decision: 1.6, proposal: 1.4, disagreement: 1.4, concern: 1.4, pending: 1.5, observation: 1.3, 'follow-up': 1.1, action: 1.2, question: 0.4 }
  const sc = list.map(s => { const w = words(s.text); const v = w.reduce((a, x) => a + Math.log(1 + all.length / (df.get(x) ?? 1)), 0) / Math.sqrt(w.length + 3); return { s, v: v * (boost[s.kind] ?? 0.8) * (w.length < 3 ? 0.2 : 1) * (s.seg.uncertain ? 0.6 : 1) } })
  const keep = new Set(sc.filter(x => x.v > 0.5).sort((a, b) => b.v - a.v).slice(0, n).map(x => x.s))
  return list.filter(s => keep.has(s))
}

const TELL = /^(stated|noted|reported|mentioned|discussed|explained|indicated|raised|reviewed|described|expressed|added|emphasi[sz]ed|highlighted|suggested|proposed|recommended|advised|agreed|accepted|confirmed|requested|asked|inquired|questioned|promised|committed|refused|rejected|disagreed|objected|opposed|based|related|compared|scheduled|planned|expected|need|speed|red|bed)$/
const ACTS: [RegExp, RegExp][] = [
  [/\b(suggest|propos|recommend|advis)(s|es|ed|ing)?\b/i, /\b(suggest|propos|recommend|advis|should|could|how about|what about|maybe|perhaps|let's|let us|idea|better)/i],
  [/\b(agree|accept|approve|confirm)(s|d|ed)?\b(?! *not)/i, /\b(agree|accept|approv|confirm|yes|okay|ok|fine|sure|exactly)/i],
  [/\b(request|ask|inquire|question)(s|d|ed)\b/i, /\?|\b(request|ask|please|question)/i],
  [/\b(promise|commit|guarantee)(s|d|ted)?\b/i, /\b(will|'ll|promis|commit|guarant)/i],
  [/\b(refuse|reject|disagree|object|oppose)(s|d|ed)\b/i, /\b(not|no|cannot|refus|reject|disagree|object|oppos)\b|n't/i],
]
/** Checks a written summary line against its source. Returns the reason for rejection, or null. */
export function groundingProblem(line: string, src: string, hasDecision: boolean): string | null {
  const have = numbersIn(src)
  for (const v of numbersIn(line.replace(/^\s*\d+[.)]\s*/, ''))) if (!have.has(v) && !(v === 1 && /\bone\b/i.test(line)) && !(v === 100 && !/100/.test(line))) return `number ${v}`
  const low = src.toLowerCase()
  for (const w of line.slice(1).match(/\b[A-Z][a-zA-Z]{2,}\b/g) ?? []) if (!low.includes(w.toLowerCase()) && !low.includes(stem(w.toLowerCase()))) return `name ${w}`
  if (!hasDecision && /\b(agreed|decided|approved|finali[sz]ed|resolved|confirmed)\b/i.test(line) && !NEG.test(line)) return 'decision not in source'
  const lw = words(line.replace(/[a-z]+/gi, w => (TELL.test(w.toLowerCase()) ? ' ' : w))), sw = new Set(words(src))
  if (lw.length && lw.filter(w => sw.has(w)).length / lw.length < 0.6) return 'wording not supported'
  // "suggested", "requested" and the like need a matching statement from the same person
  const who = line.match(/\bSpeaker \d+\b/)?.[0] ?? src.split('\n').map(l => l.split(':')[0]).find(n => n.length > 2 && line.includes(n))
  const said = who ? src.split('\n').filter(l => l.startsWith(who + ':')).map(l => l.slice(who.length + 1)).join('\n') : src
  for (const [act, cue] of ACTS) if (act.test(line) && !cue.test(said)) return 'statement attributed wrongly'
  // "will submit" must not become "submitted": a finished action needs the same word in the transcript
  for (const w of line.toLowerCase().match(/\b[a-z]{3,}ed\b|\b(?:bought|sent|made|built|sold|paid)\b/g) ?? []) if (!TELL.test(w) && !low.includes(w) && !/\b(will|must|should|shall|to be|needs?|plans?|has to|have to)\b/i.test(line)) return `"${w}" is not in the transcript`
  return null
}

const SUM = 'You write factual minutes of business meetings. Summarise only what is in the transcript. Use 2 to 5 short bullet points in past tense, third person. Keep all figures, percentages, dates and names exactly. Say "proposed" or "suggested" for ideas that were not agreed. Do not add conclusions, decisions, names or dates that are not in the transcript. Reply with bullet points only, each starting with "- ".'

export async function summarise(gen: Generate, m: Meeting, list: Sentence[], onDrop?: (why: string) => void): Promise<string[]> {
  const out: string[] = []
  let chunk: Sentence[] = [], size = 0
  const flush = async () => {
    if (chunk.length < 2) { chunk = []; size = 0; return }
    const src = chunk.map(s => `${speakerLabel(m, s.seg.spk)}: ${s.text}`).join('\n')
    const hasDecision = chunk.some(s => s.kind === 'decision' || s.accepted)
    const r = (await gen(SUM, `Transcript:\n${src}`, 260)).replace(/<think>[\s\S]*?<\/think>/g, '')
    for (const l of r.split('\n')) {
      const t = l.replace(/^\s*(?:(?:[-*•]|\d+[.)])\s*)+/, '').replace(/\*\*/g, '').trim()
      if (t.length < 12) continue
      const why = groundingProblem(t, src, hasDecision)
      if (why) onDrop?.(why)
      else if (!out.includes(t)) out.push(t)
    }
    chunk = []; size = 0
  }
  for (const s of list) { if (size + s.text.length > 3200) await flush(); chunk.push(s); size += s.text.length + 12 }
  await flush()
  return out
}

const meta = (m: Meeting) => {
  const i = m.info
  const t = [i.startTime, i.endTime].filter(Boolean).join(' to ')
  return [
    ['Company', i.company], ['Meeting title', i.title], ['Subject', i.subject], ['Date', formatDate(i.date) + (t ? `, ${t}` : '')], ['Location', i.location], ['Meeting type', i.type],
    ['Chairperson', i.chairperson], ['Organizer', i.organizer],
    ['Participants', m.participants.map(p => p.name + (p.designation || p.company ? ` (${[p.designation, p.company].filter(Boolean).join(', ')})` : '')).join('; ')],
    ['Objective', i.objective || i.subject], ['Meeting languages', `${langName(i.lang1)} and ${langName(i.lang2)}`],
  ].map(([k, v]) => `${k}: ${v || NS}`).join('\n')
}

export async function buildNotes(m: Meeting, x: Extracted, gen: Generate | null, progress?: (f: number) => void): Promise<{ notes: Doc; mom: Doc; dropped: number }> {
  let dropped = 0
  const groups = m.agenda.length ? m.agenda : [{ id: GENERAL, title: 'General discussion' }]
  const S: DocSection[] = []
  const sec = (h: string, body: string, level: 1 | 2 = 1, kind: DocSection['kind'] = 'text') => S.push({ id: uid(), h, body, level, kind })
  const by = (a: Sentence[], ...k: Kind[]) => uniq(a.filter(s => k.includes(s.kind)))
  const decided = decisionsOf(x)
  const summaries = new Map<string, string[]>()
  let n = 0
  for (const g of groups) {
    const list = x.sentences.filter(s => s.agendaId === g.id)
    let sum: string[] = []
    const clear = list.filter(s => !doubt(s))                 // unclear statements never reach the language model
    if (gen && clear.length > 2) { try { sum = await summarise(gen, m, clear, () => dropped++) } catch { sum = [] } }
    if (sum.length && clear.length < list.length) sum.push(`Unclear statements left out of this summary: ${list.length - clear.length}. See the transcript.`)
    if (!sum.length) sum = tfidfTop(list, x.sentences, Math.min(8, Math.max(3, Math.ceil(list.length / 4)))).map(s => full(m, s).replace(/ \[[\d:]+\]/, ''))
    summaries.set(g.id, sum)
    progress?.(++n / groups.length)
  }

  sec('A. Meeting Overview', meta(m), 1, 'meta')
  sec('B. Agenda-Wise Discussion', '')
  groups.forEach((g, i) => {
    const list = x.sentences.filter(s => s.agendaId === g.id)
    if (!list.length) return sec(`${i + 1}. ${g.title}`, 'No discussion was recorded under this agenda item.', 2)
    const part = (t: string, a: Sentence[]) => (a.length ? `${t}\n${bullets(a.map(s => full(m, s)), '')}` : '')
    const body = [
      `Background\n- ${full(m, list[0])}`,
      `Discussion summary\n${bullets(summaries.get(g.id)!, '')}`,
      part('Observations, technical details and figures', by(list, 'observation')),
      part('Issues and concerns raised', by(list, 'concern')),
      part('Suggestions made (not decisions)', uniq(list.filter(s => s.kind === 'proposal' && !s.accepted))),
      part('Disagreements', by(list, 'disagreement')),
      part('Questions asked', by(list, 'question', 'request').filter(s => words(s.text).length > 1)),
      `Conclusions reached\n${bullets(decided.filter(s => s.agendaId === g.id).map(s => decisionLine(m, s) + stamp(s)), '- No conclusion was recorded.')}`,
    ].filter(Boolean).join('\n\n')
    sec(`${i + 1}. ${g.title}`, body, 2)
  })
  sec('C. Key Discussion Points', bullets(tfidfTop(x.sentences, x.sentences, 12).map(s => full(m, s)), 'No key points were found.'))
  sec('D. Important Observations', bullets(by(x.sentences, 'observation', 'concern').map(s => full(m, s)), 'No observations were recorded.'))
  sec('E. Decisions Taken', bullets(decided.map(s => decisionLine(m, s) + stamp(s)), 'No decision was explicitly agreed in the recording.'))
  const pending = uniq(x.sentences.filter(s => s.kind === 'pending' || (s.kind === 'proposal' && !s.accepted)))
  sec('F. Pending Matters', bullets(pending.map(s => (s.kind === 'proposal' ? 'Proposal without a recorded decision. ' : '') + full(m, s)), 'No pending matter was recorded.'))
  sec('G. Action Items', '', 1, 'actions')
  const follow = x.actions.filter(a => a.kind === 'follow-up')
  sec('H. Next Steps', bullets([...follow.map(a => `${a.text}${a.due?.date ? ` (${formatDate(a.due.date)}${a.due.needsConfirm && !a.due.confirmed ? ', date requires confirmation' : ''})` : ''}`), ...x.actions.filter(a => a.kind === 'action').map(a => `${a.text}. Responsible: ${a.owner}.`)], 'No next step was recorded.'))
  const writer = gen ? 'Local language model, checked against the transcript' : 'Extracted from the transcript'
  const notes: Doc = { title: 'Detailed Meeting Notes', sections: S.slice(), generatedAt: Date.now(), writer }

  S.length = 0
  sec('', meta(m).split('\n').filter(l => !/^(Meeting languages|Meeting type|Subject)/.test(l)).join('\n'), 1, 'meta')
  sec('1. Agenda', m.agenda.length ? m.agenda.map((a, i) => `${i + 1}. ${a.title}`).join('\n') : NS)
  const key = groups.flatMap(g => { const a = summaries.get(g.id)!; return a.slice(0, groups.length > 3 ? 2 : 4) }).slice(0, 10)
  sec('2. Key Discussion Points', bullets(key, 'No key points were found.'))
  sec('3. Decisions Taken', bullets(decided.map(s => decisionLine(m, s).replace(/ at [\d:]+\)$/, ')') + flag(s)), 'No decision was explicitly agreed.'))
  sec('4. Action Plan', '', 1, 'actions')
  sec('5. Pending Issues', bullets(pending.slice(0, 8).map(s => s.text + flag(s)), 'None recorded.'))
  const nm = x.nextMeeting
  sec('6. Next Meeting', nm?.date ? `${formatDate(nm.date)}${nm.time ? ` at ${nm.time}` : ''}${nm.found?.needsConfirm ? ' (date requires confirmation)' : ''}` : NS)
  return { notes, mom: { title: 'MINUTES OF MEETING', sections: S.slice(), generatedAt: Date.now(), writer }, dropped }
}
