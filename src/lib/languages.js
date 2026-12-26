// Languages Kokoro speaks, keyed by the first letter of its voice names.
// Voices are listed best first. `locale` is matched against detected languages.
const voices = (prefix, names) => names.split(' ').map((name) => prefix + name);

export const LANGUAGES = {
  a: {
    name: 'English (American)', locale: 'en', sample: 'Hello! This is how your pages will sound.',
    voices: [
      ...voices('af_', 'heart bella nicole aoede kore sarah alloy nova sky jessica river'),
      ...voices('am_', 'fenrir michael puck echo eric liam onyx santa adam'),
    ],
  },
  b: {
    name: 'English (British)', locale: 'en', sample: 'Hello! This is how your pages will sound.',
    voices: [...voices('bf_', 'emma isabella alice lily'), ...voices('bm_', 'fable george lewis daniel')],
  },
  z: {
    name: 'Chinese (Mandarin)', locale: 'zh', sample: '你好！网页朗读的声音就是这样的。',
    voices: [...voices('zf_', 'xiaoxiao xiaobei xiaoni xiaoyi'), ...voices('zm_', 'yunxi yunjian yunxia yunyang')],
  },
  f: {
    name: 'French', locale: 'fr', espeak: 'fr', sample: 'Bonjour ! Voici comment vos pages seront lues.',
    voices: voices('ff_', 'siwis'),
  },
  h: {
    name: 'Hindi', locale: 'hi', espeak: 'hi', sample: 'नमस्ते! आपके पेज इस आवाज़ में सुनाई देंगे।',
    voices: [...voices('hf_', 'alpha beta'), ...voices('hm_', 'omega psi')],
  },
  i: {
    name: 'Italian', locale: 'it', espeak: 'it', sample: 'Ciao! Ecco come suoneranno le tue pagine.',
    voices: [...voices('if_', 'sara'), ...voices('im_', 'nicola')],
  },
  j: {
    name: 'Japanese', locale: 'ja', download: '18 MB', sample: 'こんにちは。ページはこのように読み上げられます。',
    voices: [...voices('jf_', 'alpha gongitsune nezumi tebukuro'), ...voices('jm_', 'kumo')],
  },
  p: {
    name: 'Portuguese (Brazilian)', locale: 'pt', espeak: 'pt-br', sample: 'Olá! É assim que as suas páginas vão soar.',
    voices: [...voices('pf_', 'dora'), ...voices('pm_', 'alex santa')],
  },
  e: {
    name: 'Spanish', locale: 'es', espeak: 'es', sample: '¡Hola! Así sonarán tus páginas.',
    voices: [...voices('ef_', 'dora'), ...voices('em_', 'alex santa')],
  },
};

export const voiceName = (id) => id[3].toUpperCase() + id.slice(4) + (id[1] === 'f' ? ' (female)' : ' (male)');

const count = (text, pattern) => text.match(pattern)?.length ?? 0;
const HAN = /\p{Script=Han}/gu;
const KANA_ANY = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const DEVANAGARI = /\p{Script=Devanagari}+/gu;
const LATIN_WORDS = /\p{Script=Latin}[\p{Script=Latin}\p{M}'’-]*/gu;

// Characters and words that Japanese doesn't use.
const CHINESE_ONLY = /[们們这這吗嗎呢吧么麼沒你您她很啊气东车长门问见语说话谁给让对时间个动发现开关头买卖读钱银铁难饭馆爱听华业过还进远边]|的[是人时時]/u;

// Chinese text may quote a little Japanese or use の for decoration, so one kana
// is only enough in something short, such as a headline.
const isJapanese = (text) =>
  count(text, KANA) > count(text, HAN) / 5 || (KANA_ANY.test(text) && count(text, HAN) < 20 && !CHINESE_ONLY.test(text));

// Whether Kokoro speaks any of the text, or it has nothing but symbols.
export const isReadable = (text) =>
  /[\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Devanagari}]/u.test(text) || !/\p{L}/u.test(text);

// Decides how to read a text that may mix languages. The writing system settles
// most of it; `detected` ({ locale, reliable, percentage }) is the browser's
// guess for the Latin-script part, which is often wrong for short texts.
export function planLanguages(text, { language, voices }, detected) {
  const english = voices.a || !voices.b ? 'a' : 'b';
  let latin = 'zjh'.includes(language) ? english : language;
  const words = count(text, LATIN_WORDS);
  if (detected && (detected.reliable || (detected.percentage > 90 && words >= 3))) {
    const base = detected.locale.split('-')[0];
    if (base === 'en') latin = LANGUAGES[latin].locale === 'en' ? latin : english;
    else latin = Object.keys(LANGUAGES).find((id) => 'fipe'.includes(id) && LANGUAGES[id].locale === base) ?? latin;
  }
  // Characters alone can be either, so there the chosen language counts.
  const japanese = isJapanese(text) || (language === 'j' && !CHINESE_ONLY.test(text));
  return { latin, han: japanese ? 'j' : 'z' };
}

export const latinPart = (text) => (text.match(LATIN_WORDS) ?? []).join(' ');

// The language of one sentence, or undefined if it has no words, e.g. "2024."
export function languageOf(text, { latin, han }) {
  const words = count(text, LATIN_WORDS);
  const characters = count(text, HAN) + count(text, KANA);
  const hindi = count(text, DEVANAGARI);
  if (!words && !characters && !hindi) return undefined;
  if (hindi > words && hindi > characters) return 'h';
  // A Chinese or Japanese word is about two characters, so ties go to those.
  if (characters < words) return latin;
  if (count(text, KANA)) return isJapanese(text) ? 'j' : han;
  return CHINESE_ONLY.test(text) ? 'z' : han;
}
