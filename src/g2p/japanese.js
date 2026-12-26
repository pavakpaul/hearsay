// Japanese: a dictionary gives each word's reading, which maps to sounds. The
// mapping follows misaki (https://github.com/hexgrad/misaki), which adapted
// https://github.com/polm/cutlet (MIT).
import DynamicDictionaries from '@sglkc/kuromoji/src/dict/DynamicDictionaries.js';
import Tokenizer from '@sglkc/kuromoji/src/Tokenizer.js';

const KANA = new Map(
  `
  ぁa あa ぃi いi ぅɯ うɯ ぇe えe ぉo おo かka がɡa きkʲi ぎɡʲi くkɯ ぐɡɯ けke げɡe こko ごɡo さsa ざʣa しɕi じʥi すsɨ ずzɨ せse
  ぜʣe そso ぞʣo たta だda ちʨi ぢʥi つʦɨ づzɨ てte でde とto どdo なna にɲi ぬnɯ ねne のno はha ばba ぱpa ひçi びbʲi ぴpʲi
  ふɸɯ ぶbɯ ぷpɯ へhe べbe ぺpe ほho ぼbo ぽpo まma みmʲi むmɯ めme もmo ゃja やja ゅjɯ ゆjɯ ょjo よjo らɾa りɾʲi るɾɯ れɾe
  ろɾo ゎβa わβa ゐi ゑe をo ゔvɯ ゕka ゖke ヷva ヸvʲi ヹve ヺvo いぇje うぃβi うぇβe うぉβo きぇkʲe きゃkʲa きゅkʲɨ きょkʲo ぎゃɡʲa
  ぎゅɡʲɨ ぎょɡʲo くぁkᵝa くぃkᵝi くぇkᵝe くぉkᵝo ぐぁɡᵝa ぐぃɡᵝi ぐぇɡᵝe ぐぉɡᵝo しぇɕe しゃɕa しゅɕɨ しょɕo じぇʥe じゃʥa じゅʥɨ じょʥo
  ちぇʨe ちゃʨa ちゅʨɨ ちょʨo ぢゃʥa ぢゅʥɨ ぢょʥo つぁʦa つぃʦʲi つぇʦe つぉʦo てぃtʲi てゅtʲɨ でぃdʲi でゅdʲɨ とぅtɯ どぅdɯ にぇɲe にゃɲa
  にゅɲɨ にょɲo ひぇçe ひゃça ひゅçɨ ひょço びゃbʲa びゅbʲɨ びょbʲo ぴゃpʲa ぴゅpʲɨ ぴょpʲo ふぁɸa ふぃɸʲi ふぇɸe ふぉɸo ふゅɸʲɨ ふょɸʲo
  みゃmʲa みゅmʲɨ みょmʲo りゃɾʲa りゅɾʲɨ りょɾʲo ゔぁva ゔぃvʲi ゔぇve ゔぉvo ゔゅbʲɨ ゔょbʲo
`
    .trim()
    .split(/\s+/)
    .map((entry) => entry.match(/^([\u3040-\u30FF]+)(.*)$/).slice(1)),
);

const PUNCTUATION = {
  '。': '. ', '、': ', ', '「': ' “', '」': '” ', '『': ' “', '』': '” ', '《': ' “', '》': '” ', '【': ' “', '】': '” ',
  '«': ' “', '»': '” ', '・': ' ', '〜': '—', '~': '—', ',': ', ', '.': '. ', '!': '! ', '?': '? ', ':': ': ', ';': '; ',
  '(': ' (', ')': ') ', '…': '… ', '—': '—', '“': ' “', '”': '” ',
};

let tokenizer;

// `read` returns the decompressed bytes of a dictionary file.
export async function loadJapanese(read) {
  const files = async (type, names) =>
    (await Promise.all(names.map((name) => read(`${name}.dat.gz`)))).map((buffer) => new type(buffer));
  const dictionaries = new DynamicDictionaries();
  dictionaries.loadTrie(...(await files(Int32Array, ['base', 'check'])));
  dictionaries.loadTokenInfoDictionaries(...(await files(Uint8Array, ['tid', 'tid_pos', 'tid_map'])));
  dictionaries.loadConnectionCosts(...(await files(Int16Array, ['cc'])));
  dictionaries.loadUnknownDictionaries(
    ...(await files(Uint8Array, ['unk', 'unk_pos', 'unk_map', 'unk_char'])),
    ...(await files(Uint32Array, ['unk_compat'])),
    ...(await files(Uint8Array, ['unk_invoke'])),
  );
  tokenizer = new Tokenizer(dictionaries);
}

const DIGITS = '〇一二三四五六七八九';

function toKanjiNumber(digits) {
  const plain = [...digits].map((d) => DIGITS[d]).join('');
  if (/^0\d/.test(digits) || digits.length > 16 || Number(digits) === 0) return plain;
  const groups = digits.padStart(Math.ceil(digits.length / 4) * 4, '0').match(/\d{4}/g);
  return groups
    .map((group, i) => {
      const part = [...group]
        .map((d, place) => (d === '0' ? '' : (d === '1' && place < 3 ? '' : DIGITS[d]) + ['千', '百', '十', ''][place]))
        .join('');
      return part && part + ['', '万', '億', '兆'][groups.length - 1 - i];
    })
    .join('');
}

const NUMERALS = {
  〇: 'ぜろ', 零: 'ぜろ', 一: 'いち', 二: 'に', 三: 'さん', 四: 'よん', 五: 'ご', 六: 'ろく', 七: 'なな', 八: 'はち', 九: 'きゅー',
  十: 'じゅー', 百: 'ひゃく', 千: 'せん', 万: 'まん', 億: 'おく', 兆: 'ちょー',
  三百: 'さんびゃく', 六百: 'ろっぴゃく', 八百: 'はっぴゃく', 三千: 'さんぜん', 八千: 'はっせん', 一千: 'いっせん', 一兆: 'いっちょー',
};

// Days of the month, and numbers of days, with readings of their own.
const DAYS = {
  2: 'ふつか', 3: 'みっか', 4: 'よっか', 5: 'いつか', 6: 'むいか', 7: 'なのか', 8: 'ようか', 9: 'ここのか', 10: 'とおか',
  14: '十よっか', 20: 'はつか', 24: '二十よっか',
};

// ふん becomes ぷん after some numbers, which change along with it.
const MINUTES = { 0: 'じゅっぷん', 1: 'いっぷん', 2: 'にふん', 3: 'さんぷん', 4: 'よんぷん', 6: 'ろっぷん', 8: 'はっぷん', 9: 'きゅうふん' };

function readMinutes(text, digits) {
  const ending = MINUTES[digits.at(-1)];
  if (!ending || Number(digits) === 0) return text;
  const tens = digits.length > 1 ? Number(digits[0]) : 0;
  return (tens > 1 ? DIGITS[tens] : '') + (tens && !digits.endsWith('0') ? '十' : '') + ending;
}

function readNumber(kanji, next) {
  const kana = kanji.replace(/[三六八]百|[一三八]千|一兆|./gu, (part) => NUMERALS[part]);
  // Months and hours use other readings: しがつ, くじ.
  if (/^月/.test(next)) return kana.replace(/よん$/, 'し').replace(/なな$/, 'しち').replace(/きゅー$/, 'く');
  if (/^時/.test(next)) return kana.replace(/よん$/, 'よ').replace(/なな$/, 'しち').replace(/きゅー$/, 'く');
  return kana;
}

export const toHiragana = (text) => text.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

export function kanaToPhonemes(kana) {
  let out = '';
  for (let i = 0; i < kana.length; i++) {
    const char = kana[i];
    const pair = KANA.get(char + kana[i + 1]);
    if (pair) {
      out += pair;
      i++;
    } else if (/[ゃゅょぁぃぅぇぉ]/.test(kana[i + 1] ?? '') && KANA.has(char)) {
      out += KANA.get(char).slice(0, -1) + KANA.get(kana[++i]);
    } else if (char === 'ー') out += 'ː';
    else if (char === 'っ') out += 'ʔ';
    else if (char === 'ん') {
      const next = KANA.get(kana.slice(i + 1, i + 3)) ?? KANA.get(kana[i + 1]) ?? '';
      if (/^[mpb]/.test(next)) out += 'm';
      else if (/^[kɡ]/.test(next)) out += 'ŋ';
      else if (/^[ɲʨʥ]/.test(next)) out += 'ɲ';
      else if (/^[ntdɾz]/.test(next)) out += 'n';
      else out += 'ɴ';
    } else out += KANA.get(char) ?? '';
  }
  return out;
}

export function japaneseToPhonemes(text) {
  const normal = text
    .normalize('NFKC')
    .replace(/(?<=\d),(?=\d{3})/g, '')
    .replace(/(?<=\d)\s*[〜~](?=\s*\d)/g, 'から')
    .replace(/(?<=月\s*)1日(?!間)/g, 'ついたち')
    .replace(/(?<![\d.])(?:[2-9]|10|14|20|24)日/g, (day) => DAYS[parseInt(day, 10)])
    .replace(/(?<![\d.])([1-5]?\d)分(?!の)/g, readMinutes)
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => `${toKanjiNumber(a)}点${[...b].map((d) => DIGITS[d]).join('')}`)
    .replace(/\d+/g, toKanjiNumber)
    .replace(/%/g, 'パーセント');
  let out = '';
  // Punctuation is handled here, because the dictionary reads some marks aloud.
  for (const part of normal.split(/([^\p{L}\p{N}\p{M}ー々]+)/u)) {
    if (/^[^\p{L}\p{N}\p{M}ー々]/u.test(part)) {
      out += [...part].map((mark) => PUNCTUATION[mark] ?? ' ').join('');
      continue;
    }
    const tokens = part ? tokenizer.tokenize(part) : [];
    const words = [];
    for (let i = 0; i < tokens.length; i++) {
      let numeral = '';
      while (tokens[i] && (tokens[i].pos_detail_1 === '数' || tokens[i].surface_form === '〇') && [...tokens[i].surface_form].every((c) => NUMERALS[c])) {
        numeral += tokens[i++].surface_form;
      }
      if (numeral) words.push(readNumber(numeral, tokens[i]?.surface_form ?? ''));
      if (!tokens[i]) break;
      const { pronunciation, reading, surface_form: surface, pos } = tokens[i];
      const kana = toHiragana([pronunciation, reading, surface].find((k) => k && k !== '*'));
      // Verb endings belong to the word before them.
      if (words.length && pos === '助動詞' && surface === 'う') words.push(`${words.pop()}ー`);
      else if (words.length && /^助/.test(pos) && /^[たてで]$/.test(surface) && /^動詞|^助動詞/.test(tokens[i - 1]?.pos)) {
        words.push(words.pop() + kana);
      } else words.push(kana);
    }
    out += `${words.map(kanaToPhonemes).filter(Boolean).join(' ')} `;
  }
  // A small っ joins the word it leads into, and is silent at the end.
  return out
    .replace(/ʔ (?=\p{L})/gu, 'ʔ')
    .replace(/ʔ(?!\p{L})/gu, '')
    .replace(/ (?=ː)/g, '')
    .replace(/(?<=i)i|(?<=ɨ)ɯ/g, 'ː')
    .replace(/\s+/g, ' ')
    .replace(/ (?=[,.!?:;”)…])/g, '')
    .trim();
}
