#!/usr/bin/env node
/** Serves the app over HTTP(S) and, only when started with --sync, stores encrypted records for accounts that switch sync on.
 *  The server never receives passwords, keys or readable meeting content. No third-party packages.
 *  usage: node server.mjs [--port 8443] [--app ../dist] [--models ../models] [--sync DIR] [--cert file --key file] */
import http from 'node:http'; import https from 'node:https'; import fs from 'node:fs'; import path from 'node:path'
import { createHash, randomBytes, timingSafeEqual, createHmac } from 'node:crypto'; import { fileURLToPath } from 'node:url'
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d }
const here = path.dirname(fileURLToPath(import.meta.url))
const APP = path.resolve(here, arg('app', fs.existsSync(path.join(here, 'app')) ? 'app' : '../dist')), MODELS = path.resolve(here, arg('models', fs.existsSync(path.join(here, 'models')) ? 'models' : '../models')), SYNC = arg('sync', '') && path.resolve(arg('sync', '')), PORT = +arg('port', 8443)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf' }
const HEAD = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' }
const sha = b => createHash('sha256').update(b).digest('hex')
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const send = (res, code, body, h = {}) => { res.writeHead(code, { ...HEAD, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)) }

// ---------- sync store: one folder per account, one file per record ----------
let secret
if (SYNC) { fs.mkdirSync(SYNC, { recursive: true }); const f = path.join(SYNC, 'server.key'); if (!fs.existsSync(f)) fs.writeFileSync(f, randomBytes(32), { mode: 0o600 }); secret = fs.readFileSync(f) }
const dirOf = u => path.join(SYNC, sha('user|' + u))
const load = u => { try { return JSON.parse(fs.readFileSync(path.join(dirOf(u), 'account.json'), 'utf8')) } catch { return null } }
const store = (u, a) => { fs.mkdirSync(path.join(dirOf(u), 'r'), { recursive: true }); const f = path.join(dirOf(u), 'account.json'); fs.writeFileSync(f + '.tmp', JSON.stringify(a), { mode: 0o600 }); fs.renameSync(f + '.tmp', f) }
const tries = new Map()
const limited = k => { const t = tries.get(k); return t && t.n >= 8 && Date.now() - t.at < 15 * 60e3 }
const miss = k => { const t = tries.get(k); tries.set(k, { n: t && Date.now() - t.at < 15 * 60e3 ? t.n + 1 : 1, at: Date.now() }) }
const body = req => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > 24e6) { no(Object.assign(new Error('Too large'), { code: 413 })); req.destroy() } else c.push(d) }); req.on('end', () => { try { ok(JSON.parse(Buffer.concat(c).toString() || '{}')) } catch { no(Object.assign(new Error('Bad request'), { code: 400 })) } }); req.on('error', no) })
const name = v => { if (typeof v !== 'string' || !/^[^\s]{3,64}$/.test(v)) throw Object.assign(new Error('Bad request'), { code: 400 }); return v.toLowerCase() }
const err = (code, m) => { throw Object.assign(new Error(m), { code }) }
function device(req) {
  const u = name(decodeURIComponent(req.headers['x-user'] ?? '')), tok = (req.headers.authorization ?? '').replace(/^Bearer /, ''), a = load(u)
  const d = a?.devices.find(d => same(d.hash, sha(tok))); if (!d) err(401, 'This device is not signed in to synchronisation.')
  return { u, a, d }
}
async function api(req, res, url) {
  const p = `${req.method} ${url.pathname}`
  if (p === 'GET /api/status') return send(res, 200, { sync: !!SYNC })
  if (!SYNC) return send(res, 404, { error: 'Synchronisation is not enabled on this server.' })
  if (p === 'POST /api/salt') {           // same shape of answer whether or not the account exists
    const u = name((await body(req)).user), a = load(u)
    return send(res, 200, { kdf: a?.kdf ?? { salt: { $b: createHmac('sha256', secret).update(u).digest().subarray(0, 16).toString('base64') }, m: 65536, t: 3, p: 1 } })
  }
  if (p === 'POST /api/enable') {
    const b = await body(req), u = name(b.user)
    if (load(u)) err(409, 'This user name already uses synchronisation on this server. Sign in to it instead.')
    if (typeof b.auth !== 'string' || !b.record || !b.kdf) err(400, 'Bad request')
    const salt = randomBytes(16).toString('hex'), tok = randomBytes(32).toString('base64url')
    store(u, { id: b.record.id, kdf: b.kdf, salt, auth: sha(salt + b.auth), record: b.record, seq: 0, index: {}, devices: [{ id: randomBytes(8).toString('hex'), name: String(b.device).slice(0, 80), hash: sha(tok), at: Date.now(), seen: Date.now() }] })
    return send(res, 200, { token: tok })
  }
  if (p === 'POST /api/login') {
    const b = await body(req), u = name(b.user), k = u + '|' + req.socket.remoteAddress
    if (limited(k)) err(429, 'Too many attempts. Try again in 15 minutes.')
    const a = load(u)
    if (!a || typeof b.auth !== 'string' || !same(a.auth, sha(a.salt + b.auth))) { miss(k); err(401, 'The user name or password is not correct.') }
    const tok = randomBytes(32).toString('base64url'); a.devices.push({ id: randomBytes(8).toString('hex'), name: String(b.device).slice(0, 80), hash: sha(tok), at: Date.now(), seen: Date.now() }); store(u, a)
    return send(res, 200, { token: tok, record: a.record })
  }
  const { u, a, d } = device(req), file = k => path.join(dirOf(u), 'r', sha(k))
  if (p === 'POST /api/push') {
    const b = await body(req); if (!Array.isArray(b.items)) err(400, 'Bad request')
    let n = 0
    for (const { key, u: at, v } of b.items) {
      if (typeof key !== 'string' || key.length > 300 || typeof at !== 'number') err(400, 'Bad request')
      if ((a.index[key]?.u ?? -1) >= at) continue
      fs.writeFileSync(file(key), JSON.stringify(v), { mode: 0o600 }); a.index[key] = { u: at, s: ++a.seq }; n++
    }
    d.seen = Date.now(); store(u, a); return send(res, 200, { stored: n })
  }
  if (p === 'GET /api/pull') {
    const since = +url.searchParams.get('since') || 0, all = Object.entries(a.index).filter(([, x]) => x.s > since).sort((x, y) => x[1].s - y[1].s), items = []
    let size = 0, last = since
    for (const [key, x] of all) { const v = fs.readFileSync(file(key), 'utf8'); size += v.length; if (items.length && size > 8e6) break; items.push(`{"key":${JSON.stringify(key)},"u":${x.u},"v":${v}}`); last = x.s }
    d.seen = Date.now(); store(u, a); return send(res, 200, `{"items":[${items}],"seq":${last},"more":${items.length < all.length}}`)
  }
  if (p === 'GET /api/devices') return send(res, 200, { devices: a.devices.map(x => ({ id: x.id, name: x.name, at: x.at, seen: x.seen, me: x === d })) })
  if (p === 'POST /api/revoke') { const { id } = await body(req); a.devices = a.devices.filter(x => x.id !== id); store(u, a); return send(res, 200, {}) }
  if (p === 'POST /api/password') { const b = await body(req); if (typeof b.auth !== 'string' || b.record?.id !== a.id) err(400, 'Bad request'); a.salt = randomBytes(16).toString('hex'); a.auth = sha(a.salt + b.auth); a.kdf = b.kdf; a.record = b.record; store(u, a); return send(res, 200, {}) }
  if (p === 'POST /api/disable') { fs.rmSync(dirOf(u), { recursive: true, force: true }); return send(res, 200, {}) }
  send(res, 404, { error: 'Not found' })
}
function file(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, {})
  let rel; try { rel = decodeURIComponent(url.pathname) } catch { return send(res, 400, {}) }
  const [root, r] = rel.startsWith('/models/') ? [MODELS, rel.slice(8)] : [APP, rel === '/' ? 'index.html' : rel.slice(1)], f = path.resolve(root, r)
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' })
  const st = fs.statSync(f)
  res.writeHead(200, { ...HEAD, 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': /assets\//.test(r) ? 'public, max-age=31536000, immutable' : 'no-cache' })
  if (req.method === 'HEAD') return res.end(); fs.createReadStream(f).pipe(res)
}
const on = async (req, res) => { const url = new URL(req.url, 'http://x'); try { url.pathname.startsWith('/api/') ? await api(req, res, url) : file(req, res, url) } catch (e) { if (!res.headersSent) send(res, e.code >= 400 && e.code < 600 ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'Server error' }) } }
const cert = arg('cert'), key = arg('key'), srv = cert ? https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, on) : http.createServer(on)
srv.listen(PORT, () => console.log(`Meeting Minutes AI on ${cert ? 'https' : 'http'}://localhost:${PORT}${SYNC ? ' with encrypted sync' : ''}`))
