/** The local language model that translates and writes summaries. Uses the graphics processor when the browser offers it. */
import { Wllama } from '@wllama/wllama'
import type { Generate } from '../engine/translate'
import { fileBlob } from './models'

let cur: { id: string; w: Wllama; ready: Promise<void>; gpu: boolean } | null = null
let lane: Promise<unknown> = Promise.resolve()
export const llmInfo = () => cur && { id: cur.id, gpu: cur.gpu }

export async function loadLlm(id: string, threads: number): Promise<Generate> {
  if (cur?.id !== id) {
    await freeLlm()
    const start = async (gpu: boolean) => {
      const w = new Wllama({ default: new URL('wllama/wllama.wasm', document.baseURI).href }, { suppressNativeLog: true, logger: { debug() {}, log() {}, warn() {}, error: console.error } as any })
      w.setCompat({ wasm: new URL('wllama/wllama-compat.wasm', document.baseURI).href } as any)
      const useGpu = gpu && w.isSupportWebGPU()
      await w.loadModel([await fileBlob(id, 'model.gguf')], { n_ctx: 3072, n_batch: 512, n_threads: crossOriginIsolated ? threads : 1, n_gpu_layers: useGpu ? 999 : 0 })
      return { w, gpu: useGpu }
    }
    const hold = { id, w: null as any, gpu: false, ready: null as any }
    cur = hold
    hold.ready = (async () => {
      let r
      try { r = await start(true) } catch { r = await start(false) }       // an unsuitable graphics driver falls back to the processor
      hold.w = r.w; hold.gpu = r.gpu
    })()
    hold.ready.catch(() => { if (cur === hold) cur = null })
  }
  const c = cur!
  await c.ready
  return (system, user, maxTokens) => {
    const run = async () => {
      const gemma = id === 'notes-gemma'
      const prompt = gemma ? `<|turn>system\n${system}<turn|>\n<|turn>user\n${user.replace(/<\||\|>/g, ' ')}<turn|>\n<|turn>model\n` : `<|im_start|>system\n${system}<|im_end|>\n<|im_start|>user\n${user.replace(/<\|/g, '< |')}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n`
      const r = await c.w.createCompletion({ prompt, max_tokens: maxTokens, temperature: 0, stop: [gemma ? '<turn|>' : '<|im_end|>'] } as any)
      return (r as any).choices[0].text as string
    }
    const p = lane.then(run, run)
    lane = p.catch(() => {})
    return p
  }
}
export async function freeLlm() { const c = cur; cur = null; if (c) { await lane.catch(() => {}); try { await c.ready; await c.w.exit() } catch { /* never loaded */ } } }
