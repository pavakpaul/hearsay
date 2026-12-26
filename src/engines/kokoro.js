// Runs Kokoro in workers, so that the player stays responsive.

// One worker can use several threads, but only in an isolated page, which
// Firefox doesn't offer to extensions. There, one thread is slower than speech,
// so several workers with their own copy of the model make a chunk each.
// A graphics card needs neither.
const cpuWorkers = self.crossOriginIsolated
  ? 1
  : Math.min(3, Math.max(1, Math.floor(navigator.hardwareConcurrency / 3)));

export const workersFor = ({ mode }) => (mode === 'gpu' ? 1 : cpuWorkers);

const workers = []; // { worker, mode, job }
const queue = []; // { message, signal, rank, resolve, reject }
let onProgress = () => {};

export const setProgressListener = (listener) => (onProgress = listener);

function startWorker(mode) {
  const slot = { worker: new Worker('kokoro-worker.js', { type: 'module' }), mode };
  slot.worker.onmessage = ({ data }) => {
    if (data.progress) return onProgress(data.progress);
    if (data.error) return discard(slot, new Error(data.error));
    const { job } = slot;
    slot.job = undefined;
    job.resolve(data.value);
    runQueue();
  };
  slot.worker.onerror = (event) => discard(slot, new Error(event.message || 'The speech engine crashed.'));
  workers.push(slot);
  return slot;
}

// Also after errors: a model that lost the graphics card, say, never recovers.
function discard(slot, error) {
  const index = workers.indexOf(slot);
  if (index < 0) return;
  slot.worker.terminate();
  workers.splice(index, 1);
  slot.job?.reject(error);
  runQueue();
}

function runQueue() {
  for (let i = queue.length - 1; i >= 0; i--) {
    if (queue[i].signal?.aborted) {
      const [{ reject, signal }] = queue.splice(i, 1);
      reject(signal.reason);
    }
  }
  while (queue.length) {
    const next = queue.reduce((best, job) => (job.rank() < best.rank() ? job : best));
    const { mode } = next.message;
    // Each worker holds a whole model, so those for another mode have to go.
    for (const slot of workers.filter((slot) => !slot.job && slot.mode !== mode)) {
      slot.worker.terminate();
      workers.splice(workers.indexOf(slot), 1);
    }
    const slot = workers.find(({ job }) => !job) ?? (workers.length < workersFor({ mode }) && startWorker(mode));
    if (!slot) return;
    queue.splice(queue.indexOf(next), 1);
    slot.job = next;
    slot.worker.postMessage(next.message);
    // Work in progress is finished and kept, unless it seems to hang.
    next.signal?.addEventListener('abort', () => {
      setTimeout(() => slot.job === next && discard(slot, next.signal.reason), 60_000);
    });
  }
}

const call = (message, signal, rank = () => 0) =>
  new Promise((resolve, reject) => {
    queue.push({ message, signal, rank, resolve, reject });
    runQueue();
  });

// The first worker downloads what is missing; the others start when needed and
// find it in the browser's storage.
export const prepare = (mode, language) => call({ type: 'load', mode, language });

// `rank` returns how urgent the text is at the moment; the lowest goes first.
export const synthesize = (text, { voice, mode }, signal, rank) =>
  call({ type: 'generate', text, voice, mode }, signal, rank);
