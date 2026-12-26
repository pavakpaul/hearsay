// Every message names its receiver, because runtime messages reach all pages.
// They don't reach the page that sends them, though, and in Firefox the player
// and the background script share one, so receivers there are called directly.

const local = {};

export async function send(target, type, data = {}) {
  const handler = local[target]?.[type];
  if (handler) {
    const value = await handler(data);
    if (target !== 'ui') return value; // "ui" is everyone who shows the state
  }
  let reply;
  try {
    reply = await chrome.runtime.sendMessage({ target, type, ...data });
  } catch (error) {
    // Nobody is listening, e.g. the popup is closed or the player isn't running.
    if (/Receiving end does not exist|message port closed/i.test(error.message)) return undefined;
    throw error;
  }
  if (reply?.error) throw new Error(reply.error);
  return reply?.value;
}

export function listen(target, handlers) {
  local[target] = handlers;
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.target !== target) return false;
    // Only from our own pages, not from scripts inside web pages.
    if (sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    const handler = handlers[message.type];
    if (!handler) return false;
    Promise.resolve()
      .then(() => handler(message))
      .then((value) => respond({ value }), (error) => respond({ error: error.message }));
    return true;
  });
}
