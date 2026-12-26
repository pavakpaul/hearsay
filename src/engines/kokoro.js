// Runs Kokoro in a worker so that the player stays responsive.

let worker;
let nextId = 0;
const pending = new Map();
let onProgress = () => {};

export const setProgressListener = (listener) => (onProgress = listener);

function call(type, data) {
  if (!worker) {
    worker = new Worker('kokoro-worker.js', { type: 'module' });
    worker.onmessage = ({ data: message }) => {
      if (message.progress) return onProgress(message.progress);
      const job = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) job?.reject(new Error(message.error));
      else job?.resolve(message.value);
    };
    worker.onerror = (event) => {
      for (const { reject } of pending.values()) reject(new Error(event.message || 'The speech engine crashed.'));
      pending.clear();
      worker.terminate();
      worker = undefined;
    };
  }
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...data });
  });
}

export const prepare = (mode, language) => call('load', { mode, language });

export async function synthesize(text, { voice, mode }, signal) {
  const audio = await call('generate', { text, voice, mode });
  signal.throwIfAborted();
  return audio;
}
