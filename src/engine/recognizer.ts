import type { AsrResult, Whisper } from './whisper'
import { langName, langQuality } from './languages'
import { SenseVoice, senseSupports } from './sensevoice'

/** Chooses the best installed recogniser for each segment. */
export class Recognizer {
  constructor(public sense: SenseVoice | null, public whisper: Whisper | null, private o: { prompt?: string; translateLater: boolean; keepOriginal: boolean }) {}
  private bothSense(l: [string, string]) { return !!this.sense && l.every(senseSupports) }

  detect(x: Float32Array, langs: [string, string]) {
    if (this.bothSense(langs)) return this.sense!.detect(x, langs)
    return this.whisper!.detect(x, langs)
  }
  async run(x: Float32Array, langs: [string, string], force?: string): Promise<AsrResult> {
    const r = await this.recognise(x, langs, force)
    // spoken amounts sometimes come out broken, such as "$1$20000" for one hundred and twenty thousand
    // in weak languages the model can be confident and still wrong, so a person has to look at every sentence
    if (langQuality(r.lang) === 1 && r.text && !r.uncertain) { r.uncertain = true; r.reasons.push(`Please check: ${langName(r.lang)} is recognised less reliably`) }
    // letters of another script in the English text: probably a language that was not selected
    if (/[\u0370-\u1fff\u3040-\ud7af]/.test(r.text)) { r.uncertain = true; r.reasons.unshift('Possibly a language that was not selected') }
    const fixed = r.text.replace(/([$€£¥]?)\b(\d+)(?:[$€£¥]| (?:hundred|thousand) ?)(\d{4,})/g, '$1$2$3')
    if (fixed !== r.text) { r.text = fixed; r.uncertain = true; r.reasons.unshift('Check the amount against the recording') }
    return r
  }
  private async recognise(x: Float32Array, langs: [string, string], force?: string): Promise<AsrResult> {
    if (this.bothSense(langs)) {
      const r = await this.sense!.run(x, langs, force)
      if (r.original && !this.o.translateLater && this.whisper) return this.viaWhisper(x, langs, r)
      return r
    }
    if (this.sense) {
      const d = force ? { lang: force, p: 1 } : await this.whisper!.detect(x, langs)
      if (senseSupports(d.lang)) {
        const r = await this.sense.run(x, langs, d.lang)
        r.langProb = d.p
        if (d.p < 0.7) { r.uncertain = true; r.reasons.push('Language not certain') }
        if (r.original && !this.o.translateLater) return this.viaWhisper(x, langs, r)
        return r
      }
      force = d.lang
    }
    const r = await this.whisper!.run(x, { langs, forceLang: force, prompt: this.o.prompt })
    if (this.o.keepOriginal && r.text && r.lang !== 'en') r.original = (await this.whisper!.run(x, { langs, forceLang: r.lang, original: true })).text
    return r
  }
  private async viaWhisper(x: Float32Array, langs: [string, string], s: AsrResult): Promise<AsrResult> {
    const r = await this.whisper!.run(x, { langs, forceLang: s.lang, prompt: this.o.prompt })
    return { ...r, original: s.original, langProb: s.langProb }
  }
  async dispose() { await this.sense?.dispose(); await this.whisper?.dispose() }
}
