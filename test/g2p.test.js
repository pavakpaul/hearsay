// Expected phonemes were checked against Kokoro's own Python code.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { numbersToChinese, syllableToPhonemes } from '../src/g2p/chinese.js';
import { loadEspeak } from '../src/g2p/espeak.js';
import { toPhonemes, withCharacters } from '../src/g2p/index.js';
import { loadJapanese } from '../src/g2p/japanese.js';
import { chunkText } from '../src/lib/text.js';
import { isReadable, languageOf, LANGUAGES, latinPart, planLanguages } from '../src/lib/languages.js';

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
    '2〇〇': 'ɲiʣeɾoʣeɾo',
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

const plan = (text, language = 'a', detected, voices = {}) => planLanguages(text, { language, voices }, detected);
const read = (text, ...rest) => languageOf(text, plan(text, ...rest));

test('the writing system decides the language, even for short or mixed text', () => {
  const texts = {
    你好: 'z', 重庆的音乐: 'z', 臺灣的天氣很熱: 'z', '我用iPhone打开Google Chrome，然后安装了Hearsay extension。': 'z',
    '東京五輪の開会式': 'j', '鮮の味很好，我们都喜欢。': 'z', '日本語です': 'j', 'これはペンです': 'j', 'नमस्ते': 'h', 'Read aloud': 'a',
    'The word 你好 (nǐ hǎo) means hello in Chinese.': 'a', '2024': undefined,
  };
  for (const [text, expected] of Object.entries(texts)) assert.equal(read(text), expected, text);
  assert.equal(read('Read aloud', 'z'), 'a', 'English after choosing Chinese');
  assert.equal(read('Read aloud', 'z', undefined, { b: 'bf_emma' }), 'b', 'the English voice that was saved');
  assert.equal(read('東京都庁', 'j'), 'j', 'characters alone, after choosing Japanese');
  assert.equal(read('我们去公园', 'j'), 'z');
  assert.equal(latinPart('你好 hello, 世界 world'), 'hello world');
});

test("the browser's guess decides between Latin-script languages", () => {
  const guess = (locale, reliable = false, percentage = 100) => ({ locale, reliable, percentage });
  assert.equal(read('Hola, ¿cómo estás?', 'a', guess('es')), 'e');
  assert.equal(read('Restaurant', 'a', guess('fr')), 'a', 'too short to trust');
  assert.equal(read('Read this now', 'b', guess('en')), 'b');
  assert.equal(read('Read this now', 'f', guess('en')), 'a');
  assert.equal(read('Das ist ein Satz', 'a', guess('de', true)), 'a', 'unsupported');
});

test('a mixed selection switches language between sentences', () => {
  const text = 'An English paragraph.\n今天天气很好。我们去公园吧。And back to English. 2024.';
  const chunks = chunkText(text, (part) => languageOf(part, plan(text)));
  assert.deepEqual(chunks.map((c) => [c.language, c.startsParagraph]), [['a', true], ['z', true], ['a', false]]);
  const japanese = '東京。日本の首都です。';
  assert.equal(languageOf('東京。', plan(japanese)), 'j', 'characters alone, in a Japanese text');
});

test('a Chinese sentence next to Japanese ones stays Chinese', () => {
  const text = '我们今天去公园散步。日本の首都は東京です。明日は雨です。';
  assert.equal(languageOf('我们今天去公园散步。', plan(text)), 'z');
});

test('only text in a writing system that Kokoro knows is readable', () => {
  for (const text of ['Hi', '你好', 'नमस्ते', 'カ', '2024', '안녕 hello']) assert.ok(isReadable(text), text);
  for (const text of ['안녕하세요', 'Привет', 'مرحبا']) assert.ok(!isReadable(text), text);
});

test('fullwidth digits and days of the month', async () => {
  assert.equal(await toPhonemes('Hay ２０ casas', 'e'), await toPhonemes('Hay 20 casas', 'e'));
  assert.equal(await toPhonemes('4月1日', 'j'), 'ɕiɡaʦɨ ʦɨitaʨi');
  for (const [minutes, kana] of [['1分', 'いっぷん'], ['13分', 'じゅうさんぷん'], ['20分', 'にじゅっぷん'], ['5分', 'ごふん'], ['2分', 'にふん'], ['9分', 'きゅうふん']]) {
    const sounds = async (text) => (await toPhonemes(text, 'j')).replaceAll(' ', '');
    assert.equal(await sounds(minutes), await sounds(kana), minutes);
  }
  assert.equal(await toPhonemes('2日', 'j'), await toPhonemes('ふつか', 'j'));
});

test('traditional Chinese is read like simplified', async () => {
  const pairs = { 銀行: '银行', 市長: '市长', 還是: '还是', 為了: '为了', 重慶: '重庆', 音樂: '音乐', 看著: '看着', 著名: '著名', 乾淨: '干净', 什麼: '什么', 瞭解: '了解', 看著書: '看着书' };
  assert.match(await toPhonemes('你在幹嘛', 'z'), /ka↘n/);
  assert.match(await toPhonemes('理髮店', 'z'), /fa↘/);
  for (const [from, to] of Object.entries(pairs)) assert.equal(await toPhonemes(from, 'z'), await toPhonemes(to, 'z'), from);
});

test('Chinese and Japanese words in other languages are read, not named', async () => {
  const convert = async (text) => `<${text}>`;
  assert.equal(await withCharacters('Plain text.', convert), '<Plain text.>');
  assert.equal(await withCharacters('Say 你好 now.', convert), `<Say> ${await toPhonemes('你好', 'z')} <now.>`);
  assert.equal(await withCharacters('Say ラーメン.', convert), '<Say> ɾaːmeɴ <.>');
  assert.equal(await withCharacters("北京's air", convert), `${await toPhonemes('北京', 'z')}z <air>`);
  assert.match(await toPhonemes('Dice 你好.', 'e'), /ni↓xau↓\.$/);
});
