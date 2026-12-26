import { listen, send } from './lib/messages.js';
import { loadSettings, PROVIDERS, saveSettings } from './lib/settings.js';

const $ = (id) => document.getElementById(id);

let latest;
let source = '';
let shownReading;
let selection = ''; // what was selected when the popup opened
let hint = '';
let parts = []; // one element per section of the text

// Shows the whole text once, in a box of fixed height so that nothing moves.
async function showText(id) {
  if (id === shownReading) return;
  shownReading = id;
  const reading = await send('player', 'text');
  if (reading?.id !== id) return;
  $('text').replaceChildren();
  parts = reading.chunks.map(({ text, startsParagraph }) => {
    if (startsParagraph || !$('text').lastElementChild) $('text').append(document.createElement('p'));
    const part = document.createElement('span');
    part.textContent = text;
    $('text').lastElementChild.append(part, ' ');
    return part;
  });
  $('text').hidden = false;
}

function highlight(index) {
  const part = parts[index];
  if (part?.classList.contains('current')) return;
  for (const other of parts) other.classList.remove('current');
  if (!part) return;
  part.classList.add('current');
  // Centers the section, or shows its start if it is taller than the box.
  const box = $('text');
  const spare = Math.max(0, box.clientHeight - part.getBoundingClientRect().height);
  const top = part.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  box.scrollTo({ top: top - spare / 2 });
}

function showSelection() {
  $('text').replaceChildren(...selection.split(/\n+/).filter((line) => line.trim()).map((line) => {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    return paragraph;
  }));
  $('text').hidden = false;
}

async function render(state = { status: 'idle' }) {
  if (state.status === 'error') send('background', 'errorSeen').catch(() => {});
  latest = state;
  const active = ['loading', 'playing', 'paused'].includes(state.status);
  if (active) await showText(state.readingId);
  if (latest !== state) return; // a newer state arrived meanwhile
  if (!active && !shownReading && selection) showSelection();
  highlight(active ? state.index : -1);
  $('read').hidden = active;
  $('read').disabled = !selection;
  $('controls').hidden = !active;
  // Keep the keyboard's place when its button has just been replaced.
  if (document.activeElement?.closest('[hidden]')) $(active ? 'toggle' : 'read').focus();
  $('toggle').textContent = state.status === 'paused' ? 'Resume' : 'Pause';
  $('back').disabled = !state.index;
  $('next').disabled = state.index + 1 >= state.total;
  $('save').textContent = state.saving
    ? `Cancel download (${state.saving.done} of ${state.saving.total})`
    : active ? 'Download audio' : 'Download selection as audio';
  $('save').disabled = !active && !state.saving && !selection;
  $('save').onclick = () => {
    if (state.saving) act(send('player', 'cancelSave'));
    else act(active ? send('player', 'save') : send('background', 'save', { text: selection }));
  };
  $('source').textContent = state.saveNote?.text ?? source;
  $('source').className = state.saveNote?.error ? 'error' : 'muted';
  $('now').hidden = !state.error && !$('text').hidden;
  $('now').className = state.error ? 'error' : 'muted';
  $('now').textContent = state.error ?? hint;
}

const act = (promise) => promise.catch((error) => render({ status: 'error', error: error.message }));

listen('ui', { state: ({ state }) => render(state) });

$('read').onclick = () => act(send('background', 'read', { text: selection }));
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
source = PROVIDERS[settings.provider].label;
try {
  selection = await send('background', 'selection');
} catch (error) {
  hint = error.message;
}
const { error } = await chrome.storage.session.get('error');
const state = await send('player', 'state');
// The player's own error may be an old one that has been shown.
if (error) render({ status: 'error', error });
else render(state?.status === 'error' ? { ...state, status: 'idle', error: undefined } : state);
