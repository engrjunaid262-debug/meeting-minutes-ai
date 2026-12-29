/** Runs beside the app: unpacks one public model archive (.tar.bz2) into the 45 MB parts the app expects. The app checks each part's SHA-256. */
const { parentPort, workerData } = require('node:worker_threads'), fs = require('node:fs'), path = require('node:path'), unbzip2 = require('unbzip2-stream')
const PART = 45000000
/** Writes a stream of bytes as numbered parts. */
function partWriter(dir, base) {
  let i = 0, n = 0, fd = null
  return {
    write(b) { while (b.length) { if (fd === null) fd = fs.openSync(path.join(dir, `${base}.${String(i).padStart(2, '0')}.bin`), 'w'); const c = b.subarray(0, PART - n); let w = 0; while (w < c.length) w += fs.writeSync(fd, c, w); n += c.length; b = b.subarray(c.length); if (n === PART) { fs.closeSync(fd); fd = null; i++; n = 0 } } },
    end() { if (fd !== null) fs.closeSync(fd); fd = null },
  }
}
function run({ archive, dir, files }) {
  return new Promise((ok, no) => {
    fs.mkdirSync(dir, { recursive: true })
    let left = 0, pad = 0, sink = null; const found = new Set()
    const finish = () => { sink?.end(); sink = null }
    // plain state machine over a growing buffer: simple, and blocks are under 1 MB
    let buf = Buffer.alloc(0)
    const feed = d => {
      buf = buf.length ? Buffer.concat([buf, d]) : d
      while (buf.length) {
        if (left) { const c = buf.subarray(0, left); sink?.write(c); left -= c.length; buf = buf.subarray(c.length); if (!left) finish(); continue }
        if (pad) { const c = Math.min(pad, buf.length); pad -= c; buf = buf.subarray(c); continue }
        if (buf.length < 512) return
        const h = buf.subarray(0, 512); buf = buf.subarray(512)
        const name = h.toString('latin1', 0, 100).replace(/\0.*$/s, ''), size = parseInt(h.toString('latin1', 124, 136).replace(/\0.*$/s, '').trim() || '0', 8)
        if (!name) continue
        left = size; pad = (512 - size % 512) % 512
        const want = files[path.posix.basename(name)]
        if (want && size) { found.add(want.as); sink = want.delta ? deltaSink(dir, want) : partWriter(dir, want.as) }
      }
    }
    const src = fs.createReadStream(archive, { highWaterMark: 1 << 20 }), z = unbzip2()
    src.on('error', no); z.on('error', no); z.on('data', feed)
    z.on('end', () => (left || found.size !== Object.keys(files).length ? no(new Error('The archive is incomplete')) : ok()))
    src.pipe(z)
  })
}
/** The Whisper decoder differs from the public file by a few hundred bytes. */
function deltaSink(dir, want) {
  const list = []
  return { write: b => list.push(Buffer.from(b)), end() { const a = Buffer.concat(list), w = partWriter(dir, want.as); for (const o of want.delta) w.write(Array.isArray(o) ? a.subarray(o[0], o[0] + o[1]) : Buffer.from(o, 'base64')); w.end() } }
}
run(workerData).then(() => parentPort.postMessage('ok'), e => parentPort.postMessage('error: ' + e.message))
