// Every message names its receiver, because runtime messages reach all pages.

export async function send(target, type, data = {}) {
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
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.target !== target) return false;
    const handler = handlers[message.type];
    if (!handler) return false;
    Promise.resolve()
      .then(() => handler(message))
      .then((value) => respond({ value }), (error) => respond({ error: error.message }));
    return true;
  });
}
