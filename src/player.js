// Runs in the offscreen document: turns text into audio and plays it.
import { listen, send } from './lib/messages.js';
import { chunkText } from './lib/text.js';
import { closeOutput, openOutput, outputAwake } from './lib/wake.js';
import * as kokoro from './engines/kokoro.js';
import * as openai from './engines/openai.js';

const LOOKAHEAD = 2; // chunks to synthesize ahead of the one playing
const IDLE_MS = 10 * 60 * 1000; // then close, which frees the model's memory

const audio = new Audio();
let session; // { chunks, index, clips, abort, engine, config }
let state = { status: 'idle' };
let idleTimer;
let preparing = 0;

function setState(next) {
  state = next;
  send('ui', 'state', { state }).catch(() => {});
  clearTimeout(idleTimer);
  if (['idle', 'error'].includes(state.status) && !preparing) idleTimer = setTimeout(() => window.close(), IDLE_MS);
}

function describe(status) {
  return { status, text: session.chunks[session.index], index: session.index, total: session.chunks.length };
}

function clip(current, index) {
  current.clips[index] ??= current.engine.synthesize(current.chunks[index], current.config, current.abort.signal);
  current.clips[index].catch(() => {}); // reported when its turn comes
  return current.clips[index];
}

function stop(next = { status: 'idle' }) {
  session?.abort.abort();
  session = undefined;
  closeOutput();
  audio.pause();
  if (audio.src) URL.revokeObjectURL(audio.src);
  audio.removeAttribute('src');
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

function fail(current, error) {
  // Pausing or skipping interrupts play(), which is not a failure.
  if (session === current && error.name !== 'AbortError') stop({ status: 'error', error: error.message });
}

async function playFrom(index) {
  const current = session;
  current.index = index;
  setState(describe(current.paused ? 'paused' : 'loading'));
  if (current.wakeDelay && !current.paused) openOutput(); // wakes while speech is generated
  try {
    const blob = await clip(current, index);
    if (session !== current || current.index !== index) return;
    for (let i = index + 1; i <= index + LOOKAHEAD && i < current.chunks.length; i++) clip(current, i);
    delete current.clips[index - 2]; // keep one behind for the Back button
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.src = URL.createObjectURL(blob);
    audio.defaultPlaybackRate = audio.playbackRate = current.speed;
    if (!current.paused) await startAudio(current);
  } catch (error) {
    fail(current, error);
  }
}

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

listen('player', {
  play({ text, provider, config, speed, wakeDelay }) {
    stop();
    const chunks = chunkText(text);
    if (!chunks.length) return setState({ status: 'error', error: 'There is no text to read in the selection.' });
    const engine = provider === 'browser' ? kokoro : openai;
    session = { chunks, index: 0, clips: [], abort: new AbortController(), engine, config, speed, wakeDelay, paused: false };
    playFrom(0);
  },
  toggle() {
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
  },
  skip({ by }) {
    if (!session) return;
    const index = Math.max(0, session.index + by);
    if (index >= session.chunks.length) return stop();
    audio.pause();
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.removeAttribute('src'); // so that resuming can't replay the old chunk
    playFrom(index);
  },
  stop: () => stop(),
  speed({ speed }) {
    if (session) session.speed = speed;
    audio.defaultPlaybackRate = audio.playbackRate = speed;
  },
  state: () => state,
  async prepare({ mode, language }) {
    preparing++;
    clearTimeout(idleTimer);
    try {
      await kokoro.prepare(mode, language);
    } finally {
      preparing--;
      if (!session) setState(state);
    }
  },
});
