import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { fileName, makeDoc, toTxt, type DocKind } from './model'
import { wavBlob } from '../core/player'
import type { Session } from '../core/vault'
import { uid } from '../core/types'
import { b64, unb64 } from '../core/crypto'
import { platform } from '../core/notify'
import { Filesystem, Share } from '../core/native'

export type Format = 'pdf' | 'docx' | 'txt'
export interface ExportRec { id: string; name: string; at: number; type: string; data?: string }

async function gather(s: Session, id: string) { return { m: await s.meeting(id), x: { segs: (await s.transcript(id)).filter(q => q.text), notes: await s.doc(id, 'notes'), mom: await s.doc(id, 'mom'), actions: await s.actions(id) } } }
export async function render(s: Session, id: string, kind: DocKind, f: Format): Promise<{ name: string; blob: Blob }> {
  const { m, x } = await gather(s, id)
  const d = makeDoc(kind, m, x)
  const blob = f === 'pdf' ? await (await import('./pdf')).toPdf(d) : f === 'docx' ? await (await import('./docx')).toDocx(d) : new Blob(['\ufeff' + toTxt(d)], { type: 'text/plain;charset=utf-8' })
  return { name: fileName(d, f), blob }
}
/** Keeps an encrypted copy with the meeting, when the account may write to it. */
export async function keep(s: Session, id: string, name: string, blob: Blob | null) {
  if ((await s.role(id)) === 'viewer') return
  const r: ExportRec = { id: uid(), name, at: Date.now(), type: blob?.type ?? 'application/zip', data: blob && blob.size < 8e6 ? b64(new Uint8Array(await blob.arrayBuffer())) : undefined }
  const old = (await s.get<ExportRec[]>(id, 'exports')) ?? []
  await s.put(id, 'exports', [r, ...old].slice(0, 12))
}
export const keptBlob = (r: ExportRec) => new Blob([unb64(r.data!)], { type: r.type })

export async function packageZip(s: Session, id: string, progress: (f: number, what: string) => void): Promise<{ name: string; blob: Blob }> {
  const out: Blob[] = []
  let done!: () => void, fail!: (e: any) => void
  const end = new Promise<void>((a, b) => { done = a; fail = b })
  const zip = new Zip((e, chunk, final) => { if (e) return fail(e); out.push(new Blob([chunk as Uint8Array<ArrayBuffer>])); if (final) done() })
  const add = async (name: string, blob: Blob, store = false) => {
    const f = store ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 6 })
    zip.add(f)
    const step = 4e6
    if (!blob.size) f.push(new Uint8Array(0), true)
    for (let o = 0; o < blob.size; o += step) f.push(new Uint8Array(await blob.slice(o, o + step).arrayBuffer()), o + step >= blob.size)
  }
  const kinds: [DocKind, string][] = [['info', '1 Meeting Information'], ['transcript', '2 Full Transcript'], ['notes', '3 Detailed Notes'], ['mom', '4 Minutes of Meeting'], ['actions', '5 Action Items']]
  let i = 0
  for (const [k, n] of kinds) for (const f of (k === 'info' ? ['pdf', 'txt'] : ['pdf', 'docx', 'txt']) as Format[]) { progress(i++ / 16, n); await add(`${n}.${f}`, (await render(s, id, k, f)).blob, f !== 'txt') }
  const m = await s.meeting(id)
  if (m.audio.samples) { progress(0.9, 'Original recording'); await add('6 Original Recording.wav', await wavBlob(s, id), true) }
  zip.end(); await end
  const d = makeDoc('info', m, { segs: [], notes: null, mom: null, actions: [] })
  return { name: fileName({ ...d, file: 'Meeting Package' }, 'zip'), blob: new Blob(out, { type: 'application/zip' }) }
}

/** Hands a file to the person: the share sheet on iPhone, a normal download elsewhere. */
export async function deliver(name: string, blob: Blob): Promise<void> {
  if (platform() === 'ios') {
    let uri = ''
    for (let o = 0, first = true; o < blob.size || first; o += 3e6, first = false) {     // 3 MB pieces keep memory low
      const data = b64(new Uint8Array(await blob.slice(o, o + 3e6).arrayBuffer()))
      const r = first ? await Filesystem.writeFile({ path: name, data, directory: 'CACHE' }) : await Filesystem.appendFile({ path: name, data, directory: 'CACHE' })
      uri = r?.uri ?? uri
    }
    await Share.share({ title: name, url: uri }).catch(() => {}); return
  }
  const file = new File([blob], name, { type: blob.type })
  if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return } catch (e: any) { if (e.name === 'AbortError') return } }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
