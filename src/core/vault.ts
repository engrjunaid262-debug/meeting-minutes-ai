/**
 * Accounts and private workspaces.
 *
 * Every account has its own database and its own random key. The key exists on disk only in wrapped form
 * (by the password and by the recovery key). Every meeting has a further key of its own, wrapped by the account key,
 * which is what makes sharing one meeting possible without exposing any other.
 * All reads and writes go through Session, which checks the account's right to the meeting first.
 */
import * as C from './crypto'
import { dropDb, openDb, req, tx } from './idb'
import { uid, type ActionItem, type Doc, type Meeting, type MeetingInfo, type Role, type Segment } from './types'

export class AccessDenied extends Error { constructor(m = 'You do not have access to this item.') { super(m); this.name = 'AccessDenied' } }
export class BadLogin extends Error { constructor(m = 'The user name or password is not correct.') { super(m); this.name = 'BadLogin' } }

export interface UserRec {
  id: string; username: string; name: string; admin: boolean; createdAt: number
  kdf: C.KdfParams; wrapped: C.Sealed; rkdf: C.KdfParams; rwrapped: C.Sealed; pub: JsonWebKey; priv: C.Sealed
  fails?: number; until?: number; v: number
}
export interface Grant { id: string; meetingId: string; ownerId: string; toId: string; role: 'viewer' | 'editor'; at: number; key: { epk: JsonWebKey } & C.Sealed }
export interface Rec extends C.Sealed { k: [string, string, string]; u: number }
interface KeyRec extends C.Sealed { m: string; u: number }
interface AudRec extends C.Sealed { k: [string, number]; n: number }
export interface Prefs {
  autoLockMin: number; notifyDetail: boolean; notifyOn: boolean; remindAt: string; offsets: string[]; tier: 'light' | 'balanced' | 'high'
  live: boolean; keepOriginal: boolean; useNotesModel: boolean; company: string; threads: number
}
/** Phones start with the small models. */
function lightDevice() { const g = globalThis as any; return /iPhone|iPad|Android/.test(g.navigator?.userAgent ?? '') || (g.navigator?.maxTouchPoints > 1 && /Mac/.test(g.navigator?.platform ?? '')) }
export const DEFAULT_PREFS: Prefs = { autoLockMin: 15, notifyDetail: false, notifyOn: true, remindAt: '09:00', offsets: ['3d', '1d', '0d'], tier: lightDevice() ? 'light' : 'balanced', live: true, keepOriginal: false, useNotesModel: true, company: '', threads: 0 }

const REG = 'mmai-accounts'
const regDb = () => openDb(REG, 1, db => {
  db.createObjectStore('users', { keyPath: 'id' }).createIndex('username', 'username', { unique: true })
  const g = db.createObjectStore('grants', { keyPath: 'id' }); g.createIndex('to', 'toId'); g.createIndex('meeting', 'meetingId')
  db.createObjectStore('sessions', { keyPath: 'id' })
})
const userDb = (id: string) => openDb(`mmai-u-${id}`, 1, db => {
  db.createObjectStore('rec', { keyPath: 'k' })
  db.createObjectStore('keys', { keyPath: 'm' })
  db.createObjectStore('aud', { keyPath: 'k' })
  db.createObjectStore('gone', { keyPath: 'k' })
})
const range = (m: string) => IDBKeyRange.bound([m], [m, []])
const aad = (o: string, k: [string, string, string]) => `${o}|${k.join('|')}`
const normUser = (s: string) => s.trim().toLowerCase()

export function passwordProblem(p: string): string | null {
  if (p.length < 8) return 'Use at least 8 characters.'
  if (!/[a-z]/i.test(p) || !/[^a-z]/i.test(p)) return 'Use letters and at least one number or symbol.'
  if (/^(password|12345678|qwerty)/i.test(p)) return 'This password is too common.'
  return null
}

export async function listUsers(): Promise<{ id: string; username: string; name: string; admin: boolean; createdAt: number }[]> {
  const db = await regDb()
  try { return (await tx(db, 'users', 'readonly', t => req(t.objectStore('users').getAll() as IDBRequest<UserRec[]>))).map(({ id, username, name, admin, createdAt }) => ({ id, username, name, admin, createdAt })) } finally { db.close() }
}
async function regGet(id: string) { const db = await regDb(); try { return await tx(db, 'users', 'readonly', t => req(t.objectStore('users').get(id) as IDBRequest<UserRec | undefined>)) } finally { db.close() } }
async function regPut(u: UserRec) { const db = await regDb(); try { await tx(db, 'users', 'readwrite', t => req(t.objectStore('users').put(u))) } finally { db.close() } }
async function byName(username: string) { const db = await regDb(); try { return await tx(db, 'users', 'readonly', t => req(t.objectStore('users').index('username').get(normUser(username)) as IDBRequest<UserRec | undefined>)) } finally { db.close() } }

export async function register(username: string, name: string, password: string): Promise<{ session: Session; recoveryKey: string }> {
  const un = normUser(username)
  if (!/^[^\s]{3,64}$/.test(un)) throw new Error('Use a user name or email of at least 3 characters, without spaces.')
  const bad = passwordProblem(password)
  if (bad) throw new Error(bad)
  if (await byName(un)) throw new Error('This user name is already taken on this device.')
  const dek = C.rand(32), recoveryKey = C.newRecoveryKey(), id = uid()
  const kdf = C.newKdf(), rkdf = C.newKdf()
  const [pw, rk] = [await C.derive(password, kdf), await C.derive(C.normRecovery(recoveryKey), rkdf)]
  const kp = await C.newKeyPair()
  const key = await C.aesKey(dek)
  const user: UserRec = {
    id, username: un, name: name.trim() || username.trim(), admin: (await listUsers()).length === 0, createdAt: Date.now(), v: 1,
    kdf, wrapped: await C.seal(pw.kek, dek, `dek|${id}`), rkdf, rwrapped: await C.seal(rk.kek, dek, `dek|${id}`), pub: kp.pub, priv: await C.seal(key, kp.priv, `priv|${id}`),
  }
  dek.fill(0)
  await regPut(user)
  return { session: await Session.start(user, key), recoveryKey }
}

async function guardTries(u: UserRec) { if (u.until && u.until > Date.now()) throw new BadLogin(`Too many attempts. Try again in ${Math.ceil((u.until - Date.now()) / 1000)} seconds.`) }
async function noteFail(u: UserRec) { u.fails = (u.fails ?? 0) + 1; if (u.fails >= 5) u.until = Date.now() + Math.min(900, 15 * 2 ** (u.fails - 5)) * 1000; await regPut(u) }

async function unlock(u: UserRec, secret: string, kdf: C.KdfParams, wrapped: C.Sealed): Promise<C.Bytes> {
  await guardTries(u)
  let raw: C.Bytes
  try { raw = await C.open((await C.derive(secret, kdf)).kek, wrapped, `dek|${u.id}`) } catch { await noteFail(u); throw new BadLogin() }
  if (u.fails) { u.fails = 0; delete u.until; await regPut(u) }
  return raw
}
export async function login(username: string, password: string, remember = false): Promise<Session> {
  const u = await byName(username)
  if (!u) { await C.derive(password, C.newKdf()); throw new BadLogin() }   // same delay whether or not the user exists
  const raw = await unlock(u, password, u.kdf, u.wrapped)
  const key = await C.aesKey(raw); raw.fill(0)
  const s = await Session.start(u, key)
  if (remember) { const db = await regDb(); try { await tx(db, 'sessions', 'readwrite', t => { t.objectStore('sessions').clear(); return req(t.objectStore('sessions').put({ id: u.id, key, until: Date.now() + 7 * 864e5 })) }) } finally { db.close() } }
  return s
}
/** "Keep me signed in": the browser holds a key that cannot be exported, for 7 days or until sign-out. */
export async function resume(): Promise<Session | null> {
  const db = await regDb()
  try {
    const [r] = await tx(db, 'sessions', 'readonly', t => req(t.objectStore('sessions').getAll()))
    if (!r) return null
    const u = r.until > Date.now() ? await regGet(r.id) : undefined
    if (!u) { await tx(db, 'sessions', 'readwrite', t => req(t.objectStore('sessions').clear())); return null }
    return await Session.start(u, r.key)
  } catch { return null } finally { db.close() }
}
export async function forgetSession() { const db = await regDb(); try { await tx(db, 'sessions', 'readwrite', t => req(t.objectStore('sessions').clear())) } finally { db.close() } }

async function rewrap(u: UserRec, dek: C.Bytes, newPassword: string) {
  const bad = passwordProblem(newPassword)
  if (bad) throw new Error(bad)
  u.kdf = C.newKdf(); u.wrapped = await C.seal((await C.derive(newPassword, u.kdf)).kek, dek, `dek|${u.id}`); u.v++
}
/** Forgotten password: the recovery key opens the account and a new password and recovery key are set. */
export async function recover(username: string, recoveryKey: string, newPassword: string): Promise<{ session: Session; recoveryKey: string }> {
  const u = await byName(username)
  if (!u) throw new BadLogin('The user name or recovery key is not correct.')
  let dek: C.Bytes
  try { dek = await unlock(u, C.normRecovery(recoveryKey), u.rkdf, u.rwrapped) } catch (e: any) { throw new BadLogin(/attempts/.test(e.message) ? e.message : 'The user name or recovery key is not correct.') }
  await rewrap(u, dek, newPassword)
  const rk = C.newRecoveryKey()
  u.rkdf = C.newKdf(); u.rwrapped = await C.seal((await C.derive(C.normRecovery(rk), u.rkdf)).kek, dek, `dek|${u.id}`)
  await regPut(u)
  return { session: await Session.start(u, await C.aesKey(dek)), recoveryKey: rk }
}

export type Kind = 'meeting' | 'transcript' | 'voices' | 'notes' | 'mom' | 'action' | 'exports'
export interface Transcript { segs: Segment[] }
interface Access { grantId?: string; ownerId: string; role: Role; key: CryptoKey; db: IDBDatabase }
const WRITE_VIEWER: Kind[] = []

export class Session {
  private keys = new Map<string, Promise<Access>>()
  private dbs = new Map<string, IDBDatabase>()
  private closed = false
  private listeners = new Set<() => void>()
  private constructor(private u: UserRec, private dek: CryptoKey, private db: IDBDatabase) { this.dbs.set(u.id, db) }

  static async start(u: UserRec, dek: CryptoKey) {
    // proves the key really belongs to this account before anything is opened
    try { await C.open(dek, u.priv, `priv|${u.id}`) } catch { throw new AccessDenied() }
    return new Session(u, dek, await userDb(u.id))
  }
  get id() { return this.u.id }
  get user() { const { id, username, name, admin, createdAt } = this.u; return { id, username, name, admin, createdAt } }
  onChange(f: () => void) { this.listeners.add(f); return () => { this.listeners.delete(f) } }
  private changed() { this.listeners.forEach(f => f()) }

  /** Drops every key and closes the databases. Nothing can be read afterwards without logging in again. */
  close() { this.closed = true; this.keys.clear(); this.dbs.forEach(d => d.close()); this.dbs.clear(); (this as any).dek = null; this.listeners.clear() }
  private alive() { if (this.closed) throw new AccessDenied('This workspace is locked.') }

  // ---------- account ----------
  async rename(name: string) { this.alive(); this.u = { ...(await regGet(this.id))!, name: name.trim() || this.u.username }; await regPut(this.u); this.changed() }
  async changePassword(current: string, next: string) {
    this.alive()
    const u = (await regGet(this.id))!
    const dek = await unlock(u, current, u.kdf, u.wrapped)
    await rewrap(u, dek, next); dek.fill(0)
    await regPut(u); await forgetSession(); this.u = u
  }
  async newRecovery(password: string): Promise<string> {
    this.alive()
    const u = (await regGet(this.id))!
    const dek = await unlock(u, password, u.kdf, u.wrapped)
    const rk = C.newRecoveryKey()
    u.rkdf = C.newKdf(); u.rwrapped = await C.seal((await C.derive(C.normRecovery(rk), u.rkdf)).kek, dek, `dek|${u.id}`); u.v++
    dek.fill(0); await regPut(u); this.u = u
    return rk
  }
  async verifyPassword(p: string) { this.alive(); const u = (await regGet(this.id))!; (await unlock(u, p, u.kdf, u.wrapped)).fill(0) }
  /** An account can delete itself. An administrator can remove another account, but never read it. */
  async deleteAccount(target: string) {
    this.alive()
    if (target !== this.id && !this.u.admin) throw new AccessDenied('Only an administrator can remove another account.')
    const reg = await regDb()
    try {
      await tx(reg, ['users', 'grants', 'sessions'], 'readwrite', async t => {
        t.objectStore('users').delete(target); t.objectStore('sessions').delete(target)
        const g = t.objectStore('grants')
        for (const x of await req(g.getAll() as IDBRequest<Grant[]>)) if (x.ownerId === target || x.toId === target) g.delete(x.id)
      })
    } finally { reg.close() }
    this.dbs.get(target)?.close(); this.dbs.delete(target)
    if (target === this.id) this.close()
    await dropDb(`mmai-u-${target}`)
  }

  // ---------- access control ----------
  private async access(meetingId: string): Promise<Access> {
    this.alive()
    let a = this.keys.get(meetingId)
    if (!a) { a = this.resolve(meetingId); this.keys.set(meetingId, a); a.catch(() => this.keys.delete(meetingId)) }
    const r = await a
    if (r.role !== 'owner') {
      // a revoked or changed grant takes effect at once, not at the next login
      const g = await this.grantFor(meetingId)
      if (!g) { this.keys.delete(meetingId); throw new AccessDenied() }
      // re-issued or altered grants are opened afresh, which authenticates the role stored in them
      if (g.id !== r.grantId || g.role !== r.role) { this.keys.delete(meetingId); const p = this.resolve(meetingId); this.keys.set(meetingId, p); p.catch(() => this.keys.delete(meetingId)); return p }
    }
    this.alive()
    return r
  }
  private async grantFor(meetingId: string) { return (await this.grantsTo()).find(g => g.meetingId === meetingId) }
  private async resolve(meetingId: string): Promise<Access> {
    const own = await tx(this.db, 'keys', 'readonly', t => req(t.objectStore('keys').get(meetingId) as IDBRequest<KeyRec | undefined>))
    if (own) return { ownerId: this.id, role: 'owner', key: await C.aesKey(await C.open(this.dek, own, `mk|${this.id}|${meetingId}`)), db: this.db }
    const g = await this.grantFor(meetingId)
    if (!g) throw new AccessDenied()
    const priv = await C.open(this.dek, this.u.priv, `priv|${this.id}`)
    const raw = await C.unwrapWith(priv, g.key, this.grantInfo(g)); priv.fill(0)
    let db = this.dbs.get(g.ownerId)
    if (!db) { db = await userDb(g.ownerId); this.dbs.set(g.ownerId, db) }
    return { grantId: g.id, ownerId: g.ownerId, role: g.role, key: await C.aesKey(raw), db }
  }
  // the role is part of what is authenticated, so a stored viewer grant cannot be edited into an editor grant
  private grantInfo(g: Pick<Grant, 'id' | 'meetingId' | 'ownerId' | 'toId' | 'role'>) { return `grant|${g.id}|${g.meetingId}|${g.ownerId}|${g.toId}|${g.role}` }
  async role(meetingId: string) { return (await this.access(meetingId)).role }

  async get<T>(meetingId: string, kind: Kind, sub = ''): Promise<T | null> {
    const a = await this.access(meetingId)
    const k: Rec['k'] = [meetingId, kind, sub]
    const r = await tx(a.db, 'rec', 'readonly', t => req(t.objectStore('rec').get(k) as IDBRequest<Rec | undefined>))
    return r ? C.openJson<T>(a.key, r, aad(a.ownerId, k)) : null
  }
  private async all<T>(meetingId: string, kind: Kind): Promise<T[]> {
    const a = await this.access(meetingId)
    const rs = await tx(a.db, 'rec', 'readonly', t => req(t.objectStore('rec').getAll(IDBKeyRange.bound([meetingId, kind], [meetingId, kind, []])) as IDBRequest<Rec[]>))
    return Promise.all(rs.map(r => C.openJson<T>(a.key, r, aad(a.ownerId, r.k))))
  }
  async put(meetingId: string, kind: Kind, value: unknown, sub = '', quiet = false) {
    const a = await this.access(meetingId)
    if (a.role === 'viewer' && !WRITE_VIEWER.includes(kind)) throw new AccessDenied('This meeting was shared with you for viewing only.')
    await this.write(a, meetingId, kind, value, sub)
    if (!quiet) this.changed()
  }
  private async write(a: Access, meetingId: string, kind: Kind, value: unknown, sub: string) {
    const k: Rec['k'] = [meetingId, kind, sub]
    const s = await C.sealJson(a.key, value, aad(a.ownerId, k))
    await tx(a.db, 'rec', 'readwrite', t => req(t.objectStore('rec').put({ k, u: Date.now(), ...s } satisfies Rec)))
  }

  // ---------- meetings ----------
  async createMeeting(m: Omit<Meeting, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<Meeting> {
    this.alive()
    const id = uid(), raw = C.rand(32)
    const full: Meeting = { ...m, id, ownerId: this.id, createdAt: Date.now(), updatedAt: Date.now() }
    const s = await C.seal(this.dek, raw, `mk|${this.id}|${id}`); raw.fill(0)
    await tx(this.db, 'keys', 'readwrite', t => req(t.objectStore('keys').put({ m: id, u: Date.now(), ...s } satisfies KeyRec)))
    await this.put(id, 'meeting', full)
    return full
  }
  async meeting(id: string): Promise<Meeting> { const m = await this.get<Meeting>(id, 'meeting'); if (!m) throw new AccessDenied(); return m }
  /** Read, change, write. Serialised so that the recorder and the editor cannot overwrite each other. */
  private lane: Promise<unknown> = Promise.resolve()
  updateMeeting(id: string, f: (m: Meeting) => void, quiet = false): Promise<Meeting> {
    const p = this.lane.then(async () => { const m = await this.meeting(id); const owner = m.ownerId; f(m); m.id = id; m.ownerId = owner; m.updatedAt = Date.now(); await this.put(id, 'meeting', m, '', quiet); return m })
    this.lane = p.catch(() => {})
    return p
  }
  async myMeetings(): Promise<Meeting[]> {
    this.alive()
    const ids = await tx(this.db, 'keys', 'readonly', t => req(t.objectStore('keys').getAllKeys() as IDBRequest<string[]>))
    const ms = await Promise.all(ids.map(i => this.meeting(i).catch(() => null)))
    return (ms.filter(Boolean) as Meeting[]).sort((a, b) => b.createdAt - a.createdAt)
  }
  async deleteMeeting(id: string) {
    const a = await this.access(id)
    if (a.role !== 'owner') throw new AccessDenied('Only the owner can delete a meeting.')
    for (const g of await this.grantsOf(id)) await this.dropGrant(g.id)
    await tx(this.db, ['rec', 'keys', 'aud', 'gone'], 'readwrite', t => { t.objectStore('rec').delete(range(id)); t.objectStore('aud').delete(range(id)); t.objectStore('keys').delete(id); t.objectStore('gone').put({ k: [id, '', ''], u: Date.now() }) })
    this.keys.delete(id); this.changed()
  }
  transcript(id: string) { return this.get<Transcript>(id, 'transcript').then(t => t?.segs ?? []) }
  saveTranscript(id: string, segs: Segment[], quiet = false) { return this.put(id, 'transcript', { segs }, '', quiet) }
  doc(id: string, kind: 'notes' | 'mom') { return this.get<Doc>(id, kind) }

  // ---------- audio ----------
  async addAudio(id: string, n: number, pcm: Int16Array) {
    const a = await this.access(id)
    if (a.role !== 'owner') throw new AccessDenied('Only the owner can record into a meeting.')
    const s = await C.seal(a.key, new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), `${a.ownerId}|${id}|audio|${n}`)
    await tx(a.db, 'aud', 'readwrite', t => req(t.objectStore('aud').put({ k: [id, n], n: pcm.length, ...s } satisfies AudRec)))
  }
  async audio(id: string, n: number): Promise<Int16Array | null> {
    const a = await this.access(id)
    const r = await tx(a.db, 'aud', 'readonly', t => req(t.objectStore('aud').get([id, n]) as IDBRequest<AudRec | undefined>))
    return r ? new Int16Array((await C.open(a.key, r, `${a.ownerId}|${id}|audio|${n}`)).buffer) : null
  }
  /** Samples per stored chunk, in order. Read from storage, so it is right even after a crash. */
  async audioIndex(id: string): Promise<number[]> {
    const a = await this.access(id)
    const out: number[] = []
    await tx(a.db, 'aud', 'readonly', t => new Promise<void>((ok, no) => { const c = t.objectStore('aud').openCursor(range(id)); c.onerror = () => no(c.error); c.onsuccess = () => { const r = c.result; if (!r) return ok(); out[(r.value as AudRec).k[1]] = (r.value as AudRec).n; r.continue() } }))
    return Array.from(out, x => x ?? 0)
  }

  // ---------- actions ----------
  /** An assigned viewer may update progress on their own task and nothing else. */
  async saveAction(x: ActionItem) {
    const a = await this.access(x.meetingId)
    if (a.role === 'viewer') {
      const old = await this.get<ActionItem>(x.meetingId, 'action', x.id)
      if (!old || old.assignedTo !== this.id) throw new AccessDenied('This action is not assigned to you.')
      x = { ...old, status: x.status, completedAt: x.completedAt, comments: x.comments, snoozedUntil: x.snoozedUntil, fired: x.fired }
    } else if (a.role === 'editor') { const old = await this.get<ActionItem>(x.meetingId, 'action', x.id); x = { ...x, assignedTo: old?.assignedTo } }
    else if (x.assignedTo && !(await this.grantsOf(x.meetingId)).some(g => g.toId === x.assignedTo)) throw new AccessDenied('Share the meeting with this user before assigning an action.')
    await this.write(a, x.meetingId, 'action', x, x.id); this.changed()
  }
  async deleteAction(meetingId: string, id: string) {
    const a = await this.access(meetingId)
    if (a.role === 'viewer') throw new AccessDenied('This meeting was shared with you for viewing only.')
    await tx(a.db, ['rec', 'gone'], 'readwrite', t => { t.objectStore('rec').delete([meetingId, 'action', id]); t.objectStore('gone').put({ k: [meetingId, 'action', id], u: Date.now() }) }); this.changed()
  }
  actions(meetingId: string) { return this.all<ActionItem>(meetingId, 'action').then(a => a.sort((x, y) => x.at - y.at)) }
  /** This account's reminders: own meetings, plus only those shared actions that were assigned to this account. */
  async myActions(): Promise<{ a: ActionItem; m: Meeting }[]> {
    const own = await this.myMeetings(), shared = await this.sharedWithMe()
    const get = async (m: Meeting) => (await this.actions(m.id)).map(a => ({ a, m }))
    return [...(await Promise.all(own.map(get))).flat(), ...(await Promise.all(shared.map(s => get(s.meeting)))).flat().filter(x => x.a.assignedTo === this.id)]
  }

  // ---------- sharing ----------
  private async grantsTo() { const db = await regDb(); try { return await tx(db, 'grants', 'readonly', t => req(t.objectStore('grants').index('to').getAll(this.id) as IDBRequest<Grant[]>)) } finally { db.close() } }
  async grantsOf(meetingId: string): Promise<Grant[]> {
    if ((await this.access(meetingId)).role !== 'owner') return []
    const db = await regDb(); try { return await tx(db, 'grants', 'readonly', t => req(t.objectStore('grants').index('meeting').getAll(meetingId) as IDBRequest<Grant[]>)) } finally { db.close() }
  }
  private async dropGrant(id: string) { const db = await regDb(); try { await tx(db, 'grants', 'readwrite', t => req(t.objectStore('grants').delete(id))) } finally { db.close() } }
  private async rawKey(meetingId: string) {
    const own = await tx(this.db, 'keys', 'readonly', t => req(t.objectStore('keys').get(meetingId) as IDBRequest<KeyRec | undefined>))
    if (!own) throw new AccessDenied('Only the owner can change sharing.')
    return C.open(this.dek, own, `mk|${this.id}|${meetingId}`)
  }
  private async issue(meetingId: string, raw: C.Bytes, toId: string, role: Grant['role']) {
    const to = await regGet(toId)
    if (!to || toId === this.id) throw new Error('Choose another user on this device.')
    const base = { id: uid(), meetingId, ownerId: this.id, toId, role, at: Date.now() }
    const g: Grant = { ...base, key: await C.wrapFor(to.pub, raw, this.grantInfo(base)) }
    const db = await regDb(); try { await tx(db, 'grants', 'readwrite', t => req(t.objectStore('grants').put(g))) } finally { db.close() }
  }
  async share(meetingId: string, toId: string, role: Grant['role']) {
    this.alive()
    const raw = await this.rawKey(meetingId)
    for (const g of await this.grantsOf(meetingId)) if (g.toId === toId) await this.dropGrant(g.id)
    await this.issue(meetingId, raw, toId, role); raw.fill(0); this.changed()
  }
  /** Removes access and re-encrypts the meeting under a new key, so a kept copy of the old key opens nothing. */
  async revoke(meetingId: string, toId: string) {
    this.alive()
    const oldRaw = await this.rawKey(meetingId), oldKey = await C.aesKey(oldRaw)
    const grants = await this.grantsOf(meetingId)
    for (const g of grants) if (g.toId === toId) await this.dropGrant(g.id)
    for (const a of await this.actions(meetingId)) if (a.assignedTo === toId) { delete a.assignedTo; await this.saveAction(a) }
    const raw = C.rand(32), key = await C.aesKey(raw)
    const recs = await tx(this.db, 'rec', 'readonly', t => req(t.objectStore('rec').getAll(range(meetingId)) as IDBRequest<Rec[]>))
    const audKeys = await tx(this.db, 'aud', 'readonly', t => req(t.objectStore('aud').getAllKeys(range(meetingId))))
    // Audio chunks are staged first, then everything switches in one transaction. An interruption leaves the old state intact.
    const newRecs = await Promise.all(recs.map(async r => ({ ...r, u: Date.now(), ...(await C.seal(key, await C.open(oldKey, r, aad(this.id, r.k)), aad(this.id, r.k))) })))
    const newAud: AudRec[] = []
    for (const k of audKeys as [string, number][]) {
      const r = await tx(this.db, 'aud', 'readonly', t => req(t.objectStore('aud').get(k) as IDBRequest<AudRec>))
      const ad = `${this.id}|${meetingId}|audio|${k[1]}`
      newAud.push({ ...r, ...(await C.seal(key, await C.open(oldKey, r, ad), ad)) })
    }
    const mk = await C.seal(this.dek, raw, `mk|${this.id}|${meetingId}`)
    await tx(this.db, ['rec', 'aud', 'keys'], 'readwrite', t => { newRecs.forEach(r => t.objectStore('rec').put(r)); newAud.forEach(r => t.objectStore('aud').put(r)); t.objectStore('keys').put({ m: meetingId, u: Date.now(), ...mk }) })
    this.keys.delete(meetingId)
    for (const g of grants) if (g.toId !== toId) { await this.dropGrant(g.id); await this.issue(meetingId, raw, g.toId, g.role) }
    raw.fill(0); oldRaw.fill(0); this.changed()
  }
  async sharedWithMe(): Promise<{ meeting: Meeting; role: Role; owner: string }[]> {
    this.alive()
    const users = await listUsers()
    const r = await Promise.all((await this.grantsTo()).map(async g => { try { return { meeting: await this.meeting(g.meetingId), role: await this.role(g.meetingId), owner: users.find(u => u.id === g.ownerId)?.name ?? '' } } catch { return null } }))
    return r.filter(Boolean) as any
  }

  // ---------- preferences ----------
  async prefs(): Promise<Prefs> {
    this.alive()
    const k: Rec['k'] = ['~', 'prefs', '']
    const r = await tx(this.db, 'rec', 'readonly', t => req(t.objectStore('rec').get(k) as IDBRequest<Rec | undefined>))
    return { ...DEFAULT_PREFS, ...(r ? await C.openJson<Prefs>(this.dek, r, aad(this.id, k)) : {}) }
  }
  async setPrefs(p: Partial<Prefs>) {
    const k: Rec['k'] = ['~', 'prefs', '']
    const s = await C.sealJson(this.dek, { ...(await this.prefs()), ...p }, aad(this.id, k))
    await tx(this.db, 'rec', 'readwrite', t => req(t.objectStore('rec').put({ k, u: Date.now(), ...s }))); this.changed()
  }

  // ---------- raw encrypted records, for backup and synchronisation ----------
  /** Ciphertext only. Used by backup.ts and sync.ts; nothing here can be read without the account's password. */
  async sealed() {
    this.alive()
    const user = (await regGet(this.id))!
    const [recs, keys, gone, aud] = await tx(this.db, ['rec', 'keys', 'gone', 'aud'], 'readonly', t => Promise.all([
      req(t.objectStore('rec').getAll() as IDBRequest<Rec[]>), req(t.objectStore('keys').getAll() as IDBRequest<KeyRec[]>), req(t.objectStore('gone').getAll() as IDBRequest<{ k: Rec['k']; u: number }[]>), req(t.objectStore('aud').getAllKeys() as IDBRequest<any>)]))
    const { fails, until, ...clean } = user
    return { user: clean as UserRec, recs, keys, gone, audKeys: aud as [string, number][], audio: (k: [string, number]) => tx(this.db, 'aud', 'readonly', t => req(t.objectStore('aud').get(k) as IDBRequest<AudRec>)) }
  }
  async merge(d: { recs: Rec[]; keys: KeyRec[]; gone: { k: Rec['k']; u: number }[]; aud?: AudRec[] }): Promise<number> {
    this.alive()
    const n = await mergeInto(this.db, d)
    this.keys.clear(); this.changed()
    return n
  }
}

/** Newest version of each record wins. */
export async function mergeInto(db: IDBDatabase, d: { recs: Rec[]; keys: KeyRec[]; gone: { k: Rec['k']; u: number }[]; aud?: AudRec[] }): Promise<number> {
  return tx(db, ['rec', 'keys', 'gone', 'aud'], 'readwrite', async t => {
    const S = (n: string) => t.objectStore(n)
    let n = 0
    const gone = new Map<string, number>()
    for (const g of await req(S('gone').getAll())) gone.set(g.k.join('|'), g.u)
    for (const g of d.gone) {
      gone.set(g.k.join('|'), Math.max(g.u, gone.get(g.k.join('|')) ?? 0)); S('gone').put(g)
      if (g.k[1] === '') { S('rec').delete(range(g.k[0])); S('aud').delete(range(g.k[0])); S('keys').delete(g.k[0]) }
      else { const c = await req(S('rec').get(g.k)); if (c && c.u < g.u) S('rec').delete(g.k) }
    }
    const dead = (m: string) => gone.has(`${m}||`)
    for (const k of d.keys) { if (dead(k.m)) continue; const c = await req(S('keys').get(k.m)); if (!c || c.u < k.u) { S('keys').put(k); n++ } }
    for (const r of d.recs) { if (dead(r.k[0]) || (gone.get(r.k.join('|')) ?? 0) > r.u) continue; const c = await req(S('rec').get(r.k)); if (!c || c.u < r.u) { S('rec').put(r); n++ } }
    for (const a of d.aud ?? []) { if (dead(a.k[0])) continue; if (!(await req(S('aud').getKey(a.k)))) S('aud').put(a) }
    return n
  })
}
/** Places an account from a backup or a sync server on this device. Its data stays sealed until its owner logs in. */
export async function installUser(u: UserRec): Promise<'new' | 'same'> {
  const have = await regGet(u.id)
  if (have) { if (u.v > have.v) await regPut({ ...u, admin: have.admin }); return 'same' }
  let username = u.username, i = 2
  while (await byName(username)) username = `${u.username}-${i++}`
  await regPut({ ...u, username, admin: (await listUsers()).length === 0, fails: 0, until: undefined })
  return 'new'
}
export const openUserDb = userDb
export type { KeyRec, AudRec }

export const blankInfo = (p: Partial<MeetingInfo> = {}): MeetingInfo => ({ company: '', title: '', subject: '', objective: '', date: '', startTime: '', endTime: '', location: '', type: 'Internal meeting', organizer: '', chairperson: '', lang1: 'en', lang2: 'zh-Hans', glossary: '', expectedSpeakers: 0, ...p })
