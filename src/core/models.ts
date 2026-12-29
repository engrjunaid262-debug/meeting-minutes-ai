/** Local AI models: one-time download or file import, checksum verification, and loading. */
import { openDb, req, tx } from './idb'
import { hex } from './crypto'
import { LANGUAGES } from '../engine/languages'
import { senseSupports } from '../engine/sensevoice'

export interface Part { f: string; size: number; sha256: string }
export interface ModelFile { name: string; size: number; parts: Part[] }
export interface Pack { id: string; name: string; version: string; purpose: string; license: string; source: string; size: number; files: ModelFile[] }
/** hosted: set when the web address holds only some of the models. */
export interface Manifest { version: string; packs: Pack[]; hosted?: string[] }
export interface PackState { pack: Pack; status: 'missing' | 'partial' | 'installed'; have: number; importOnly?: boolean; verifiedAt?: number }
export type Tier = 'light' | 'balanced' | 'high'

export const TIERS: Record<Tier, { name: string; whisper: string; llm: string; about: string }> = {
  light: { name: 'Lightweight', whisper: 'whisper-base', llm: 'notes-compact', about: 'Smallest download and lowest memory use. Suited to iPhones and older laptops. Notes use the exact sentences instead of written summaries. English and Chinese stay accurate; other languages are noticeably weaker.' },
  balanced: { name: 'Balanced', whisper: 'whisper-small', llm: 'notes-standard', about: 'Recommended for most Windows laptops with 8 GB of memory or more. Better translation and better notes.' },
  high: { name: 'High Accuracy', whisper: 'whisper-medium', llm: 'notes-standard', about: 'Best result for Arabic, Urdu, Hindi and other languages. Needs 16 GB of memory. Those languages can take longer to process than the meeting lasted.' },
}
const desktop = () => !!(globalThis as any).mmaiDesktop
/** Windows has a stronger set for Urdu: its own speech model with a dictionary, a second opinion from Whisper, and a larger translator. */
export const urduPlus = (langs: string[], tier: Tier) => desktop() && tier !== 'light' && langs.includes('ur')
export const llmFor = (langs: string[], tier: Tier) => (urduPlus(langs, tier) ? 'notes-gemma' : TIERS[tier].llm)
/** Which packs a meeting in these languages needs, and which only improve it. */
export function packsFor(langs: [string, string], tier: Tier) {
  const t = TIERS[tier]
  if (urduPlus(langs, tier)) return { required: ['speakers', ...(langs.some(senseSupports) ? ['sense'] : []), 'whisper-small', 'omni-urdu', 'notes-gemma'], optional: [] as string[] }
  const allSense = langs.every(senseSupports)
  const required = ['speakers', ...(langs.some(senseSupports) ? ['sense'] : []), ...(allSense ? [] : [t.whisper])]
  const foreignSense = langs.some(l => senseSupports(l) && l !== 'en')
  // Chinese, Japanese and Korean are recognised by one model and translated by the language model
  if (foreignSense) required.push(t.llm)
  return { required, optional: foreignSense || tier === 'light' ? [] : [t.llm] }
}
export const packLanguages = (id: string) => (id === 'sense' ? LANGUAGES.filter(l => senseSupports(l.code)).map(l => l.name) : id === 'omni-urdu' ? ['Urdu'] : id.startsWith('whisper') ? LANGUAGES.map(l => l.name) : [])

const DB = 'mmai-models'
const db = () => openDb(DB, 1, d => { d.createObjectStore('parts'); d.createObjectStore('installed', { keyPath: 'id' }) })
const pk = (p: Pack, f: ModelFile, i: number) => `${p.id}@${p.version}/${f.name}/${i}`
let manifest: Promise<Manifest> | null = null
export const BASE = 'models/'
export function getManifest(): Promise<Manifest> { return (manifest ??= fetch(BASE + 'manifest.json').then(r => { if (!r.ok) throw new Error('The model list is missing from this installation.'); return r.json() }).catch(e => { manifest = null; throw e })) }

export async function states(): Promise<PackState[]> {
  const m = await getManifest(), d = await db()
  try {
    const [keys, inst] = await tx(d, ['parts', 'installed'], 'readonly', t => Promise.all([req(t.objectStore('parts').getAllKeys()), req(t.objectStore('installed').getAll())]))
    const have = new Set(keys as string[])
    const list = m.packs.map(pack => {
      const all = pack.files.flatMap(f => f.parts.map((p, i) => ({ k: pk(pack, f, i), size: p.size })))
      const got = all.filter(x => have.has(x.k)), rec = (inst as any[]).find(x => x.id === pack.id && x.version === pack.version)
      return { pack, status: got.length === all.length && rec ? 'installed' : got.length ? 'partial' : 'missing', have: got.reduce((a, b) => a + b.size, 0), verifiedAt: rec?.verifiedAt, importOnly: !!m.hosted && !m.hosted.includes(pack.id) } as PackState
    })
    return list
  } finally { d.close() }
}
/** An accuracy level can be used when each of its models is installed or can be downloaded here. */
export const tierReady = (t: Tier, st: PackState[]) => [TIERS[t].whisper, TIERS[t].llm].every(id => { const x = st.find(p => p.pack.id === id); return !!x && (x.status === 'installed' || !x.importOnly) })
export async function missingPacks(ids: string[]) { const s = await states(); return ids.map(i => s.find(x => x.pack.id === i)!).filter(x => x && x.status !== 'installed').map(x => x.pack) }

const sha = async (b: ArrayBuffer) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', b)))
async function store(p: Pack, get: (f: ModelFile, part: Part, i: number, off: number) => Promise<ArrayBuffer | null>, progress: (done: number) => void, signal?: AbortSignal): Promise<boolean> {
  const d = await db()
  let done = 0, off = 0, whole = true
  try {
    const have = new Set((await tx(d, 'parts', 'readonly', t => req(t.objectStore('parts').getAllKeys()))) as string[])
    for (const f of p.files) for (let i = 0; i < f.parts.length; i++) {
      const part = f.parts[i], key = pk(p, f, i)
      if (!have.has(key)) {
        signal?.throwIfAborted()
        const b = await get(f, part, i, off)
        if (!b) { whole = false; off += part.size; continue }          // comes in another file
        if (b.byteLength !== part.size || (await sha(b)) !== part.sha256) throw new Error(`${p.name}: part ${part.f} is damaged or incomplete. Nothing from it was kept. Try again.`)
        await tx(d, 'parts', 'readwrite', t => req(t.objectStore('parts').put(new Blob([b]), key)))
      }
      done += part.size; off += part.size; progress(done)
    }
    if (whole) await tx(d, 'installed', 'readwrite', t => req(t.objectStore('installed').put({ id: p.id, version: p.version, verifiedAt: Date.now() })))
    return whole
  } catch (e: any) {
    if (e?.name === 'QuotaExceededError') throw new Error('There is not enough free storage for this model.')
    throw e
  } finally { d.close() }
}
export const download = (p: Pack, progress: (done: number) => void, signal?: AbortSignal) => store(p, async (_f, part) => {
  for (let n = 0; ; n++) {
    try {
      const r = await fetch(BASE + part.f, { signal, cache: 'no-store' })
      if (r.status === 404) throw Object.assign(new Error((globalThis as any).mmaiDesktop ? `${p.name} is not inside the installer. Choose its .mmpack files under Import without internet below.` : `${p.name} is not available from the address the app was opened from. Import the model file instead.`), { fatal: true })
      if (r.status === 502) throw new Error('The model could not be downloaded. Check the internet connection, then continue. What has arrived is kept. If a company firewall blocks it, ask IT to allow github.com, githubusercontent.com, docker.io and docker.com, or import the model files.')
      if (!r.ok) throw new Error(`Download failed (${r.status}).`)
      return await r.arrayBuffer()
    } catch (e: any) { if (e.fatal) throw e; if (signal?.aborted || n >= 3) throw navigator.onLine === false ? new Error('There is no internet connection. Connect once to download, or import the model file.') : e; await new Promise(ok => setTimeout(ok, 1000 * 2 ** n)) }
  }
}, progress, signal)

/** Import a .mmpack file, or the individual part files. */
export async function importFiles(files: File[], progress: (name: string, f: number) => void): Promise<string[]> {
  const m = await getManifest(), done: string[] = [], part = new Set<string>(), loose = new Map<string, File>()
  for (const f of files) {
    const head = await f.slice(0, 200).text()
    if (!head.startsWith('MMPACK2 ')) { loose.set(f.name, f); continue }
    const line = head.slice(0, head.indexOf('\n') + 1), [, id, version, from] = line.trim().split(' ')
    const p = m.packs.find(x => x.id === id)
    if (!p) throw new Error(`${f.name} is for a model this version does not use.`)
    if (p.version !== version) throw new Error(`${f.name} is version ${version}; this app needs ${p.version}.`)
    // a large model is split over several files; each says where it begins
    const start = +from, end = start + f.size - line.length
    const all = await store(p, async (_f, part, _i, off) => (off < start || off + part.size > end ? null : f.slice(line.length + off - start, line.length + off - start + part.size).arrayBuffer()), n => progress(p.name, n / p.size))
    if (all) done.push(p.name); else part.add(p.name)
  }
  if (loose.size) for (const p of m.packs) {
    const parts = p.files.flatMap(f => f.parts)
    if (!parts.some(x => loose.has(x.f.split('/').pop()!))) continue
    await store(p, async (_f, part) => { const f = loose.get(part.f.split('/').pop()!); if (!f) throw new Error(`${p.name}: the file ${part.f.split('/').pop()} was not selected.`); return f.arrayBuffer() }, n => progress(p.name, n / p.size))
    done.push(p.name)
  }
  const open = [...part].filter(n => !done.includes(n))
  if (open.length) throw new Error(`${done.length ? `Installed: ${done.join(', ')}. ` : ''}${open.join(', ')} is not complete yet. Choose the remaining files of that model; what was imported is kept.`)
  if (!done.length) throw new Error('No model was recognised in the selected files.')
  return done
}
/** Reads every stored byte again and compares checksums. */
export async function verify(p: Pack, progress: (f: number) => void): Promise<boolean> {
  const d = await db(); let n = 0
  try {
    for (const f of p.files) for (let i = 0; i < f.parts.length; i++) {
      const b = (await tx(d, 'parts', 'readonly', t => req(t.objectStore('parts').get(pk(p, f, i))))) as Blob | undefined
      if (!b || (await sha(await b.arrayBuffer())) !== f.parts[i].sha256) {
        await tx(d, ['parts', 'installed'], 'readwrite', t => { t.objectStore('parts').delete(pk(p, f, i)); t.objectStore('installed').delete(p.id) })
        return false
      }
      n += f.parts[i].size; progress(n / p.size)
    }
    await tx(d, 'installed', 'readwrite', t => req(t.objectStore('installed').put({ id: p.id, version: p.version, verifiedAt: Date.now() })))
    return true
  } finally { d.close() }
}
export async function remove(p: Pack) { const d = await db(); try { await tx(d, ['parts', 'installed'], 'readwrite', t => { t.objectStore('parts').delete(IDBKeyRange.bound(p.id + '@', p.id + '@\uffff')); t.objectStore('installed').delete(p.id) }) } finally { d.close() } }

export async function fileBlob(packId: string, name: string): Promise<Blob> {
  const p = (await getManifest()).packs.find(x => x.id === packId)!, f = p.files.find(x => x.name === name)!
  const d = await db()
  try { return new Blob((await tx(d, 'parts', 'readonly', t => Promise.all(f.parts.map((_, i) => req(t.objectStore('parts').get(pk(p, f, i))))))) as Blob[]) } finally { d.close() }
}
export const isInstalled = async (id: string) => (await states()).some(s => s.pack.id === id && s.status === 'installed')
