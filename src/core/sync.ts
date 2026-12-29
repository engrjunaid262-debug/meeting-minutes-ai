/** Optional synchronisation between a person's own devices, off until they switch it on.
 *  Only ciphertext leaves the device. Recordings are left out unless a meeting's owner includes them. */
import * as C from './crypto'
import { pack, unpack } from './backup'
import { installUser, mergeInto, openUserDb, Session, type KeyRec, type Rec, type UserRec } from './vault'

export interface SyncState { on: boolean; user: string; token: string; seq: number; last?: number; pushed: Record<string, number>; meetings: 'all' | string[]; audio: boolean }
export interface Device { id: string; name: string; at: number; seen: number; me: boolean }
const KEY = 'mmai-sync-'
const ls = () => localStorage
export const getState = (id: string): SyncState | null => { try { return JSON.parse(ls().getItem(KEY + id) ?? 'null') } catch { return null } }
const setState = (id: string, s: SyncState | null) => (s ? ls().setItem(KEY + id, JSON.stringify(s)) : ls().removeItem(KEY + id))
const deviceName = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Windows/.test(navigator.userAgent) ? 'Windows computer' : 'Computer')
async function call(path: string, body?: unknown, st?: { user: string; token: string }) {
  let r: Response
  try { r = await fetch('api/' + path, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : pack(body), headers: st ? { Authorization: `Bearer ${st.token}`, 'X-User': encodeURIComponent(st.user) } : {}, cache: 'no-store' }) } catch { throw new Error('Synchronisation needs an internet connection. Your data on this device is up to date and safe.') }
  const t = await r.text(); let j: any = {}; try { j = unpack(t) } catch { /* not our server */ }
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'The synchronisation server did not answer correctly.'), { status: r.status })
  return j
}
export const available = async () => { try { return (await call('status')).sync === true } catch { return false } }

export async function enable(s: Session, password: string, meetings: SyncState['meetings'], audio: boolean) {
  await s.verifyPassword(password)
  const { user } = await s.sealed(), { auth } = await C.derive(password, user.kdf)
  const r = await call('enable', { user: user.username, kdf: user.kdf, auth: C.b64(auth), record: user, device: deviceName() })
  setState(s.id, { on: true, user: user.username, token: r.token, seq: 0, pushed: {}, meetings, audio })
}
/** First use on another device: fetches the sealed account, which its password then opens. */
export async function join(username: string, password: string): Promise<Session> {
  const user = username.trim().toLowerCase(), { kdf } = await call('salt', { user }), { auth, kek } = await C.derive(password, kdf)
  const r = await call('login', { user, auth: C.b64(auth), device: deviceName() }) as { token: string; record: UserRec }
  const key = await C.aesKey(await C.open(kek, r.record.wrapped, `dek|${r.record.id}`))
  await installUser(r.record)
  setState(r.record.id, { on: true, user, token: r.token, seq: 0, pushed: {}, meetings: 'all', audio: false })
  const db = await openUserDb(r.record.id); db.close()
  return Session.start(r.record, key)
}
export async function syncNow(s: Session): Promise<{ up: number; down: number }> {
  const st = getState(s.id); if (!st?.on) throw new Error('Synchronisation is off.')
  let down = 0
  for (let more = true; more;) {
    const r = await call(`pull?since=${st.seq}`, undefined, st) as { items: { key: string; u: number; v: any }[]; seq: number; more: boolean }
    const by = (p: string) => r.items.filter(i => i.key.startsWith(p)).map(i => i.v)
    const db = await openUserDb(s.id)
    try { await mergeInto(db, { recs: by('r|') as Rec[], keys: by('k|') as KeyRec[], gone: by('g|'), aud: by('a|') }) } finally { db.close() }
    r.items.forEach(i => (st.pushed[i.key] = i.u)); down += r.items.length; st.seq = r.seq; more = r.more; setState(s.id, st)
  }
  if (down) await s.merge({ recs: [], keys: [], gone: [] })
  const d = await s.sealed(), sel = (m: string) => st.meetings === 'all' || st.meetings.includes(m)
  const items = [...d.keys.filter(k => sel(k.m)).map(v => ({ key: `k|${v.m}`, u: v.u, v: v as any })), ...d.recs.filter(r => r.k[0] !== '~' && sel(r.k[0])).map(v => ({ key: `r|${v.k.join('|')}`, u: v.u, v: v as any })), ...d.gone.map(v => ({ key: `g|${v.k.join('|')}`, u: v.u, v: v as any }))].filter(i => st.pushed[i.key] !== i.u)
  let batch: typeof items = [], size = 0, up = 0
  const flush = async () => { if (!batch.length) return; await call('push', { items: batch }, st); batch.forEach(i => (st.pushed[i.key] = i.u)); up += batch.length; batch = []; size = 0; setState(s.id, st) }
  for (const i of items) { const n = pack(i).length; if (size + n > 6e6) await flush(); batch.push(i); size += n }
  await flush()
  if (st.audio) for (const k of d.audKeys) if (sel(k[0])) {
    // the meeting key's timestamp stands in for the audio's version, because re-keying rewrites it
    const key = `a|${k.join('|')}`, u = d.keys.find(x => x.m === k[0])?.u ?? 0
    if (st.pushed[key] === u) continue
    await call('push', { items: [{ key, u, v: await d.audio(k) }] }, st); st.pushed[key] = u; up++; setState(s.id, st)
  }
  st.last = Date.now(); setState(s.id, st)
  return { up, down }
}
export const devices = async (id: string) => (await call('devices', undefined, getState(id)!)).devices as Device[]
export const revokeDevice = (id: string, dev: string) => call('revoke', { id: dev }, getState(id)!)
export async function passwordChanged(s: Session, password: string) { const st = getState(s.id); if (!st?.on) return; const { user } = await s.sealed(), { auth } = await C.derive(password, user.kdf); await call('password', { auth: C.b64(auth), kdf: user.kdf, record: user }, st) }
export async function disable(s: Session, erase: boolean) { const st = getState(s.id); if (st) { if (erase) await call('disable', {}, st); else { const me = (await devices(s.id)).find(d => d.me); if (me) await revokeDevice(s.id, me.id) } } setState(s.id, null) }
