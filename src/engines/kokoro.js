// Runs Kokoro in workers, so that the player stays responsive.

// One worker can use several threads, but only in an isolated page, which
// Firefox doesn't offer to extensions. There, one thread is slower than speech,
// so several workers with their own copy of the model make a chunk each.
// A graphics card needs neither.
const cpuWorkers = self.crossOriginIsolated
  ? 1
  : Math.min(3, Math.max(1, Math.floor(navigator.hardwareConcurrency / 3)));

export const workersFor = ({ mode }) => (mode === 'gpu' ? 1 : cpuWorkers);

const workers = []; // { worker, job }
const queue = [];
let nextId = 0;
let onProgress = () => {};

export const setProgressListener = (listener) => (onProgress = listener);

function startWorker() {
  const slot = { worker: new Worker('kokoro-worker.js', { type: 'module' }) };
  slot.worker.onmessage = ({ data }) => {
    if (data.progress) return onProgress(data.progress);
    const { job } = slot;
    slot.job = undefined;
    if (data.error) job.reject(new Error(data.error));
    else job.resolve(data.value);
    runQueue();
  };
  slot.worker.onerror = (event) => {
    slot.worker.terminate();
    workers.splice(workers.indexOf(slot), 1);
    slot.job?.reject(new Error(event.message || 'The speech engine crashed.'));
    runQueue();
  };
  workers.push(slot);
  return slot;
}

function runQueue() {
  while (queue.length) {
    if (queue[0].signal?.aborted) {
      const { reject, signal } = queue.shift();
      reject(signal.reason);
      continue;
    }
    const slot = workers.find(({ job }) => !job) ?? (workers.length < workersFor(queue[0].message) && startWorker());
    if (!slot) return;
    slot.job = queue.shift();
    slot.worker.postMessage({ id: ++nextId, ...slot.job.message });
  }
}

const call = (message, signal) =>
  new Promise((resolve, reject) => {
    queue.push({ message, signal, resolve, reject });
    runQueue();
  });

// The first worker downloads what is missing; the others start when needed and
// find it in the browser's storage.
export const prepare = (mode, language) => call({ type: 'load', mode, language });

export async function synthesize(text, { voice, mode }, signal) {
  const audio = await call({ type: 'generate', text, voice, mode }, signal);
  signal.throwIfAborted();
  return audio;
}
