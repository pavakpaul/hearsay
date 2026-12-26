import { AutoTokenizer, RawAudio, StyleTextToSpeech2Model, env } from '@huggingface/transformers';
import { KokoroTTS, phonemize } from 'kokoro-js'; // build.mjs adds phonemize
import { loadEspeak } from './g2p/espeak.js';
import { toPhonemes, withCharacters } from './g2p/index.js';
import { loadJapanese } from './g2p/japanese.js';
import { LANGUAGES } from './lib/languages.js';
import { KOKORO_MODES } from './lib/settings.js';
import { REVISION } from './lib/revision.js';
import { splitPhonemes } from './lib/text.js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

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

// Dictionary data for Japanese. It is only data; all code ships in the extension.
const DICTIONARY = 'https://cdn.jsdelivr.net/npm/@sglkc/kuromoji@1.1.0/dict/';
const DICTIONARY_HASHES = {
  'base.dat.gz': 'sha256-CAMyd2LhyTynMeQxmrg0M0DygGu4SUEgd4LN6dLVqOs=',
  'check.dat.gz': 'sha256-GTrgA1//b+gStY2e5zDnp9fuYB2RhIHOUQdcWBFPbMk=',
  'tid.dat.gz': 'sha256-1D2DHLb7DwpBFznNKHptXpmOEhqNrKYU3xSoGg3KxYY=',
  'tid_pos.dat.gz': 'sha256-YNv8maarmT8wxdq2SL7GrX+arvpcFOGEODfZXlCfiJU=',
  'tid_map.dat.gz': 'sha256-M+/V/9h6cPZprdCT+jne5ENB1Y+UCETvEHyP2Yu3lbI=',
  'cc.dat.gz': 'sha256-ArdjG+DU3joadc2fnMUVNuT5TJ5rOJuBPga6D25952U=',
  'unk.dat.gz': 'sha256-9/mRzeub/T6cDkV3zFDuCBWhHFCMzNREqdOrPIFSEQA=',
  'unk_pos.dat.gz': 'sha256-Wxg6KfKBrMfgVCvspHuD95hQR8Ci0n54pm8yJ2vlrRE=',
  'unk_map.dat.gz': 'sha256-bfEkYOVHcjC7b9lkHe+Ri2mfwKiGgBa2yfeUSIYwUJs=',
  'unk_char.dat.gz': 'sha256-mo6G/Zr/MtMj+7WfWnAG8FknoR+Bc8kHEsxWKTrrMiU=',
  'unk_compat.dat.gz': 'sha256-UPYKopvC6GwpA6uMglu2+mBNKylNlpQcHTkkJZeRiZ0=',
  'unk_invoke.dat.gz': 'sha256-ayEIiVSEV8MAaROv0SyLUlViJV8nCeQEYEvpYUol6Uw=',
};
const DICTIONARY_SIZE = 17791956;

async function readDictionaries(run) {
  const cache = await caches.open('hearsay-japanese');
  let done = 0;
  await run(async (name) => {
    let response = await cache.match(DICTIONARY + name);
    if (!response) {
      // The browser rejects the file if it doesn't match its hash.
      response = await fetch(DICTIONARY + name, { integrity: DICTIONARY_HASHES[name] });
      if (!response.ok) throw new Error(`Could not download the dictionary (${response.status}).`);
      const bytes = await response.arrayBuffer();
      done += bytes.byteLength;
      self.postMessage({ progress: { done, total: DICTIONARY_SIZE } });
      response = new Response(bytes);
      await cache.put(DICTIONARY + name, response.clone());
    }
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  });
}

const languageLoads = {};

function loadLanguage(language) {
  const kind = LANGUAGES[language].espeak ? 'espeak' : language;
  const load = {
    espeak: () => loadEspeak(async () => (await fetch('espeak-ng.data')).arrayBuffer()),
    j: () => readDictionaries(loadJapanese),
  }[kind];
  if (!load) return undefined;
  languageLoads[kind] ??= load().catch((error) => {
    delete languageLoads[kind]; // allow a retry
    throw error;
  });
  return languageLoads[kind];
}

const englishToPhonemes = (text, language) =>
  withCharacters(text.replace(/\bNo\. ?(?=\d)/g, 'number '), (part) => phonemize(part, language));

async function speak(tts, text, voice) {
  const language = voice[0];
  await loadLanguage(language);
  const english = LANGUAGES[language].locale === 'en';
  const parts = [];
  // Written-out numbers can make a section several times too long for the model.
  for (const phonemes of splitPhonemes(await (english ? englishToPhonemes : toPhonemes)(text, language))) {
    const { input_ids } = tts.tokenizer(phonemes, { truncation: true });
    parts.push((await tts.generate_from_ids(input_ids, { voice })).audio);
  }
  if (!parts.length) parts.push(new Float32Array(2400)); // nothing to say: 0.1 s of silence
  const samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    samples.set(part, offset);
    offset += part.length;
  }
  return new RawAudio(samples, 24000);
}

const handlers = {
  async load({ mode, language }) {
    await load(mode);
    await loadLanguage(language);
  },
  async generate({ text, voice, mode }) {
    const audio = await speak(await load(mode), text, voice);
    return new Blob([audio.toWav()], { type: 'audio/wav' });
  },
};

function explain(error, mode) {
  const message = error?.message || String(error);
  if (/failed to fetch/i.test(message)) return 'The download failed. Check your connection and try again.';
  return mode === 'gpu' ? `${message} Try a model that runs on the processor.` : message;
}

// Gets one job at a time: the model can't run concurrently.
self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ value: await handlers[data.type](data) });
  } catch (error) {
    self.postMessage({ error: explain(error, data.mode) });
  }
};
