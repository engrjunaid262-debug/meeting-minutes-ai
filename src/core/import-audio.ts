import type { Session } from './vault'
import { CHUNK, RATE } from './recorder'

/** Uses an audio file, such as an iPhone voice memo, as the meeting recording. */
export async function importAudio(s: Session, id: string, f: File) {
  if (/iPhone|iPad/.test(navigator.userAgent) && f.size > 40e6) throw new Error('This file is too long to open on a phone. Import it on a Windows computer.')
  let b: AudioBuffer
  try { b = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await f.arrayBuffer()) } catch { throw new Error('This audio file could not be read. Use M4A, MP3 or WAV.') }
  const ch = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i))
  let n = 0
  for (let o = 0; o < b.length; o += CHUNK) {
    const len = Math.min(CHUNK, b.length - o), pcm = new Int16Array(len)
    for (let i = 0; i < len; i++) { let v = 0; for (const c of ch) v += c[o + i]; pcm[i] = Math.max(-1, Math.min(1, v / ch.length)) * 32767 }
    await s.addAudio(id, n++, pcm)
  }
  await s.updateMeeting(id, m => { m.status = 'recorded'; m.audio.samples = b.length; m.audio.chunks = n })
}
