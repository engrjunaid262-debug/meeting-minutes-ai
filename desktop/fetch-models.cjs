/** The only network access in the whole program: the one-time download of public models, when the app asks for a part
 *  that is not inside the installer. It only ever downloads. Nothing about the user or a meeting is sent. The app checks every part's SHA-256. */
const https = require('node:https'), tls = require('node:tls'), fs = require('node:fs'), path = require('node:path'), { Worker } = require('node:worker_threads')
const PART = 45000000, HOST = 'registry-1.docker.io'
const MODELS = {
  'notes-gemma': { repo: 'ai/gemma4', size: 2620370976, sha: 'e531007218dfab990486a5de7676a6932d6ea8dea233d1f698d7c21cf8a16889' },
  'notes-compact': { size: 396705472, sha: 'ac2d97712095a558e31573f62f466a3f9d93990898b0ec79d7c974c1780d524a' },
  'notes-standard': { size: 1107409472, sha: 'b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897' },
}
const GH = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/'
const ARCHIVES = {
  sense: { file: 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2', size: 163002883, files: { 'model.int8.onnx': { as: 'sense.model.onnx' } } },
  'omni-urdu': { file: 'sherpa-onnx-omnilingual-asr-1600-languages-1B-ctc-int8-2025-11-12.tar.bz2', size: 786404815, files: { 'model.int8.onnx': { as: 'omni-urdu.model.onnx' }, 'tokens.txt': { as: 'omni-urdu.tokens.txt' } } },
  'whisper-small': { file: 'sherpa-onnx-whisper-small.tar.bz2', size: 639387718, files: { 'small-encoder.int8.onnx': { as: 'whisper-small.encoder.onnx' }, 'small-tokens.txt': { as: 'whisper-small.tokens.txt' }, 'small-decoder.int8.onnx': { as: 'whisper-small.decoder.onnx', delta: ["CAcSDW9ubngucXVhbnRpemUaBTAuMS4wOuKm83wKQxISL0NvbnN0YW50X291dHB1dF8wGgkvQ29uc3RhbnQiCA==",[64,261935491],"EgFDCgMIgAZaOgoXaW5fbl9sYXllcl9zZWxmX3ZfY2FjaGUSHwodCAESGQoCCAwKCRIHbl9hdWRpbwoDEgFDCgMIgAZaMgoPbl9sYXllcl9jcm9zc19rEh8KHQgBEhkKAggMCgkSB25fYXVkaW8KAxIBVAoDCIAGWjIKD24=",[261935680,218],"EgFDCgMIgAZiWwoYb3V0X25fbGF5ZXJfc2VsZl92X2NhY2hlEj8KPQgBEjkKAggMCikSJ1NjYXR0ZXJORG91dF9uX2xheWVyX3NlbGZfdl9jYWNoZV9kaW1fMQoDEgFDCgMIgAZCAhANch8KCm9ubnguaW5mZXISEW9ubnhydW50aW1lLnF1YW50"] } } },
  'whisper-base': { file: 'sherpa-onnx-whisper-base.tar.bz2', size: 207557382, files: { 'base-encoder.int8.onnx': { as: 'whisper-base.encoder.onnx' }, 'base-decoder.int8.onnx': { as: 'whisper-base.decoder.onnx', delta: ["CAcSDW9ubngucXVhbnRpemUaBTAuMS4wOrjnnj4KQxISL0NvbnN0YW50X291dHB1dF8wGgkvQ29uc3RhbnQiCA==",[64,130527705],"EgFDCgMIgARaOgoXaW5fbl9sYXllcl9zZWxmX3ZfY2FjaGUSHwodCAESGQoCCAYKCRIHbl9hdWRpbwoDEgFDCgMIgARaMgoPbl9sYXllcl9jcm9zc19rEh8KHQgBEhkKAggGCgkSBw==",[130527872,240],"EgFDCgMIgARiWwoYb3V0Xw==",[130528128,77],"EgFDCgMIgARCAhANch8KCm9ubnguaW5mZXISEW9ubnhydW50aW1lLnF1YW50"] } } },
}
const okHost = h => /(^|\.)(docker\.io|docker\.com|githubusercontent\.com)$/.test(h) || h === 'github.com'
let agent; const tokens = {}
const getAgent = () => (agent ??= new https.Agent({ keepAlive: true, proxyEnv: process.env, ca: [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])] }))
function get(url, headers, limit, signal, hops = 0) {
  return new Promise((ok, no) => {
    const u = new URL(url)
    if (u.protocol !== 'https:' || !okHost(u.hostname)) return no(new Error('Unexpected download address'))
    const r = https.get(u, { agent: getAgent(), signal, headers: { 'User-Agent': 'model-download', ...headers } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 4) {
        res.resume(); const { Authorization, ...rest } = headers                     // the token stays with the registry
        return get(new URL(res.headers.location, u).href, rest, limit, signal, hops + 1).then(ok, no)
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); return no(new Error(`Server answered ${res.statusCode}`)) }
      const parts = []; let n = 0
      res.on('data', d => { n += d.length; if (n > limit) r.destroy(new Error('Unexpected size')); else parts.push(d) })
      res.on('end', () => ok(Buffer.concat(parts))); res.on('error', no); res.on('aborted', () => no(new Error('Connection lost')))
    })
    r.setTimeout(30000, () => r.destroy(new Error('No answer'))); r.on('error', no)
  })
}
/** rel is e.g. notes-standard/notes-standard.model.gguf.03.bin. Returns null when this file has no public source. */
async function fetchPart(rel, signal) {
  const m = /^([\w-]+)\/\1\.model\.gguf\.(\d\d)\.bin$/.exec(rel), s = m && Object.hasOwn(MODELS, m[1]) && MODELS[m[1]]
  if (!s) return null
  const from = +m[2] * PART, to = Math.min(s.size, from + PART) - 1
  if (from >= s.size) return null
  const repo = s.repo || 'ai/qwen3'
  if (!(tokens[repo]?.until > Date.now())) {
    const j = JSON.parse((await get(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`, {}, 1e5, signal)).toString())
    tokens[repo] = { token: j.token, until: Date.now() + Math.max(30, (j.expires_in || 60) - 30) * 1000 }
  }
  const b = await get(`https://${HOST}/v2/${repo}/blobs/sha256:${s.sha}`, { Authorization: `Bearer ${tokens[repo].token}`, Range: `bytes=${from}-${to}` }, to - from + 1, signal)
  if (b.length !== to - from + 1) throw new Error('Incomplete part')
  return b
}
/** Downloads to a file and continues where an earlier attempt stopped. */
function toFile(url, file, size, signal, progress, hops = 0, from = fs.existsSync(file) ? fs.statSync(file).size : 0) {
  if (from > size) { fs.unlinkSync(file); from = 0 }
  if (from === size) return Promise.resolve()
  return new Promise((ok, no) => {
    const u = new URL(url)
    if (u.protocol !== 'https:' || !okHost(u.hostname)) return no(new Error('Unexpected download address'))
    const r = https.get(u, { agent: getAgent(), signal, headers: { 'User-Agent': 'model-download', ...(from ? { Range: `bytes=${from}-` } : {}) } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 4) { res.resume(); return toFile(new URL(res.headers.location, u).href, file, size, signal, progress, hops + 1).then(ok, no) }
      if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); return no(new Error(`Server answered ${res.statusCode}`)) }
      let n = res.statusCode === 206 ? from : 0; const out = fs.createWriteStream(file, { flags: n ? 'a' : 'w' })
      const fail = e => { r.destroy(); out.end(() => no(e)) }
      res.on('data', d => { n += d.length; if (n > size) return fail(new Error('Unexpected size')); progress(n); if (!out.write(d)) { res.pause(); out.once('drain', () => res.resume()) } })
      res.on('end', () => out.end(() => (n === size ? ok() : no(new Error('Incomplete download'))))); res.on('error', fail); out.on('error', fail)
    })
    r.setTimeout(30000, () => r.destroy(new Error('No answer'))); r.on('error', no)
  })
}
const busy = {}
/** Gets the archive that holds this part, unpacks it into dir and returns true. False when no archive holds it. */
function fetchArchive(rel, dir, signal, progress) {
  const id = rel.split('/')[0], a = Object.hasOwn(ARCHIVES, id) && ARCHIVES[id]
  if (!a || !Object.values(a.files).some(f => rel.startsWith(`${id}/${f.as}.`))) return Promise.resolve(false)
  return (busy[id] ??= (async () => {
    fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, a.file)
    await toFile(GH + a.file, file, a.size, signal, n => progress({ id, done: n, total: a.size }))
    progress({ id, done: a.size, total: a.size, unpacking: true })
    const tmp = path.join(dir, id + '.tmp'), end = path.join(dir, id)
    fs.rmSync(tmp, { recursive: true, force: true })
    const r = await new Promise(ok => new Worker(path.join(__dirname, 'extract-model.cjs'), { workerData: { archive: file, dir: tmp, files: a.files } }).on('message', ok).on('error', e => ok('error: ' + e.message)))
    fs.rmSync(file, { force: true })                                         // a damaged archive is fetched again
    if (r !== 'ok') throw new Error(r)
    fs.rmSync(end, { recursive: true, force: true }); fs.renameSync(tmp, end); return true
  })().finally(() => { delete busy[id] }))
}
module.exports = { fetchPart, fetchArchive, ARCHIVES }
