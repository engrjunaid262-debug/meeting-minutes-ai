import { defineConfig, type Plugin } from 'vite'
import preact from '@preact/preset-vite'
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const copies: [string, string][] = [['onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'ort/ort-wasm-simd-threaded.wasm'], ['onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', 'ort/ort-wasm-simd-threaded.mjs'], ['@wllama/wllama/esm/wasm/wllama.wasm', 'wllama/wllama.wasm'], ['@wllama/wllama-compat/wasm/wllama.wasm', 'wllama/wllama-compat.wasm']]
/** Copies the engines, then writes a service worker that lists every file of this build. */
const finish: Plugin = { name: 'finish', closeBundle() {
  for (const [a, b] of copies) { const t = path.join('dist', b); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(path.join('node_modules', a), t) }
  for (const f of fs.readdirSync('dist/assets')) if (/^ort-wasm.*\.wasm$/.test(f)) fs.rmSync(path.join('dist/assets', f)) // served from ort/ instead
  fs.mkdirSync('dist/models', { recursive: true }); { const m = JSON.parse(fs.readFileSync('scripts/models-manifest.json', 'utf8')); if (process.env.MM_HOSTED) m.hosted = process.env.MM_HOSTED.split(','); fs.writeFileSync('dist/models/manifest.json', JSON.stringify(m, null, 1)) } // MM_HOSTED: the models a small web host holds
  const files: string[] = []; const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(path.join(d, f.name)) : files.push(path.relative('dist', path.join(d, f.name)).replace(/\\/g, '/')) }; walk('dist')
  const list = files.filter(f => f !== 'sw.js' && f !== 'index.html' && !f.endsWith('.map') && (!f.startsWith('models/') || f === 'models/manifest.json')), h = createHash('sha256'); [...list, 'index.html'].sort().forEach(f => h.update(f).update(fs.readFileSync(path.join('dist', f))))
  fs.writeFileSync('dist/sw.js', fs.readFileSync('sw.template.js', 'utf8').replace('__VERSION__', 'mmai-' + h.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(['./', ...list])))
} }
export default defineConfig({ base: './', resolve: { alias: Object.fromEntries(['html2canvas', 'dompurify', 'canvg'].map(n => [n, path.resolve('src/empty.ts')])) }, // jsPDF's HTML features are not used
  plugins: [preact(), finish], define: { __APP_VERSION__: JSON.stringify(pkg.version) }, worker: { format: 'es' }, build: { target: 'es2022', chunkSizeWarningLimit: 2000 }, test: { include: ['tests/*.test.ts'] } } as any)
