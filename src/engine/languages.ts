/** Languages the installed Whisper models can recognise. `q` is a plain guide to expected accuracy,
 *  grouped from the published Whisper evaluation: 3 strong, 2 fair, 1 weak.
 *  Arabic, Urdu, Hindi and Persian are set to weak because our own trials with Arabic and Urdu contained serious errors. */
export interface Lang { code: string; name: string; native: string; w: string; q: 1 | 2 | 3 }
const L = (code: string, name: string, native: string, q: 1 | 2 | 3, w = code): Lang => ({ code, name, native, q, w })

export const LANGUAGES: Lang[] = [
  L('en', 'English', 'English', 3), L('zh-Hans', 'Chinese (Simplified)', '简体中文', 3, 'zh'), L('zh-Hant', 'Chinese (Traditional)', '繁體中文', 3, 'zh'),
  L('ar', 'Arabic', 'العربية', 1), L('ur', 'Urdu', 'اردو', 1), L('hi', 'Hindi', 'हिन्दी', 1), L('pa', 'Punjabi', 'ਪੰਜਾਬੀ', 1),
  L('es', 'Spanish', 'Español', 3), L('fr', 'French', 'Français', 3), L('de', 'German', 'Deutsch', 3), L('it', 'Italian', 'Italiano', 3),
  L('pt', 'Portuguese', 'Português', 3), L('ru', 'Russian', 'Русский', 3), L('ja', 'Japanese', '日本語', 3), L('ko', 'Korean', '한국어', 3),
  L('tr', 'Turkish', 'Türkçe', 2), L('fa', 'Persian', 'فارسی', 1), L('bn', 'Bengali', 'বাংলা', 1), L('id', 'Indonesian', 'Bahasa Indonesia', 2),
  L('ms', 'Malay', 'Bahasa Melayu', 2), L('th', 'Thai', 'ไทย', 2), L('vi', 'Vietnamese', 'Tiếng Việt', 2), L('nl', 'Dutch', 'Nederlands', 3),
  L('pl', 'Polish', 'Polski', 3), L('sv', 'Swedish', 'Svenska', 3), L('da', 'Danish', 'Dansk', 2), L('no', 'Norwegian', 'Norsk', 2),
  L('fi', 'Finnish', 'Suomi', 2), L('el', 'Greek', 'Ελληνικά', 2), L('he', 'Hebrew', 'עברית', 2), L('ro', 'Romanian', 'Română', 2),
  L('uk', 'Ukrainian', 'Українська', 2), L('cs', 'Czech', 'Čeština', 2), L('hu', 'Hungarian', 'Magyar', 2), L('sw', 'Swahili', 'Kiswahili', 1),
  L('ps', 'Pashto', 'پښتو', 1), L('sd', 'Sindhi', 'سنڌي', 1), L('ta', 'Tamil', 'தமிழ்', 2), L('te', 'Telugu', 'తెలుగు', 1), L('mr', 'Marathi', 'मराठी', 1),
  L('gu', 'Gujarati', 'ગુજરાતી', 1), L('kn', 'Kannada', 'ಕನ್ನಡ', 1), L('ml', 'Malayalam', 'മലയാളം', 1), L('ne', 'Nepali', 'नेपाली', 1), L('si', 'Sinhala', 'සිංහල', 1),
  L('ca', 'Catalan', 'Català', 2), L('gl', 'Galician', 'Galego', 2), L('eu', 'Basque', 'Euskara', 1), L('bg', 'Bulgarian', 'Български', 2),
  L('hr', 'Croatian', 'Hrvatski', 2), L('sr', 'Serbian', 'Српски', 2), L('bs', 'Bosnian', 'Bosanski', 2), L('sk', 'Slovak', 'Slovenčina', 2), L('sl', 'Slovenian', 'Slovenščina', 1),
  L('mk', 'Macedonian', 'Македонски', 1), L('sq', 'Albanian', 'Shqip', 1), L('lt', 'Lithuanian', 'Lietuvių', 1), L('lv', 'Latvian', 'Latviešu', 1), L('et', 'Estonian', 'Eesti', 1),
  L('be', 'Belarusian', 'Беларуская', 1), L('az', 'Azerbaijani', 'Azərbaycanca', 1), L('kk', 'Kazakh', 'Қазақша', 1), L('uz', 'Uzbek', 'Oʻzbekcha', 1), L('hy', 'Armenian', 'Հայերեն', 1),
  L('ka', 'Georgian', 'ქართული', 1), L('mn', 'Mongolian', 'Монгол', 1), L('is', 'Icelandic', 'Íslenska', 1), L('cy', 'Welsh', 'Cymraeg', 1), L('af', 'Afrikaans', 'Afrikaans', 1),
  L('tl', 'Filipino (Tagalog)', 'Tagalog', 1), L('km', 'Khmer', 'ខ្មែរ', 1), L('lo', 'Lao', 'ລາວ', 1), L('my', 'Burmese', 'မြန်မာ', 1), L('am', 'Amharic', 'አማርኛ', 1), L('so', 'Somali', 'Soomaali', 1),
]
const byCode = new Map(LANGUAGES.map(l => [l.code, l]))
export const langName = (c: string) => byCode.get(c)?.name ?? c
export const whisperCode = (c: string) => byCode.get(c)?.w ?? c
export const langQuality = (c: string) => byCode.get(c)?.q ?? 1

// Whisper often labels one language as a close relative (spoken Urdu as Hindi, for example).
// Relatives count towards the selected language unless the relative is the other selection.
const KIN: Record<string, string[]> = {
  ur: ['ur', 'hi', 'pa', 'sd'], hi: ['hi', 'ur', 'mr', 'ne'], pa: ['pa', 'ur', 'hi', 'sd'], sd: ['sd', 'ur', 'hi'], ne: ['ne', 'hi'], mr: ['mr', 'hi'],
  ms: ['ms', 'id'], id: ['id', 'ms', 'jw'], no: ['no', 'nn', 'da'], da: ['da', 'no'], hr: ['hr', 'bs', 'sr'], sr: ['sr', 'hr', 'bs'], bs: ['bs', 'hr', 'sr'],
  gl: ['gl', 'pt', 'es'], cs: ['cs', 'sk'], sk: ['sk', 'cs'], uk: ['uk', 'ru'], be: ['be', 'ru'], fa: ['fa', 'tg'], ps: ['ps', 'fa', 'ur'], af: ['af', 'nl'],
}
export function detectionGroup(app: string, pair: [string, string]): string[] {
  const own = whisperCode(app)
  const other = whisperCode(pair[0] === app ? pair[1] : pair[0])
  const otherKin = KIN[other]
  return (KIN[own] ?? [own]).filter(c => c === own || (c !== other && !(otherKin?.includes(c))))
}
/** A pair is usable when the model can tell the two apart. */
export function pairProblem(a: string, b: string): string | null {
  if (!a || !b) return 'Choose both meeting languages.'
  if (a === b) return 'Choose two different languages.'
  if (whisperCode(a) === whisperCode(b)) return 'Simplified and Traditional Chinese are two ways of writing the same speech. Choose one of them, with a different second language.'
  return null
}
