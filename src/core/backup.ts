/** Encrypted backup of one account. The file holds the same ciphertext as the database, so it needs the account's
 *  password or recovery key to open, on any device. Other accounts are never included. */
import { b64, unb64 } from './crypto'
import { installUser, mergeInto, openUserDb, type AudRec, type KeyRec, type Rec, type Session, type UserRec } from './vault'

const MAGIC = 'MMAIBACKUP1\n'
const enc = (_: string, v: unknown) => (v instanceof Uint8Array ? { $b: b64(v) } : v)
const dec = (_: string, v: any) => (v && typeof v === 'object' && typeof v.$b === 'string' ? unb64(v.$b) : v)
export const pack = (v: unknown) => JSON.stringify(v, enc)
export const unpack = (s: string) => JSON.parse(s, dec)
const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b }

export async function exportBackup(s: Session, withAudio: boolean, progress?: (f: number) => void): Promise<Blob> {
  const d = await s.sealed()
  const head = new TextEncoder().encode(pack({ made: Date.now(), user: d.user, recs: d.recs, keys: d.keys, gone: d.gone }))
  const parts: BlobPart[] = [MAGIC, u32(head.length), head]
  let i = 0
  if (withAudio) for (const k of d.audKeys) {
    const a = await d.audio(k)
    const h = new TextEncoder().encode(pack({ k: a.k, n: a.n, iv: a.iv, len: a.ct.length }))
    parts.push(new Blob([u32(h.length), h, a.ct]))        // Blob parts let the browser spill to disk
    progress?.(++i / d.audKeys.length)
  }
  return new Blob(parts, { type: 'application/octet-stream' })
}
export async function readBackup(f: Blob) {
  if ((await f.slice(0, MAGIC.length).text()) !== MAGIC) throw new Error('This is not a Meeting Minutes AI backup file.')
  let o = MAGIC.length
  const len = async () => { const v = new DataView(await f.slice(o, o + 4).arrayBuffer()).getUint32(0); o += 4; return v }
  const take = async (n: number) => { if (o + n > f.size) throw new Error('The backup file is incomplete.'); const b = await f.slice(o, o + n).arrayBuffer(); o += n; return new Uint8Array(b) }
  const head = unpack(new TextDecoder().decode(await take(await len()))) as { made: number; user: UserRec; recs: Rec[]; keys: KeyRec[]; gone: any[] }
  return { ...head, async *audio(): AsyncGenerator<AudRec> { while (o < f.size) { const h = unpack(new TextDecoder().decode(await take(await len()))); yield { k: h.k, n: h.n, iv: h.iv, ct: await take(h.len) } } } }
}
/** Restores into this device. If the account is already here, only its own signed-in owner can merge the file. */
export async function importBackup(f: Blob, current: Session | null, progress?: (f: number) => void): Promise<{ username: string; result: 'new' | 'merged' }> {
  const b = await readBackup(f)
  const { listUsers } = await import('./vault')
  const here = (await listUsers()).find(u => u.id === b.user.id)
  if (here && current?.id !== b.user.id) throw new Error(`The account "${here.username}" is already on this device. Sign in to it first, then import the backup.`)
  const result = await installUser(b.user)
  const db = await openUserDb(b.user.id)
  try {
    await mergeInto(db, { recs: b.recs, keys: b.keys, gone: b.gone })
    let batch: AudRec[] = [], size = 0, seen = 0
    for await (const a of b.audio()) { batch.push(a); size += a.ct.length; seen += a.ct.length; if (size > 8e6) { await mergeInto(db, { recs: [], keys: [], gone: [], aud: batch }); batch = []; size = 0; progress?.(Math.min(1, seen / f.size)) } }
    if (batch.length) await mergeInto(db, { recs: [], keys: [], gone: [], aud: batch })
  } finally { db.close() }
  const user = (await listUsers()).find(u => u.id === b.user.id)!
  if (current?.id === user.id) await current.merge({ recs: [], keys: [], gone: [] })
  return { username: user.username, result: result === 'new' ? 'new' : 'merged' }
}
