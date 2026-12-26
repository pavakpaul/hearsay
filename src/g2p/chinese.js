// Mandarin, by way of pinyin. The transcription matches ZHG2P in
// https://github.com/hexgrad/misaki, which adapted
// https://github.com/stefantaubert/pinyin-to-ipa (MIT).
import { pinyin } from 'pinyin-pro';
import { toSimplified } from './traditional.js';

const DIGITS = '零一二三四五六七八九';
const PUNCTUATION = {
  '、': ', ', '，': ', ', '。': '. ', '．': '. ', '！': '! ', '：': ': ', '；': '; ', '？': '? ',
  '《': ' “', '》': '” ', '「': ' “', '」': '” ', '『': ' “', '』': '” ', '【': ' “', '】': '” ',
  '（': ' (', '）': ') ', '«': ' “', '»': '” ',
};

const digitByDigit = (digits) => [...digits].map((d) => DIGITS[d]).join('');

function integer(digits) {
  if (/^0\d/.test(digits) || digits.length > 16) return digitByDigit(digits);
  if (Number(digits) === 0) return '零';
  let out = '';
  const groups = digits.padStart(Math.ceil(digits.length / 4) * 4, '0').match(/\d{4}/g);
  groups.forEach((group, i) => {
    let part = '';
    [...group].forEach((d, place) => {
      if (d !== '0') part += DIGITS[d] + ['千', '百', '十', ''][place];
      else if (!part.endsWith('零')) part += '零';
    });
    part = part.replace(/零$/, '');
    if (part) out += part + ['', '万', '亿', '万亿'][groups.length - 1 - i];
    else if (out && !out.endsWith('零')) out += '零';
  });
  return out.replace(/零+/g, '零').replace(/^零|零$/g, '').replace(/^一十/, '十');
}

const number = (text) => {
  const [whole, fraction] = text.split('.');
  return integer(whole) + (fraction ? `点${digitByDigit(fraction)}` : '');
};

const N = String.raw`(\d+(?:\.\d+)?)`;

export function numbersToChinese(text) {
  return text
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d{4})(?=\s*年)/g, (_, year) => digitByDigit(year))
    .replace(/(?<!\d)(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?!\d)/g, (_, h, m, s) =>
      `${integer(String(Number(h)))}点${m === '00' ? '整' : `${integer(m)}分`}${s ? `${integer(s)}秒` : ''}`)
    .replace(/(?<![\d/])(\d+)\/(\d+)(?![\d/])/g, (_, a, b) => `${integer(b)}分之${integer(a)}`)
    .replace(/(?<=\d)\s*[-–~～](?=\s*\d)/g, '到')
    .replace(/(?<![\w)])[-−](?=\d)/g, '负')
    .replace(new RegExp(`${N}\\s*[%％]`, 'g'), (_, n) => `百分之${number(n)}`)
    .replace(new RegExp(`${N}\\s*℃`, 'g'), (_, n) => `${number(n)}摄氏度`)
    .replace(/(?<![\d.])2(?=\s*[个位只次种本张台家条件块倍天年周])/g, '两')
    .replace(/(?<![\d.])(1\d{10}|0\d{2,3}-?\d{7,8})(?!\d)/g, (n) => digitByDigit(n.replace('-', '')))
    .replace(new RegExp(N, 'g'), number);
}

const INITIALS = {
  b: 'p', c: 'ʦʰ', ch: 'ꭧʰ', d: 't', f: 'f', g: 'k', h: 'x', j: 'ʨ', k: 'kʰ', l: 'l', m: 'm', n: 'n',
  p: 'pʰ', q: 'ʨʰ', r: 'ɻ', s: 's', sh: 'ʂ', t: 'tʰ', x: 'ɕ', z: 'ʦ', zh: 'ꭧ',
};

// 0 marks where the tone goes.
const FINALS = {
  a: 'a0', ai: 'ai0', an: 'a0n', ang: 'a0ŋ', ao: 'au0', e: 'ɤ0', ei: 'ei0', en: 'ə0n', eng: 'ə0ŋ', i: 'i0',
  ia: 'ja0', ian: 'jɛ0n', iang: 'ja0ŋ', iao: 'jau0', ie: 'je0', in: 'i0n', iu: 'jou0', ing: 'i0ŋ', iong: 'jʊ0ŋ',
  ong: 'ʊ0ŋ', ou: 'ou0', u: 'u0', ui: 'wei0', ua: 'wa0', uai: 'wai0', uan: 'wa0n', un: 'wə0n', uang: 'wa0ŋ',
  ueng: 'wə0ŋ', uo: 'wo0', o: 'wo0', v: 'y0', ve: 'ɥe0', van: 'ɥɛ0n', vn: 'y0n',
};

const WHOLE = { er: 'ɚ0', o: 'ɔ0', yo: 'jɔ0', ê: 'ɛ0', m: 'm0', n: 'n0', ng: 'ŋ0', hm: 'hm0', hng: 'hŋ0' };
const TONES = ['', '→', '↗', '↓', '↘', ''];

export function syllableToPhonemes(syllable) {
  const [, letters, tone = '0'] = syllable.replace(/ü/g, 'v').match(/^(\D+)(\d)?$/) ?? [];
  if (!letters) return '';
  const done = (ipa) => ipa.replace('0', TONES[tone]);
  if (WHOLE[letters]) return done(WHOLE[letters]);
  let [, initial, final] = letters.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs]?)(.*)$/);
  if (!initial) {
    // Undo the spelling rules for syllables that start with a vowel.
    final = final
      .replace(/^yu/, 'v').replace(/^yi/, 'i').replace(/^you$/, 'iu').replace(/^y/, 'i')
      .replace(/^wu/, 'u').replace(/^wei$/, 'ui').replace(/^wen$/, 'un').replace(/^w/, 'u');
  } else if (/[jqx]/.test(initial)) final = final.replace(/^u/, 'v');
  if (final === 'i' && /^(zh|ch|sh|r|z|c|s)$/.test(initial)) return done(`${INITIALS[initial]}ɨ0`);
  return FINALS[final] ? done((INITIALS[initial] ?? '') + FINALS[final]) : '';
}

const OPTIONS = { toneType: 'num', type: 'array', toneSandhi: false, v: true };
const words = new Intl.Segmenter('zh', { granularity: 'word' });

function hanToPhonemes(original) {
  const text = toSimplified(original); // the readings of words are only known for these
  const inContext = pinyin(text, OPTIONS);
  [...text].forEach((char, i) => /[们們]/.test(char) && (inContext[i] = 'men0'));
  let position = 0;
  return [...words.segment(text)]
    .map(({ segment }) => {
      // A word settles how its characters are read; a lone one needs context.
      const length = [...segment].length;
      const syllables = length > 1 ? pinyin(segment, OPTIONS) : inContext.slice(position, position + 1);
      position += length;
      return syllables.map(syllableToPhonemes).join('');
    })
    .filter(Boolean)
    .join(' ');
}

export function chineseToPhonemes(text) {
  return numbersToChinese(text.replace(/[０-９％]+/g, (wide) => wide.normalize('NFKC')))
    .replace(/[、-】，-？！（）«»．]/g, (mark) => PUNCTUATION[mark] ?? mark)
    .replace(/[\p{Script=Han}]+/gu, hanToPhonemes);
}
