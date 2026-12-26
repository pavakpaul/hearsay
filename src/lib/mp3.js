import { Mp3Encoder } from '@breezystack/lamejs';

const RATE = 24000; // what Kokoro produces; other audio is resampled to it
const KBPS = 96;

// Joins audio clips of any format the browser can play into one MP3.
export function createMp3() {
  const encoder = new Mp3Encoder(1, RATE, KBPS);
  const parts = [];
  return {
    async add(blob) {
      const decoder = new OfflineAudioContext(1, 1, RATE);
      const samples = (await decoder.decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
      const pcm = Int16Array.from(samples, (s) => Math.max(-1, Math.min(1, s)) * 32767);
      parts.push(encoder.encodeBuffer(pcm));
    },
    finish: () => new Blob([...parts, encoder.flush()], { type: 'audio/mpeg' }),
  };
}

export function fileName(text) {
  const words = text.slice(0, 60).replace(/[\\/:*?"<>|\p{C}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return `${words.replace(/^\.+|[. ]+$/g, '') || 'Hearsay'}.mp3`;
}
