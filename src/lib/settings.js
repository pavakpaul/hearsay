import { LANGUAGES } from './languages.js';

export const PROVIDERS = {
  browser: { label: 'In this browser' },
  kokoro: { label: 'Kokoro server', defaults: { baseUrl: '', apiKey: '', model: 'kokoro', voice: 'af_heart' } },
  openai: {
    label: 'OpenAI',
    defaults: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini-tts', voice: 'alloy' },
    voices: ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'],
  },
  custom: { label: 'Other server', defaults: { baseUrl: '', apiKey: '', model: 'tts-1', voice: 'alloy' } },
};

// Ways to run Kokoro in the browser. On processors the full model is about
// twice as fast as the compact one, which only saves download size.
export const KOKORO_MODES = {
  gpu: { dtype: 'fp32', device: 'webgpu', size: '326 MB' },
  cpu: { dtype: 'fp32', device: 'wasm', size: '326 MB' },
  compact: { dtype: 'q8', device: 'wasm', size: '92 MB' },
};

const DEFAULTS = {
  provider: 'browser',
  speed: 1,
  wakeDelay: 0, // seconds to hold the audio output open before speaking; 0 is off
  browser: {
    mode: '',
    language: 'a',
    voices: {}, // the chosen voice of each language, by its key in LANGUAGES
    matchLanguage: true, // switch language to suit the text
  },
  modelReady: {}, // which modes have been downloaded and started, e.g. { cpu: true }
  languageReady: {}, // languages whose extra download is done, e.g. { j: true }
};

export async function loadSettings() {
  const saved = await chrome.storage.local.get(null);
  const settings = { ...DEFAULTS, ...saved, browser: { ...DEFAULTS.browser, ...saved.browser } };
  const { voice } = settings.browser; // version 0.1.0 had a single English voice
  if (voice) {
    settings.browser = { ...settings.browser, language: voice[0], voices: { [voice[0]]: voice } };
    delete settings.browser.voice;
  }
  for (const [id, { defaults }] of Object.entries(PROVIDERS)) {
    if (defaults) settings[id] = { ...defaults, ...saved[id] };
  }
  return settings;
}

export const saveSettings = (patch) => chrome.storage.local.set(patch);

export const voiceFor = ({ voices }, language) => voices[language] ?? LANGUAGES[language].voices[0];

// Accepts what people paste (a web UI link, the full endpoint) and returns the
// API base, e.g. http://host:8880/web/ -> http://host:8880/v1
export function normalizeBaseUrl(input) {
  let text = input.trim();
  if (!text) throw new Error('Enter the server address.');
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('That server address is not valid.');
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('The address must start with http:// or https://.');
  let path = url.pathname.replace(/\/+$/, '').replace(/\/audio\/speech$/, '').replace(/\/(web|docs)$/, '');
  if (!/\/v\d+$/.test(path)) path += '/v1';
  return url.origin + path;
}

// Match patterns without a port cover every port, and Firefox rejects ports.
export function originPattern(baseUrl) {
  const { protocol, hostname } = new URL(baseUrl);
  return `${protocol}//${hostname}/*`;
}
