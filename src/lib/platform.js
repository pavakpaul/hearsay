// Browser-specific: Chrome's service worker can't play audio, so it needs an
// offscreen document. Firefox's background page can host the player directly.

let creating;

export async function ensurePlayer() {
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
