import { LANGUAGES } from '../lib/languages.js';
import { chineseToPhonemes } from './chinese.js';
import { withEnglish } from './english.js';
import { espeakToPhonemes } from './espeak.js';
import { japaneseToPhonemes } from './japanese.js';

// Loads for `language` must have finished; see kokoro-worker.js.
export async function toPhonemes(text, language) {
  if (language === 'z') return withEnglish(text, chineseToPhonemes);
  if (language === 'j') return withEnglish(text.normalize('NFKC'), japaneseToPhonemes);
  return espeakToPhonemes(text, LANGUAGES[language].espeak);
}
