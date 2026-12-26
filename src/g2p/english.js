// English words inside Chinese or Japanese text.
import { phonemize } from 'phonemizer';

const REPLACE = { ʲ: 'j', r: 'ɹ', x: 'k', ɬ: 'l' };

export async function englishToPhonemes(text) {
  const phonemes = (await phonemize(text, 'en-us')).join(' ');
  return phonemes.replace(/[ʲrxɬ]/g, (c) => REPLACE[c]).trim();
}

const LATIN = /[A-Za-z\u00C0-\u024F][A-Za-z\u00C0-\u024F'’ -]*/g;

// Converts Latin words with englishToPhonemes and the rest with `convert`.
export async function withEnglish(text, convert) {
  let out = '';
  let last = 0;
  for (const { 0: words, index } of text.matchAll(LATIN)) {
    out += `${convert(text.slice(last, index))} ${await englishToPhonemes(words)} `;
    last = index + words.length;
  }
  return (out + convert(text.slice(last))).replace(/\s+/g, ' ').replace(/ (?=[,.!?:;”)])/g, '').trim();
}
