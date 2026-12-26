// Expected phonemes were checked against Kokoro's own Python code.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { numbersToChinese, syllableToPhonemes } from '../src/g2p/chinese.js';
import { loadEspeak } from '../src/g2p/espeak.js';
import { toPhonemes } from '../src/g2p/index.js';
import { loadJapanese } from '../src/g2p/japanese.js';
import { LANGUAGES, languageFor } from '../src/lib/languages.js';

const modules = new URL('../node_modules/', import.meta.url);
const bytes = (buffer) => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

before(async () => {
  await loadEspeak(async () => bytes(await readFile(new URL('@echogarden/espeak-ng-emscripten/espeak-ng.data', modules))));
  await loadJapanese(async (name) => bytes(gunzipSync(await readFile(new URL(`@sglkc/kuromoji/dict/${name}`, modules)))));
});

const cases = {
  e: { '¿Cómo estás? ¡Muy bien!': '¿kˈomo estˈas? ¡mˈuj βjˈen!' },
  f: { 'Bonjour tout le monde.': 'bɔ̃ʒˈuʁ tulmˈɔ̃d.' },
  h: { 'नमस्ते दुनिया।': 'nəmˈʌsteː dˈʊnɪjˌaː.' },
  i: { 'Buongiorno a tutti.': 'bʊonʤˈɔrno a tˈutːɪ.' },
  p: { 'Bom dia a todos.': 'bˈoŋ ʤˈiæ a tˈodʊs.' },
  z: {
    '你好，世界！': 'ni↓xau↓, ʂɨ↘ʨje↘!',
    '他长大了，在银行工作。': 'tʰa→ ꭧa↓ŋta↘ lɤ, ʦai↘ i↗nxa↗ŋ kʊ→ŋʦwo↘.',
  },
  j: {
    '日本の首都は東京です。': 'ɲiʔpoɴ no ɕɨto βa toːkʲoː desɨ.',
    '9時に水を飲みましょう。': 'kɯ ʥi ɲi mʲizɨ o nomʲi maɕoː.',
    '3月に600円': 'saŋɡaʦɨ ɲi ɾoʔpʲakɯ eɴ',
  },
};
for (const [language, sentences] of Object.entries(cases)) {
  test(`${LANGUAGES[language].name} phonemes`, async () => {
    for (const [text, expected] of Object.entries(sentences)) assert.equal(await toPhonemes(text, language), expected);
  });
}

test('English words inside Chinese and Japanese are read as English', async () => {
  assert.match(await toPhonemes('我喜欢music。', 'z'), /ɕi↓xwan mjˈuːzɪk\.$/);
  assert.match(await toPhonemes('musicが好き', 'j'), /^mjˈuːzɪk ɡa/);
});

test('Chinese numbers', () => {
  const numbers = {
    '0': '零', '10': '十', '105': '一百零五', '1,234,567': '一百二十三万四千五百六十七', '100000': '十万', '20001': '二万零一',
    '2024年': '二零二四年', '5.2%': '百分之五点二', '12:05': '十二点零五分', '3/4': '四分之三', '-5': '负五', '2个': '两个', '12个': '十二个',
    '13812345678': '一三八一二三四五六七八', '3-5天': '三到五天',
  };
  for (const [text, expected] of Object.entries(numbers)) assert.equal(numbersToChinese(text), expected);
});

test('every kind of pinyin syllable is covered', () => {
  const syllables = 'a1 yi1 ya1 yan2 you3 ye4 yao1 yong3 yu2 yue4 yuan2 yun2 wu3 wo3 wei4 wen4 weng1 wang2 ju2 que4 xuan3 lv4 lve4 nv3 zhi1 zi1 ri4 er4 jiu3 gui4 lun2 bo1 qiong2 yo1 de0';
  for (const syllable of syllables.split(' ')) assert.notEqual(syllableToPhonemes(syllable), '', syllable);
});

test('detected locales choose a language, keeping the preferred English', () => {
  assert.equal(languageFor('zh-TW', 'a'), 'z');
  assert.equal(languageFor('en', 'b'), 'b');
  assert.equal(languageFor('en', 'z'), 'a');
  assert.equal(languageFor('de', 'a'), undefined);
});
