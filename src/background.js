import { listen, send } from './lib/messages.js';
import { ensurePlayer } from './lib/platform.js';
import { languageFor, LANGUAGES } from './lib/languages.js';
import { loadSettings, originPattern, saveSettings, voiceFor } from './lib/settings.js';

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'read', title: 'Read aloud', contexts: ['selection'] });
  });
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  // The page's own selection keeps paragraph breaks, which selectionText loses.
  const text = tab?.id >= 0 ? await selectedText({ tabId: tab.id, frameIds: [info.frameId ?? 0] }) : '';
  report(read(text || info.selectionText || ''));
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'read-selection') report(readTab(tab));
  if (command === 'toggle-pause') report(send('player', 'toggle'));
});

// Runs inside the page.
function getSelectedText() {
  const field = document.activeElement;
  if (/^(TEXTAREA|INPUT)$/.test(field?.tagName) && field.type !== 'password') {
    try {
      const text = field.value.slice(field.selectionStart, field.selectionEnd);
      if (text) return text;
    } catch {}
  }
  return String(window.getSelection() ?? '');
}

async function selectedText(target) {
  try {
    const results = await chrome.scripting.executeScript({ target, func: getSelectedText });
    return results.map((r) => r.result).find((text) => text?.trim()) ?? '';
  } catch {
    return ''; // a page extensions can't touch, such as the PDF viewer
  }
}

async function readTab(tab) {
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const text = tab ? await selectedText({ tabId: tab.id, allFrames: true }) : '';
  if (!text) throw new Error('Select some text first. On some pages only the right-click menu works.');
  await read(text);
}

// Chooses the language to read the text in: its own if we're sure, else the one
// chosen in the settings.
async function pickLanguage(text, { language, matchLanguage }) {
  if (!matchLanguage) return language;
  const { isReliable, languages } = await chrome.i18n.detectLanguage(text.slice(0, 2000));
  const [top] = languages.sort((a, b) => b.percentage - a.percentage);
  return (isReliable && top && languageFor(top.language, language)) || language;
}

async function read(text, language) {
  const settings = await loadSettings();
  const { provider, speed, wakeDelay } = settings;
  let config = settings[provider];
  if (provider === 'browser') {
    if (!settings.modelReady[config.mode]) return openSetup();
    language ??= await pickLanguage(text, config);
    const { name, download } = LANGUAGES[language];
    if (download && !settings.languageReady[language]) {
      throw new Error(`To read ${name}, choose it once in Settings, so that Hearsay can download its dictionary.`);
    }
    config = { mode: config.mode, voice: voiceFor(config, language) };
  } else {
    const allowed = config.baseUrl && (await chrome.permissions.contains({ origins: [originPattern(config.baseUrl)] }));
    if (!allowed) return openSetup();
  }
  await ensurePlayer();
  await send('player', 'play', { text, provider, config, speed, wakeDelay });
}

const openSetup = () => chrome.runtime.openOptionsPage();

function report(promise) {
  promise.catch((error) => {
    const state = { status: 'error', error: error.message };
    showBadge(state);
    send('ui', 'state', { state }).catch(() => {});
  });
}

const BADGES = { loading: '…', playing: '▶', paused: '❚❚', error: '!' };

function showBadge({ status, error }) {
  chrome.action.setBadgeText({ text: BADGES[status] ?? '' });
  chrome.action.setBadgeBackgroundColor({ color: status === 'error' ? '#b3261e' : '#1f6f5c' });
  chrome.action.setTitle({ title: error ? `Hearsay: ${error}` : 'Hearsay' });
}

listen('ui', { state: ({ state }) => showBadge(state) });

listen('background', {
  read: ({ text, language }) => read(text, language),
  readTab: () => readTab(),
  async prepare({ mode, language }) {
    await ensurePlayer();
    await send('player', 'prepare', { mode, language });
    const { modelReady, languageReady } = await loadSettings();
    await saveSettings({
      modelReady: { ...modelReady, [mode]: true },
      languageReady: { ...languageReady, [language]: true },
    });
  },
});
