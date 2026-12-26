import { LANGUAGES } from '../lib/languages.js';
import { chineseToPhonemes } from './chinese.js';
import { withEnglish } from './english.js';
import { espeakToPhonemes } from './espeak.js';
import { japaneseToPhonemes, kanaToPhonemes, toHiragana } from './japanese.js';

const CHARACTERS = /(\p{Script=Han}+|[\p{Script=Hiragana}\p{Script=Katakana}ー]+)/u;

const OWNERSHIP = /^['’]s(?!\p{L})/u; // 北京's

// Reads Chinese characters and kana in other languages' sentences, where they
// would be called "Chinese letter". Converts the rest with `convert`.
export async function withCharacters(text, convert) {
  const parts = text.split(CHARACTERS);
  if (parts.length === 1) return convert(text);
  const phonemes = await Promise.all(parts.map(async (part, i) => {
    if (i % 2 === 0) {
      const rest = part.replace(i ? OWNERSHIP : /^$/, '').trim();
      return rest && convert(rest);
    }
    const sounds = /\p{Script=Han}/u.test(part) ? chineseToPhonemes(part) : kanaToPhonemes(toHiragana(part));
    return OWNERSHIP.test(parts[i + 1]) ? `${sounds}z` : sounds;
  }));
  return phonemes.filter(Boolean).join(' ').replace(/ (?=[,.!?:;”)])/g, '');
}

// Loads for `language` must have finished; see kokoro-worker.js.
export async function toPhonemes(text, language) {
  if (language === 'z') return withEnglish(text, chineseToPhonemes);
  if (language === 'j') return withEnglish(text.normalize('NFKC'), japaneseToPhonemes);
  return withCharacters(text, (part) => espeakToPhonemes(part, LANGUAGES[language].espeak));
}
