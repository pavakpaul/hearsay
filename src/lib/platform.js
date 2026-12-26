// Browser-specific: where the player lives, and how long it stays.
//
// Chrome's service worker can't play audio, so the player gets an offscreen
// document. Firefox has no such thing, but its background page can host the
// player itself; see background-firefox.js.

let creating;
let keepAlive;

export async function ensurePlayer() {
  if (__FIREFOX__) {
    // Firefox unloads an idle background page after 30 seconds, even while it
    // plays audio. Any call to an extension API counts as activity.
    keepAlive ??= setInterval(() => chrome.runtime.getPlatformInfo(), 10_000);
    return;
  }
  if (creating) return creating; // it exists before it can receive messages
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: 'player.html',
      // WORKERS keeps the page alive while the model downloads; with only
      // AUDIO_PLAYBACK, Chrome closes it after 30 seconds of silence.
      reasons: ['AUDIO_PLAYBACK', 'WORKERS'],
      justification: 'Generates speech from the selected text and plays it.',
    })
    .finally(() => (creating = undefined));
  await creating;
}

// Called by the player when it has been idle for a while, to free its memory.
export function releasePlayer() {
  if (!__FIREFOX__) return window.close();
  clearInterval(keepAlive);
  keepAlive = undefined;
}

// Firefox also has users agree to page text being sent to a server.
const access = (origins) => (__FIREFOX__ ? { origins, data_collection: ['websiteContent'] } : { origins });

export const requestAccess = (origins) => chrome.permissions.request(access(origins));
export const hasAccess = (origins) => chrome.permissions.contains(access(origins));

// Gives up access to servers that are no longer used.
export async function keepAccess(origins) {
  const { origins: granted = [] } = await chrome.permissions.getAll();
  const unused = granted.filter((origin) => !origins.includes(origin));
  if (unused.length) await chrome.permissions.remove({ origins: unused }).catch(() => {});
}
