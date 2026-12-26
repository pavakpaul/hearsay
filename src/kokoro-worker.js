import { AutoTokenizer, StyleTextToSpeech2Model, env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { KOKORO_MODES } from './lib/settings.js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const REVISION = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL('ort/ort-wasm-simd-threaded.jsep.mjs', self.location.href).href,
  wasm: new URL('ort/ort-wasm-simd-threaded.jsep.wasm', self.location.href).href,
};
if (self.crossOriginIsolated) {
  env.backends.onnx.wasm.numThreads = Math.min(4, Math.ceil(navigator.hardwareConcurrency / 2));
}

let loaded; // { mode, tts: Promise<KokoroTTS> }

function load(mode) {
  if (loaded?.mode === mode) return loaded.tts;
  const previous = loaded?.tts;
  const tts = (async () => {
    await previous?.then((old) => old.model.dispose(), () => {});
    const { dtype, device } = KOKORO_MODES[mode];
    const options = { revision: REVISION };
    const [model, tokenizer] = await Promise.all([
      StyleTextToSpeech2Model.from_pretrained(MODEL, {
        ...options,
        dtype,
        device,
        progress_callback: ({ status, file, loaded: done, total }) => {
          if (status === 'progress' && file.endsWith('.onnx')) self.postMessage({ progress: { done, total } });
        },
      }),
      AutoTokenizer.from_pretrained(MODEL, options),
    ]);
    return new KokoroTTS(model, tokenizer);
  })();
  loaded = { mode, tts };
  tts.catch(() => {
    if (loaded?.tts === tts) loaded = undefined; // allow a retry
  });
  return tts;
}

const handlers = {
  load: async ({ mode }) => void (await load(mode)),
  generate: async ({ text, voice, mode }) => {
    const tts = await load(mode);
    const audio = await tts.generate(text, { voice });
    return new Blob([audio.toWav()], { type: 'audio/wav' });
  },
};

function explain(error, mode) {
  const message = error?.message || String(error);
  if (/failed to fetch/i.test(message)) return 'Could not download from huggingface.co. Check your connection.';
  return mode === 'gpu' ? `${message} Try a model that runs on the processor.` : message;
}

// One job at a time: the model can't run concurrently.
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      self.postMessage({ id: data.id, value: await handlers[data.type](data) });
    } catch (error) {
      self.postMessage({ id: data.id, error: explain(error, data.mode) });
    }
  });
};
