/// <reference lib="webworker" />
/** Runs recognition away from the interface thread. */
import * as ort from 'onnxruntime-web/wasm'
import { Whisper } from './whisper'
import { SenseVoice } from './sensevoice'
import { Omni } from './omni'
import { Recognizer } from './recognizer'
import { Pipeline, type RawSegment } from './pipeline'
import { clusterSpeakers } from './diarize'

export interface InitMsg {
  t: 'init'; base: string; threads: number; langs: [string, string]; prompt?: string; translateLater: boolean; keepOriginal: boolean; startSample: number
  seg: Uint8Array; spk: Uint8Array
  sense?: { model: Uint8Array; tokens: string; cmvn: string }
  omni?: { model: Uint8Array; tokens: string; words: string; own: string[] }
  whisper?: { encoder: Uint8Array; decoder: Uint8Array; tokens: string; dims: { layers: number; state: number; ctx: number } }
}
type In = InitMsg | { t: 'audio'; pcm: Int16Array } | { t: 'flush' } | { t: 'cluster'; items: { emb: Float32Array | null; dur: number }[]; count: number; id: number }
export type Out = { t: 'ready'; threads: number } | { t: 'segs'; segs: RawSegment[]; settled: number; waiting: number } | { t: 'progress'; settled: number; waiting: number } | { t: 'flushed' } | { t: 'cluster'; id: number; labels: number[] } | { t: 'error'; message: string }

let pipe: Pipeline | null = null
const q: In[] = []
let running = false
const post = (m: Out) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)

self.onmessage = (e: MessageEvent<In>) => { q.push(e.data); void pump() }
async function pump() {
  if (running) return
  running = true
  while (q.length) {
    const m = q.shift()!
    try { await handle(m) } catch (err: any) { post({ t: 'error', message: err?.message ?? String(err) }) }
  }
  running = false
}
async function drain() {
  for (;;) {
    const segs = await pipe!.next()
    if (!segs) break
    post({ t: 'segs', segs, settled: pipe!.settledSec, waiting: pipe!.pending })
  }
  post({ t: 'progress', settled: pipe!.settledSec, waiting: 0 })
}
async function handle(m: In) {
  if (m.t === 'init') {
    const mt = (self as any).crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined'
    ort.env.wasm.numThreads = mt ? m.threads : 1
    ort.env.wasm.wasmPaths = m.base + 'ort/'
    ort.env.logLevel = 'error'
    const so: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }
    const seg = await ort.InferenceSession.create(m.seg, so)
    const spk = await ort.InferenceSession.create(m.spk, so)
    const sense = m.sense ? await SenseVoice.create(ort as any, m.sense, so) : null
    const whisper = m.whisper ? await Whisper.create(ort as any, m.whisper, m.whisper.dims, so) : null
    const omni = m.omni ? await Omni.create(ort as any, m.omni, so) : null
    pipe = new Pipeline(ort as any, new Recognizer(sense, whisper, m, omni), seg, spk, { langs: m.langs }, m.startSample)
    post({ t: 'ready', threads: ort.env.wasm.numThreads! })
  } else if (m.t === 'audio') {
    const x = new Float32Array(m.pcm.length)
    for (let i = 0; i < x.length; i++) x[i] = m.pcm[i] / 32768
    await pipe!.push(x)
    await drain()
  } else if (m.t === 'flush') { await pipe!.flush(); await drain(); post({ t: 'flushed' }) }
  else if (m.t === 'cluster') post({ t: 'cluster', id: m.id, labels: clusterSpeakers(m.items, { count: m.count || undefined }) })
}
