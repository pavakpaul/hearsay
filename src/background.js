import { listen, send } from './lib/messages.js';
import { ensurePlayer } from './lib/platform.js';
import { loadSettings, originPattern, saveSettings } from './lib/settings.js';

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

async function read(text) {
  const settings = await loadSettings();
  const { provider, speed, wakeDelay } = settings;
  let config = settings[provider];
  if (provider === 'browser') {
    if (!settings.modelReady[config.mode]) return openSetup();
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
  read: ({ text }) => read(text),
  readTab: () => readTab(),
  async prepare({ mode }) {
    await ensurePlayer();
    await send('player', 'prepare', { mode });
    const { modelReady } = await loadSettings();
    await saveSettings({ modelReady: { ...modelReady, [mode]: true } });
  },
});
