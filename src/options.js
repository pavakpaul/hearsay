import { listVoices } from './engines/openai.js';
import { LANGUAGES, voiceName } from './lib/languages.js';
import { listen, send } from './lib/messages.js';
import { requestAccess } from './lib/platform.js';
import {
  KOKORO_MODES, loadSettings, normalizeBaseUrl, originPattern, PROVIDERS, saveSettings, voiceFor,
} from './lib/settings.js';

const FIELDS = ['baseUrl', 'apiKey', 'model'];
const hasLanguages = (id) => id === 'browser' || id === 'kokoro';

const $ = (id) => document.getElementById(id);
const provider = () => $('form').elements.provider.value;
const settings = await loadSettings();
let busy = false;
let serverVoices = []; // listed by the Kokoro server

function status(text, isError = false) {
  $('status').textContent = text;
  $('status').className = isError ? 'error' : 'muted';
}

// The GPU and CPU modes share a file, so either download serves both.
const downloaded = (mode) =>
  Object.keys(settings.modelReady).some((ready) => KOKORO_MODES[ready].dtype === KOKORO_MODES[mode].dtype);

function missingDownloads() {
  const { mode, language } = settings.browser;
  const { download } = LANGUAGES[language];
  const missing = [];
  if (!downloaded(mode)) missing.push(`model (${KOKORO_MODES[mode].size})`);
  if (download && !settings.languageReady[language]) missing.push(`dictionary (${download})`);
  return missing;
}

const setSuggestions = (voices) => $('voices').replaceChildren(...voices.map((voice) => new Option(voice, voice)));

// Browsers only suggest voices that match the text in the field. So it empties
// while in use, showing its value as the placeholder, to offer all of them.
const setVoice = (voice) => ($('voice').value = $('voice').placeholder = voice);
$('voice').onfocus = () => {
  $('voice').placeholder = $('voice').value;
  $('voice').value = '';
};
$('voice').onblur = () => setVoice($('voice').value.trim() || $('voice').placeholder);

// Fills in the voice for the chosen source and language.
function showVoices() {
  const id = provider();
  const config = settings[id];
  if (!hasLanguages(id)) {
    setVoice(config.voice);
    return setSuggestions(PROVIDERS[id].voices ?? []);
  }
  const { language } = config;
  $('language').value = language;
  $('matchLanguage').checked = config.matchLanguage;
  if (id === 'browser') {
    $('browser-voice').replaceChildren(...LANGUAGES[language].voices.map((v) => new Option(voiceName(v), v)));
    $('browser-voice').value = voiceFor(config, language);
  } else {
    const listed = serverVoices.filter((voice) => voice[0] === language);
    setSuggestions(listed.length ? listed : LANGUAGES[language].voices);
    setVoice(voiceFor(config, language));
  }
}

async function hasGpu() {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  return Boolean(adapter && !adapter.info?.isFallbackAdapter);
}

function render() {
  const id = provider();
  const local = id === 'browser';
  $('browser-fields').hidden = !local;
  $('server-fields').hidden = local;
  $('language-field').hidden = $('match-field').hidden = !hasLanguages(id);
  $('browser-voice-field').hidden = !local;
  $('voice-field').hidden = local;
  $('load-voices').hidden = local || id === 'openai';
  $('key-optional').hidden = id === 'openai';
  const downloads = local ? missingDownloads() : [];
  $('save').textContent = downloads.length ? `Download ${downloads.join(' and ')}, then test` : 'Save and test';
  $('save').disabled = $('load-voices').disabled = busy;
}

function showProvider() {
  const id = provider();
  if (id !== 'browser') for (const field of FIELDS) $(field).value = settings[id][field];
  showVoices();
  status('');
  render();
}

// Keeps edits when switching between sources; stored only on save.
function keepEdits() {
  const id = provider();
  const config = settings[id];
  if (id === 'browser') config.mode = $('mode').value;
  else for (const field of FIELDS) config[field] = $(field).value.trim();
  const voice = id === 'browser' ? $('browser-voice').value : $('voice').value.trim() || $('voice').placeholder;
  if (!hasLanguages(id)) {
    config.voice = voice;
    return;
  }
  config.matchLanguage = $('matchLanguage').checked;
  if (config.language !== $('language').value) {
    config.language = $('language').value;
    showVoices();
  } else config.voices[config.language] = voice;
}

// Must be called straight from a click, or the browser refuses to ask.
async function connect(id) {
  const config = settings[id];
  config.baseUrl = normalizeBaseUrl(config.baseUrl);
  $('baseUrl').value = config.baseUrl;
  const origins = [originPattern(config.baseUrl)];
  if (!(await requestAccess(origins))) {
    throw new Error(`Hearsay needs permission to contact ${new URL(config.baseUrl).host}.`);
  }
  return config;
}

async function run(task) {
  busy = true;
  render();
  try {
    await task();
  } catch (error) {
    status(error.message, true);
  } finally {
    busy = false;
    $('progress').hidden = true;
    render();
  }
}

$('form').oninput = (event) => {
  if (event.target.name === 'provider') return showProvider();
  keepEdits();
  render();
};

$('form').onsubmit = (event) => {
  event.preventDefault();
  if (busy) return;
  run(async () => {
    const id = provider();
    keepEdits();
    if (id === 'browser') {
      const { mode, language } = settings.browser;
      status(missingDownloads().length ? 'Downloading. This happens only once.' : 'Loading the model…');
      await send('background', 'prepare', { mode, language });
      settings.modelReady[mode] = true;
      settings.languageReady[language] = true;
    } else {
      const config = await connect(id);
      if (!config.model || !(config.voice || hasLanguages(id))) throw new Error('Enter a model and a voice.');
      if (id === 'openai' && !config.apiKey) throw new Error('Enter your OpenAI API key.');
    }
    await saveSettings({ provider: id, [id]: settings[id], wakeDelay: Number($('wakeDelay').value) });
    status('Saved. Generating a test…');
    const language = hasLanguages(id) ? settings[id].language : 'a';
    await send('background', 'read', { text: LANGUAGES[language].sample, language, fresh: true });
  });
};

$('load-voices').onclick = () =>
  run(async () => {
    const id = provider();
    keepEdits();
    const voices = await listVoices(await connect(id));
    if (id === 'kokoro') {
      serverVoices = voices;
      showVoices();
    } else setSuggestions(voices);
    status(voices.length ? `Found ${voices.length} voices. Pick one in the Voice field.` : 'The server listed no voices. Type a name instead.');
  });

listen('ui', {
  state({ state }) {
    if (state.status === 'playing') status('Saved. Playing.');
    if (state.status === 'idle' && !busy) status('Saved. You can now select text on any page and read it aloud.');
    if (state.status === 'error') status(state.error, true);
  },
  progress({ done, total }) {
    if (!busy) return;
    $('progress').hidden = false;
    $('progress').value = done / total;
    if (done >= total) status('Starting the model…');
  },
});

$('language').append(...Object.entries(LANGUAGES).map(([id, { name }]) => new Option(name, id)));
$('wakeDelay').value = settings.wakeDelay;
$('form').elements.provider.value = settings.provider;

const gpu = await hasGpu();
$('mode').options[0].disabled = !gpu;
$('mode').value = settings.browser.mode || (gpu ? 'gpu' : 'cpu');
$('gpu-note').textContent = gpu
  ? 'The graphics card is usually fastest. If it sounds wrong or fails, use the processor.'
  : __FIREFOX__ && !navigator.gpu
    ? 'Firefox has graphics card access (WebGPU) turned off. To turn it on, open about:config, set dom.webgpu.enabled to true, and reload this page.'
    : 'No supported graphics card was found. The full model is faster than the compact one.';
settings.browser.mode = $('mode').value;
showProvider();
