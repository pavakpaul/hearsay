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

// The voice to use for a detected locale such as "zh-CN", or undefined to keep
// the chosen one. British and American English both count as English.
export function languageFor(locale, preferred) {
  const base = locale.split('-')[0];
  if (LANGUAGES[preferred].locale === base) return preferred;
  return Object.keys(LANGUAGES).find((id) => LANGUAGES[id].locale === base);
}
