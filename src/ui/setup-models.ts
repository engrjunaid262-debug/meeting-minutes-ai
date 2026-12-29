/** Installs models in the background, so the person can use the rest of the app meanwhile. */
import { download, missingPacks, packsFor, states, type Tier } from '../core/models'
import { platform } from '../core/notify'
import { mb } from './lib'

export interface Run { id: string; f: number; what: string }
let run: Run | null = null, error = '', ab: AbortController | null = null
const subs = new Set<() => void>()
const tell = () => subs.forEach(f => f())
// Windows: some models arrive as one archive before their parts can be stored
const desk = (globalThis as any).mmaiDesktop
let cur: { p: { id: string; name: string; size: number }; before: number; total: number } | null = null
desk?.onModelProgress?.((x: { id: string; done: number; total: number; unpacking?: boolean }) => {
  if (!run || !cur || cur.p.id !== x.id) return
  run = { id: x.id, f: (cur.before + cur.p.size * 0.95 * x.done / x.total) / cur.total, what: x.unpacking ? `Unpacking ${cur.p.name}. This can take a minute or two` : `Downloading ${cur.p.name}: ${mb(x.done)} of ${mb(x.total)}` }; tell()
})
export const installer = {
  get: () => ({ run, error }),
  sub: (f: () => void) => { subs.add(f); return () => { subs.delete(f) } },
  pause: () => ab?.abort(),
  async start(ids: string[]): Promise<boolean> {
    if (run) return false
    ab = new AbortController(); error = ''; run = { id: '', f: 0, what: 'Preparing' }; tell()
    try {
      await navigator.storage?.persist?.()
      const list = await missingPacks(ids), total = list.reduce((a, p) => a + p.size, 0); let before = 0
      for (const p of list) {
        cur = { p, before, total }
        await download(p, n => { run = { id: p.id, f: (before + n) / total, what: `Setting up ${p.name}: ${mb(before + n)} of ${mb(total)} in total` }; tell() }, ab.signal)
        before += p.size; void desk?.modelStored?.(p.id)
      }
      await states(); return true
    } catch (e: any) { if (!ab.signal.aborted) error = e.message; return false } finally { run = null; tell() }
  },
}
/** Windows: the installer holds the speech models, and the language model is fetched once. */
export async function autoSetup(tier: Tier): Promise<boolean> {
  if (platform() !== 'desktop') return false
  await states()
  const ids = [...new Set([...packsFor(['en', 'zh-Hans'], tier).required, 'whisper-base'])]
  return (await missingPacks(ids)).length ? installer.start(ids) : false
}
