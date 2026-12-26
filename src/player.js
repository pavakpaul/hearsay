// Runs in the offscreen document: turns text into audio and plays it.
import { listen, send } from './lib/messages.js';
import { languageOf } from './lib/languages.js';
import { createMp3, fileName } from './lib/mp3.js';
import { releasePlayer } from './lib/platform.js';
import { chunkText } from './lib/text.js';
import { closeOutput, openOutput, outputAwake } from './lib/wake.js';
import * as kokoro from './engines/kokoro.js';
import * as openai from './engines/openai.js';

// Where Kokoro needs several workers to keep up, short chunks spread the work
// and a longer lead absorbs the slower ones.
const workerCount = ({ engine, config }) => engine.workersFor?.(config) ?? 1;
const lookahead = (from) => workerCount(from) * 2;
const IDLE_MS = 10 * 60 * 1000; // then close, which frees the model's memory

const audio = new Audio();
let reading; // the latest text and its audio, kept so that it can be replayed or saved
let session; // what is playing: the reading, plus { index, abort, speed, wakeDelay, paused }
let saving; // { done, total, abort }
let saveNote; // how the last save ended: { text, error }
let state = { status: 'idle' };
let idleTimer;
let preparing = 0;

function setState(next) {
  const { done, total } = saving ?? {};
  state = { ...next, saving: saving && { done, total }, saveNote };
  send('ui', 'state', { state }).catch(() => {});
  navigator.mediaSession.playbackState = { loading: 'playing', playing: 'playing', paused: 'paused' }[state.status] ?? 'none';
  clearTimeout(idleTimer);
  if (['idle', 'error'].includes(state.status) && !preparing && !saving) idleTimer = setTimeout(releasePlayer, IDLE_MS);
}

// An error is only reported once.
const withoutError = (state) => (state.status === 'error' ? { status: 'idle' } : state);

function describe(status) {
  return { status, readingId: session.id, index: session.index, total: session.chunks.length };
}

function getReading({ text, provider, config }) {
  const key = JSON.stringify([text, provider, config]);
  if (reading?.key === key) return reading;
  const engine = provider === 'browser' ? kokoro : openai;
  const languageOfPart = (part) => config.plan && languageOf(part, config.plan);
  const chunks = chunkText(text, languageOfPart, workerCount({ engine, config }) > 1);
  if (!chunks.length) throw new Error('There is no text to read in the selection.');
  reading = { id: Date.now(), key, chunks, clips: [], config, engine };
  return reading;
}

// Starts making a chunk's audio, unless that has already been done.
function startClip({ clips, chunks, engine, config }, index, signal) {
  if (!clips[index]) {
    const { text, language } = chunks[index];
    const voice = config.voices?.[language] ?? config.voice;
    // What is about to be heard goes first, then the rest in order.
    const rank = () => (session?.clips === clips && index >= session.index ? index - session.index : 1000 + index);
    const clip = engine.synthesize(text, { ...config, voice }, signal, rank);
    clips[index] = clip;
    clip.catch(() => {
      if (clips[index] === clip) delete clips[index]; // allow a retry
    });
  }
  return clips[index];
}

async function getClip(from, index, signal) {
  for (;;) {
    try {
      return await startClip(from, index, signal);
    } catch (error) {
      // Playing and saving share clips, so the other one may have been stopped.
      if (error.name !== 'AbortError' || signal.aborted) throw error;
    }
  }
}

async function save(from) {
  saving?.abort.abort();
  const job = { from, done: 0, total: from.chunks.length, abort: new AbortController() };
  const { signal } = job.abort;
  saving = job;
  saveNote = undefined;
  setState(withoutError(state));
  try {
    const mp3 = createMp3();
    for (let i = 0; i < job.total; i++) {
      for (let next = i + 1; next < Math.min(i + workerCount(from), job.total); next++) startClip(from, next, signal);
      const clip = await getClip(from, i, signal);
      await mp3.add(clip).catch(() => {
        delete from.clips[i];
        throw new Error(NOT_AUDIO);
      });
      signal.throwIfAborted();
      job.done++;
      setState(state);
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(mp3.finish());
    link.download = fileName(from.chunks[0].text);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    saveNote = { text: 'Saved to your downloads.' };
  } catch (error) {
    if (!signal.aborted) saveNote = { text: `Could not save the audio. ${error.message}`, error: true };
  }
  if (saving !== job) return;
  saving = undefined;
  setState(state);
}

function cancelSave() {
  saving?.abort.abort();
  saving = undefined;
  setState(state);
}

function endSession() {
  session?.abort.abort();
  session = undefined;
  closeOutput();
  audio.pause();
  if (audio.src) URL.revokeObjectURL(audio.src);
  audio.removeAttribute('src');
}

function stop(next = { status: 'idle' }) {
  endSession();
  setState(next);
}

// Plays the loaded chunk, first giving the audio device time to wake up.
async function startAudio(current) {
  const { index } = current;
  if (current.wakeDelay) {
    openOutput();
    await outputAwake(current.wakeDelay);
    if (session !== current || current.index !== index || current.paused) return;
  }
  await audio.play();
  if (session === current && !current.paused) setState(describe('playing'));
}

const NOT_AUDIO = 'What was generated is not audio that this browser can play.';

function fail(current, error) {
  // Pausing or skipping interrupts play(), which is not a failure.
  // NotSupportedError is about the audio, which onerror handles.
  if (session === current && !/^(Abort|NotSupported)Error$/.test(error.name)) stop({ status: 'error', error: error.message });
}

async function playFrom(index) {
  const current = session;
  current.index = index;
  setState(describe(current.paused ? 'paused' : 'loading'));
  if (current.wakeDelay && !current.paused) openOutput(); // wakes while speech is generated
  try {
    const { signal } = current.abort;
    const clip = getClip(current, index, signal);
    for (let i = index + 1; i <= index + lookahead(current) && i < current.chunks.length; i++) {
      startClip(current, i, signal);
    }
    const blob = await clip;
    if (session !== current || current.index !== index) return;
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.src = URL.createObjectURL(blob);
    audio.defaultPlaybackRate = audio.playbackRate = current.speed;
    if (!current.paused) await startAudio(current);
  } catch (error) {
    if (current.index === index) fail(current, error); // else it was skipped
  }
}

audio.onerror = () => {
  if (!session || !audio.src) return;
  if (/MediaSink/.test(audio.error.message)) return; // no sound device: Firefox carries on without
  delete session.clips[session.index]; // so that trying again can help
  fail(session, new Error(NOT_AUDIO));
};

audio.onended = () => {
  if (!session) return;
  if (session.index + 1 < session.chunks.length) playFrom(session.index + 1);
  else stop();
};

let progressSent = 0;
kokoro.setProgressListener((progress) => {
  if (progress.done < progress.total && Date.now() - progressSent < 200) return;
  progressSent = Date.now();
  send('ui', 'progress', progress).catch(() => {});
});

function toggle() {
  if (!session) return;
  session.paused = !session.paused;
  if (session.paused) {
    audio.pause();
    closeOutput(); // let the device sleep during a long pause
    setState(describe('paused'));
  } else if (audio.src && !audio.ended) {
    const current = session;
    setState(describe('loading'));
    startAudio(current).catch((error) => fail(current, error));
  } else playFrom(session.index);
}

function skip(by) {
  if (!session) return;
  const index = Math.max(0, session.index + by);
  if (index >= session.chunks.length) return stop();
  audio.pause();
  if (audio.src) URL.revokeObjectURL(audio.src);
  audio.removeAttribute('src'); // so that resuming can't replay the old chunk
  playFrom(index);
}

// Media keys and headset buttons.
const mediaKeys = {
  play: () => session?.paused && toggle(),
  pause: () => session && !session.paused && toggle(),
  stop: () => stop(),
  previoustrack: () => skip(-1),
  nexttrack: () => skip(1),
};
for (const [key, handler] of Object.entries(mediaKeys)) navigator.mediaSession.setActionHandler(key, handler);
navigator.mediaSession.metadata = new MediaMetadata({ title: 'Hearsay' }); // not the text, which others may see

listen('player', {
  play({ speed, wakeDelay, fresh, ...request }) {
    if (fresh) reading = undefined;
    saveNote = undefined;
    endSession();
    try {
      session = { ...getReading(request), index: 0, abort: new AbortController(), speed, wakeDelay, paused: false };
    } catch (error) {
      return setState({ status: 'error', error: error.message });
    }
    playFrom(0);
  },
  // Saves the given request, or else what is playing. Doesn't wait for the end.
  save({ request }) {
    const from = request ? getReading(request) : session;
    if (from) save(from);
  },
  cancelSave,
  // Sends nothing more to servers other than the given one.
  leaveServer({ baseUrl }) {
    const isOther = (from) => from?.config.baseUrl && from.config.baseUrl !== baseUrl;
    if (isOther(saving?.from)) cancelSave();
    if (isOther(session)) stop();
    if (isOther(reading)) reading = undefined;
  },
  toggle,
  skip: ({ by }) => skip(by),
  stop: () => stop(),
  speed({ speed }) {
    if (session) session.speed = speed;
    audio.defaultPlaybackRate = audio.playbackRate = speed;
  },
  state: () => state,
  text: () => reading && { id: reading.id, chunks: reading.chunks },
  async prepare({ mode, language }) {
    preparing++;
    clearTimeout(idleTimer);
    try {
      await kokoro.prepare(mode, language);
      // Saved from here, because the settings page may have been closed.
      await send('background', 'prepared', { mode, language });
      return true;
    } finally {
      preparing--;
      if (!session) setState(withoutError(state));
    }
  },
});
