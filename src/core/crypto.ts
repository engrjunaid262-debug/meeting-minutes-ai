/** Password-based keys (Argon2id), authenticated encryption (AES-256-GCM) and key sharing (ECDH P-256). */
import { argon2id } from 'hash-wasm'

export type Bytes = Uint8Array<ArrayBuffer>
export interface Sealed { iv: Bytes; ct: Bytes }
export interface KdfParams { salt: Bytes; m: number; t: number; p: number }
const te = new TextEncoder(), td = new TextDecoder()
export const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n)) as Bytes
export const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s) }
export const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0)) as Bytes
export const hex = (u: Uint8Array) => Array.from(u, b => b.toString(16).padStart(2, '0')).join('')

export const newKdf = (): KdfParams => ({ salt: rand(16), m: 65536, t: 3, p: 1 })

/** 64 bytes: the first half unlocks the workspace, the second half only ever proves identity to a sync server. */
export async function derive(secret: string, k: KdfParams): Promise<{ kek: CryptoKey; auth: Bytes }> {
  const h = (await argon2id({ password: secret.normalize('NFKC'), salt: k.salt, memorySize: k.m, iterations: k.t, parallelism: k.p, hashLength: 64, outputType: 'binary' })) as Bytes
  const kek = await aesKey(h.slice(0, 32) as Bytes)
  const auth = h.slice(32) as Bytes
  h.fill(0)
  return { kek, auth }
}
export const aesKey = (raw: Bytes, extractable = false) => crypto.subtle.importKey('raw', raw, 'AES-GCM', extractable, ['encrypt', 'decrypt'])

export async function seal(key: CryptoKey, data: Uint8Array, aad: string): Promise<Sealed> {
  const iv = rand(12)
  return { iv, ct: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, data as Bytes)) }
}
export async function open(key: CryptoKey, s: Sealed, aad: string): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData: te.encode(aad) }, key, s.ct))
}
export const sealJson = (k: CryptoKey, v: unknown, aad: string) => seal(k, te.encode(JSON.stringify(v)), aad)
export const openJson = async <T>(k: CryptoKey, s: Sealed, aad: string) => JSON.parse(td.decode(await open(k, s, aad))) as T

const EC = { name: 'ECDH', namedCurve: 'P-256' } as const
export async function newKeyPair() {
  const kp = await crypto.subtle.generateKey(EC, true, ['deriveBits'])
  return { pub: await crypto.subtle.exportKey('jwk', kp.publicKey), priv: new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey)) as Bytes }
}
async function agree(priv: CryptoKey, pub: JsonWebKey, info: string) {
  const P = await crypto.subtle.importKey('jwk', { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y }, EC, false, [])
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: P }, priv, 256)
  const hk = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(info) }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
/** Encrypt a meeting key so that only the holder of the recipient's private key can read it. */
export async function wrapFor(pub: JsonWebKey, data: Bytes, info: string): Promise<{ epk: JsonWebKey } & Sealed> {
  const e = await crypto.subtle.generateKey(EC, true, ['deriveBits'])
  return { epk: await crypto.subtle.exportKey('jwk', e.publicKey), ...(await seal(await agree(e.privateKey, pub, info), data, info)) }
}
export async function unwrapWith(priv: Bytes, w: { epk: JsonWebKey } & Sealed, info: string) {
  const k = await crypto.subtle.importKey('pkcs8', priv, EC, false, ['deriveBits'])
  return open(await agree(k, w.epk, info), w, info)
}

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** 120-bit recovery key, printed in groups. No letters that look like digits. */
export const newRecoveryKey = () => { const r = rand(24); return Array.from(r, b => ALPHA[b & 31]).join('').replace(/(.{4})(?=.)/g, '$1-') }
export const normRecovery = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
