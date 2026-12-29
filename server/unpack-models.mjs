// Turns the .mmpack files into the models folder that a web server needs, and checks every part.
// usage: node unpack-models.mjs <folder with .mmpack files> <app folder> <models folder to create>
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'
const [src, app, out] = process.argv.slice(2); if (!out) { console.error('usage: node unpack-models.mjs <packs> <app> <models>'); process.exit(1) }
const man = JSON.parse(fs.readFileSync(path.join(app, 'models/manifest.json'), 'utf8')); let n = 0
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(man, null, 1))
for (const f of fs.readdirSync(src).filter(f => f.endsWith('.mmpack')).sort()) {
  const h = fs.openSync(path.join(src, f), 'r'), b = Buffer.alloc(200); fs.readSync(h, b, 0, 200, 0)
  const line = b.subarray(0, b.indexOf(10) + 1), [, id, version, from] = line.toString().trim().split(' '), p = man.packs.find(p => p.id === id && p.version === version)
  if (!p) { console.log(`${f}: not used by this version`); continue }
  const start = +from, end = start + fs.fstatSync(h).size - line.length; let off = 0
  for (const x of p.files.flatMap(f => f.parts)) {
    if (off >= start && off + x.size <= end) {
      const d = Buffer.alloc(x.size); fs.readSync(h, d, 0, x.size, line.length + off - start)
      if (createHash('sha256').update(d).digest('hex') !== x.sha256) { console.error(`${f} is damaged. Copy it again.`); process.exit(1) }
      fs.mkdirSync(path.dirname(path.join(out, x.f)), { recursive: true }); fs.writeFileSync(path.join(out, x.f), d); n++
    }
    off += x.size
  }
  fs.closeSync(h); console.log(`${f}: OK`)
}
const miss = man.packs.filter(p => p.files.flatMap(f => f.parts).some(x => !fs.existsSync(path.join(out, x.f)))).map(p => p.name)
console.log(`${n} parts written.${miss.length ? ` Not complete: ${miss.join(', ')}.` : ' All models are complete.'}`)
