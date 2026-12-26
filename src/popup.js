import { listen, send } from './lib/messages.js';
import { loadSettings, PROVIDERS, saveSettings } from './lib/settings.js';

const $ = (id) => document.getElementById(id);

function render(state = { status: 'idle' }) {
  const active = ['loading', 'playing', 'paused'].includes(state.status);
  $('read').hidden = active;
  $('controls').hidden = !active;
  $('toggle').textContent = state.status === 'paused' ? 'Resume' : 'Pause';
  $('back').disabled = !state.index;
  $('next').disabled = state.index + 1 >= state.total;
  $('now').className = state.status === 'error' ? 'error' : active ? '' : 'muted';
  $('save').textContent = state.saving
    ? `Cancel download (${state.saving.done} of ${state.saving.total})`
    : active ? 'Download audio' : 'Download selection as audio';
  $('save').onclick = () => {
    if (state.saving) act(send('player', 'cancelSave'));
    else act(active ? send('player', 'save') : send('background', 'saveTab'));
  };
  $('save-note').hidden = !state.saveNote;
  $('save-note').textContent = state.saveNote?.text ?? '';
  $('save-note').className = state.saveNote?.error ? 'error' : 'muted';
  $('now').textContent = state.error ?? state.text ?? 'Select text on the page, then right-click and choose Read aloud.';
}

const act = (promise) => promise.catch((error) => render({ status: 'error', error: error.message }));

listen('ui', { state: ({ state }) => render(state) });

$('read').onclick = () => act(send('background', 'readTab'));
$('toggle').onclick = () => act(send('player', 'toggle'));
$('back').onclick = () => act(send('player', 'skip', { by: -1 }));
$('next').onclick = () => act(send('player', 'skip', { by: 1 }));
$('stop').onclick = () => act(send('player', 'stop'));
$('settings').onclick = () => chrome.runtime.openOptionsPage();

const showSpeed = () => ($('speed-value').textContent = `${Number($('speed').value).toFixed(1)}×`);
$('speed').oninput = () => {
  const speed = Number($('speed').value);
  showSpeed();
  act(send('player', 'speed', { speed }));
};
$('speed').onchange = () => saveSettings({ speed: Number($('speed').value) });

let scrolled = 0;
document.querySelector('.speed').addEventListener('wheel', (event) => {
  event.preventDefault();
  // Touchpads send many small movements where a wheel sends one large one.
  if (Math.sign(event.deltaY) !== Math.sign(scrolled)) scrolled = 0;
  scrolled += event.deltaY;
  if (Math.abs(scrolled) < 30) return;
  if (scrolled < 0) $('speed').stepUp();
  else $('speed').stepDown();
  scrolled = 0;
  $('speed').dispatchEvent(new Event('input'));
  $('speed').dispatchEvent(new Event('change'));
}, { passive: false });

const settings = await loadSettings();
$('speed').value = settings.speed;
showSpeed();
$('source').textContent = PROVIDERS[settings.provider].label;
render((await send('player', 'state')) ?? undefined);
