import { listen, send } from './lib/messages.js';
import { ensurePlayer, hasAccess } from './lib/platform.js';
import { isReadable, languageOf, LANGUAGES, latinPart, planLanguages } from './lib/languages.js';
import { chunkText, MAX_TEXT } from './lib/text.js';
import { loadSettings, originPattern, saveSettings, voiceFor } from './lib/settings.js';

// The scripts that read selections have no business with the settings.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'read', title: 'Read aloud', contexts: ['selection'] });
  });
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  // The page's own selection keeps paragraph breaks, which selectionText loses.
  const text = tab?.id >= 0 ? await selectedText({ tabId: tab.id, frameIds: [info.frameId ?? 0] }).catch(() => '') : '';
  report(read(text || info.selectionText || ''));
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'read-selection') report(tabSelection(tab).then((text) => read(text)));
  if (command === 'toggle-pause') report(send('player', 'toggle'));
});

// Runs inside the page.
function getSelectedText(max) {
  const field = document.activeElement;
  if (/^(TEXTAREA|INPUT)$/.test(field?.tagName) && field.type !== 'password') {
    try {
      const text = field.value.slice(field.selectionStart, field.selectionEnd);
      if (text) return text.slice(0, max);
    } catch {}
  }
  return String(window.getSelection() ?? '').slice(0, max);
}

// Fails on pages that extensions can't touch, such as the browser's own.
async function selectedText(target) {
  // Without injectImmediately, this waits until the page has loaded completely.
  const results = await chrome.scripting.executeScript({
    target, func: getSelectedText, args: [MAX_TEXT + 1], injectImmediately: true,
  });
  return results.map((r) => r.result).find((text) => text?.trim()) ?? '';
}

async function tabSelection(tab) {
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const text = await selectedText({ tabId: tab?.id, allFrames: true }).catch(() => {
    throw new Error("The browser doesn't let extensions see the selection on this page. Try right-clicking it and choosing Read aloud.");
  });
  if (!text) throw new Error('Select some text on the page first.');
  return text;
}

// Works out which languages to read the text in, and with which voices.
async function planVoices(text, config, language) {
  if (!isReadable(text)) throw new Error('Kokoro can\'t read the language of this text.');
  if (language || !config.matchLanguage) return { voice: voiceFor(config, language ?? config.language) };
  const { isReliable, languages } = await chrome.i18n.detectLanguage(latinPart(text).slice(0, 2000));
  const [top] = languages.sort((a, b) => b.percentage - a.percentage);
  const detected = top && { locale: top.language, reliable: isReliable, percentage: top.percentage };
  const plan = planLanguages(text, config, detected);
  const voices = Object.fromEntries(Object.keys(LANGUAGES).map((id) => [id, voiceFor(config, id)]));
  return { plan, voices, voice: voiceFor(config, languageOf(text, plan) ?? config.language) };
}

// Returns what the player needs, or nothing if setup has to come first.
async function prepareRequest(text, language) {
  if (text.length > MAX_TEXT) throw new Error('That is too much text to read at once. Select a smaller part.');
  const settings = await loadSettings();
  const { provider, speed, wakeDelay } = settings;
  let config = settings[provider];
  if (provider === 'browser') {
    if (!settings.modelReady[config.mode]) return openSetup();
    const voices = await planVoices(text, config, language);
    const used = voices.plan
      ? chunkText(text, (part) => languageOf(part, voices.plan)).map((chunk) => chunk.language)
      : [voices.voice[0]];
    const missing = used.find((id) => LANGUAGES[id]?.download && !settings.languageReady[id]);
    if (missing) {
      const { name } = LANGUAGES[missing];
      throw new Error(`To read ${name}, choose it once in Settings, so that Hearsay can download its dictionary.`);
    }
    config = { mode: config.mode, ...voices };
  } else {
    const allowed = config.baseUrl && (await hasAccess([originPattern(config.baseUrl)]));
    if (!allowed) return openSetup();
    if (provider === 'kokoro') config = { ...config, ...(await planVoices(text, config, language)) };
  }
  return { text, provider, config, speed, wakeDelay };
}

// `fresh` generates the audio again even if the player still has it.
async function read(text, { language, fresh } = {}) {
  await chrome.storage.session.remove('error');
  const request = await prepareRequest(text, language);
  if (!request) return;
  await ensurePlayer();
  await send('player', 'play', { ...request, fresh });
}

async function save(text) {
  const request = await prepareRequest(text);
  if (!request) return;
  await ensurePlayer();
  await send('player', 'save', { request });
}

const openSetup = () => chrome.runtime.openOptionsPage();

// For the menu and shortcuts, which have nowhere to show an error.
function report(promise) {
  promise.catch(async ({ message }) => {
    await chrome.storage.session.set({ error: message });
    await showBadge();
    send('ui', 'problem', { error: message }).catch(() => {});
    chrome.action.openPopup?.().catch(() => {}); // not possible everywhere; there is a badge too
  });
}

const BADGES = { loading: '…', playing: '▶', paused: '❚❚', error: '!' };

// An error stays until the popup has shown it or something else is read, even
// if playback goes on.
async function showBadge(state) {
  if (state?.error) await chrome.storage.session.set({ error: state.error });
  const { error } = await chrome.storage.session.get('error');
  const status = error ? 'error' : (state ?? (await send('player', 'state')))?.status;
  const text = status === 'error' && !error ? '' : BADGES[status]; // the player's error may have been seen
  chrome.action.setBadgeText({ text: text ?? '' });
  chrome.action.setBadgeBackgroundColor({ color: error ? '#b3261e' : '#1f6f5c' });
  chrome.action.setTitle({ title: error ? `Hearsay: ${error}` : 'Hearsay' });
}

async function clearError() {
  await chrome.storage.session.remove('error');
  await showBadge();
}

listen('ui', { state: ({ state }) => showBadge(state) });

listen('background', {
  read: ({ text, ...options }) => read(text, options),
  save: ({ text }) => save(text),
  selection: () => tabSelection(),
  // The popup has shown the error.
  errorSeen: () => clearError(),
  ensurePlayer: () => ensurePlayer(),
  async prepared({ mode, language }) {
    const { modelReady, languageReady } = await loadSettings();
    await saveSettings({
      modelReady: { ...modelReady, [mode]: true },
      languageReady: { ...languageReady, [language]: true },
    });
  },
});
