import { listVoices } from './engines/openai.js';
import { KOKORO_VOICES, voiceName } from './lib/kokoro-voices.js';
import { listen, send } from './lib/messages.js';
import { KOKORO_MODES, loadSettings, normalizeBaseUrl, originPattern, PROVIDERS, saveSettings } from './lib/settings.js';

const SAMPLE = 'Hello! This is how your pages will sound.';
const FIELDS = ['baseUrl', 'apiKey', 'model', 'voice'];

const $ = (id) => document.getElementById(id);
const provider = () => $('form').elements.provider.value;
const settings = await loadSettings();
let busy = false;

function status(text, isError = false) {
  $('status').textContent = text;
  $('status').className = isError ? 'error' : 'muted';
}

// The GPU and CPU modes share a file, so either download serves both.
const downloaded = (mode) =>
  Object.keys(settings.modelReady).some((ready) => KOKORO_MODES[ready].dtype === KOKORO_MODES[mode].dtype);

async function hasGpu() {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  return Boolean(adapter && !adapter.info?.isFallbackAdapter);
}

function render() {
  const id = provider();
  const local = id === 'browser';
  $('browser-fields').hidden = !local;
  $('server-fields').hidden = local;
  $('load-voices').hidden = local || id === 'openai';
  $('key-optional').hidden = id === 'openai';
  const needsDownload = local && !downloaded($('mode').value);
  $('save').textContent = needsDownload ? `Download model (${KOKORO_MODES[$('mode').value].size}) and test` : 'Save and test';
  $('save').disabled = $('load-voices').disabled = busy;
}

function showProvider() {
  const id = provider();
  if (id !== 'browser') {
    for (const field of FIELDS) $(field).value = settings[id][field];
    $('voices').replaceChildren(...(PROVIDERS[id].voices ?? []).map((voice) => new Option(voice, voice)));
  }
  status('');
  render();
}

// Keeps edits when switching between sources; stored only on save.
function keepEdits() {
  const id = provider();
  if (id === 'browser') settings.browser = { voice: $('browser-voice').value, mode: $('mode').value };
  else settings[id] = Object.fromEntries(FIELDS.map((field) => [field, $(field).value.trim()]));
}

// Must be called straight from a click, or the browser refuses to ask.
async function connect(id) {
  const config = settings[id];
  config.baseUrl = normalizeBaseUrl(config.baseUrl);
  $('baseUrl').value = config.baseUrl;
  const origins = [originPattern(config.baseUrl)];
  if (!(await chrome.permissions.request({ origins }))) {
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
      const { mode } = settings.browser;
      status(downloaded(mode) ? 'Loading the model…' : 'Downloading the model. This happens only once.');
      await send('background', 'prepare', { mode });
      settings.modelReady[mode] = true;
    } else {
      const config = await connect(id);
      if (!config.model || !config.voice) throw new Error('Enter a model and a voice.');
      if (id === 'openai' && !config.apiKey) throw new Error('Enter your OpenAI API key.');
    }
    await saveSettings({ provider: id, [id]: settings[id], wakeDelay: Number($('wakeDelay').value) });
    status('Saved. Generating a test…');
    await send('background', 'read', { text: SAMPLE });
  });
};

$('load-voices').onclick = () =>
  run(async () => {
    const id = provider();
    keepEdits();
    const voices = await listVoices(await connect(id));
    $('voices').replaceChildren(...voices.map((voice) => new Option(voice, voice)));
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

for (const [group, voices] of Object.entries(KOKORO_VOICES)) {
  const element = document.createElement('optgroup');
  element.label = group;
  element.append(...voices.map((id) => new Option(voiceName(id), id)));
  $('browser-voice').append(element);
}
$('browser-voice').value = settings.browser.voice;
$('wakeDelay').value = settings.wakeDelay;
$('form').elements.provider.value = settings.provider;

const gpu = await hasGpu();
$('mode').options[0].disabled = !gpu;
$('mode').value = settings.browser.mode || (gpu ? 'gpu' : 'cpu');
$('gpu-note').textContent = gpu
  ? 'The graphics card is usually fastest. If it sounds wrong or fails, use the processor.'
  : 'No supported graphics card was found. The full model is about twice as fast as the compact one.';
settings.browser.mode = $('mode').value;
showProvider();
