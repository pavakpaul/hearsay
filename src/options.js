import { listVoices } from './engines/openai.js';
import { LANGUAGES, voiceName } from './lib/languages.js';
import { listen, send } from './lib/messages.js';
import { hasAccess, keepAccess, requestAccess } from './lib/platform.js';
import {
  KOKORO_MODES, loadSettings, normalizeBaseUrl, originPattern, PROVIDERS, saveSettings, voiceFor,
} from './lib/settings.js';

const FIELDS = ['baseUrl', 'apiKey', 'model'];
const hasLanguages = (id) => id === 'browser' || id === 'kokoro';

const $ = (id) => document.getElementById(id);
const provider = () => $('form').elements.provider.value;
const settings = await loadSettings();
let busy = false;
// The server that each source's API key belongs to, unless it was just typed.
const keyOrigins = {};
for (const id of Object.keys(PROVIDERS)) {
  if (settings[id].apiKey) keyOrigins[id] = originOf(settings[id].baseUrl);
}
let keyNote; // says that the key was cleared, until something is done about it
let testing = false; // whether the player's state is about our test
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
  // What is being saved mustn't change meanwhile.
  for (const element of $('form').elements) element.disabled = busy;
}

function originOf(address) {
  try {
    return new URL(normalizeBaseUrl(address)).origin;
  } catch {
    return undefined;
  }
}

function showProvider() {
  keyNote = undefined;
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
  if (keyNote) {
    const note = keyNote;
    keyNote = undefined; // so that trying again goes on without a key
    throw new Error(`${note} Enter a new one, or continue without.`);
  }
  if (id === 'openai' && !config.apiKey) throw new Error('Enter your OpenAI API key.');
  $('baseUrl').value = config.baseUrl;
  const origins = [originPattern(config.baseUrl)];
  if (!(await requestAccess(origins))) {
    throw new Error(`Hearsay needs permission to contact ${new URL(config.baseUrl).host}.`);
  }
  if (config.apiKey) keyOrigins[id] = new URL(config.baseUrl).origin;
  return config;
}

async function run(task) {
  const focused = document.activeElement;
  testing = false;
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
    if (document.activeElement === document.body) focused.focus();
  }
}

$('form').oninput = (event) => {
  if (event.target.id === 'apiKey') keyOrigins[provider()] = keyNote = undefined;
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
      // Saved first: if this page is closed now, no text may go to the old server.
      await saveSettings({ provider: id, browser: settings.browser });
      await send('player', 'leaveServer', {});
      await send('background', 'ensurePlayer');
      // Asks the player directly, as Chrome stops background work after 5 minutes.
      if (!(await send('player', 'prepare', { mode, language }))) throw new Error('The download was interrupted. Try again.');
      settings.modelReady[mode] = true;
      settings.languageReady[language] = true;
    } else {
      if (!settings[id].model) throw new Error('Enter a model.');
      if (!hasLanguages(id) && !settings[id].voice) throw new Error('Enter a voice.');
      await connect(id);
    }
    await saveSettings({ provider: id, [id]: settings[id], wakeDelay: Number($('wakeDelay').value) });
    await send('player', 'leaveServer', { baseUrl: settings[id].baseUrl });
    await keepAccess(id === 'browser' ? [] : [originPattern(settings[id].baseUrl)]);
    testing = true;
    $('progress').hidden = true;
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
    if (testing && state.status === 'playing') status('Saved. Playing.');
    if (testing && state.status === 'idle' && !busy) status('Saved. You can now select text on any page and read it aloud.');
    if (state.status === 'error') status(state.error, true);
  },
  progress({ done, total }) {
    if (!busy || testing) return; // more workers may be starting for the test
    $('progress').hidden = false;
    $('progress').value = done / total;
    if (done >= total) status('Starting the model…');
  },
});

// A key is only for the server it was used with. Another port is another server,
// but moving from http to https is fine.
function isKeyFor(origin) {
  const keyOrigin = keyOrigins[provider()];
  return !keyOrigin || origin === keyOrigin || origin === keyOrigin.replace(/^http:/, 'https:');
}

$('baseUrl').onchange = () => {
  const origin = originOf($('baseUrl').value);
  if (!origin) return;
  serverVoices = [];
  if ($('apiKey').value && !isKeyFor(origin)) {
    $('apiKey').value = '';
    keyOrigins[provider()] = undefined;
    keyNote = 'The API key was cleared, because it belongs to the previous server.';
    status(keyNote);
  }
  keepEdits();
  showVoices();
};

$('language').append(...Object.entries(LANGUAGES).map(([id, { name }]) => new Option(name, id)));
$('wakeDelay').value = settings.wakeDelay;
$('form').elements.provider.value = settings.provider;

const gpu = await hasGpu();
$('mode').options[0].disabled = !gpu;
$('mode').value = settings.browser.mode || 'gpu';
if ($('mode').value === 'gpu' && !gpu) $('mode').value = 'cpu';
$('gpu-note').textContent = gpu
  ? 'The graphics card is usually fastest. If it sounds wrong or fails, use the processor.'
  : __FIREFOX__ && !navigator.gpu
    ? 'Firefox has graphics card access (WebGPU) turned off. To turn it on, open about:config, set dom.webgpu.enabled to true, and reload this page.'
    : 'No supported graphics card was found. The full model is faster than the compact one.';
settings.browser.mode = $('mode').value;
showProvider();
$('form').hidden = false;

// Reading opens this page when something is missing; say what.
const current = settings[settings.provider];
if (current.baseUrl && !(await hasAccess([originPattern(current.baseUrl)]))) {
  status(`Hearsay needs permission to contact ${new URL(current.baseUrl).host}. Choose Save and test to allow it.`, true);
}
