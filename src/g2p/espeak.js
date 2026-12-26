// Spanish, French, Hindi, Italian and Portuguese, by eSpeak NG. The mapping to
// Kokoro's symbols follows EspeakG2P in https://github.com/hexgrad/misaki
import createEspeak from '@echogarden/espeak-ng-emscripten';

// Kokoro writes these as one symbol when eSpeak treats them as one sound.
const SOUNDS = Object.entries({
  aɪ: 'I', aʊ: 'W', dz: 'ʣ', dʒ: 'ʤ', eɪ: 'A', oʊ: 'O', əʊ: 'Q', ss: 'S', ts: 'ʦ', tʃ: 'ʧ', ɔɪ: 'Y',
});

// Marks split the text and are kept, except inside numbers such as 3,5 or 12:30.
const PUNCTUATION = /((?:\s*(?:(?<!\d)[.,:]|[.,:](?!\d)|[;!?¡¿—…"“”(){}[\]।])+\s*)+)/;

let espeak;

export async function loadEspeak(readData) {
  const data = await readData();
  const module = await createEspeak({ getPreloadedPackage: () => data });
  espeak = { module, worker: new module.eSpeakNGWorker() };
}

function convert(text) {
  const { module, worker } = espeak;
  const start = worker.text_to_phonemes(text, 1).ptr;
  const end = module.HEAPU8.indexOf(0, start);
  const ipa = new TextDecoder().decode(module.HEAPU8.slice(start, end));
  return ipa
    .replace(/\([a-z-]+\)/g, '') // language switches, such as (en)
    .split('_')
    .map((sound) => SOUNDS.reduce((s, [from, to]) => s.replace(from, to), sound))
    .join('')
    .replace(/[-|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function espeakToPhonemes(text, voice) {
  if (espeak.worker.set_voice(voice, voice) !== 0) throw new Error(`eSpeak has no voice "${voice}".`);
  return text
    .replace(/[！-～]/g, (wide) => wide.normalize('NFKC'))
    .replace(/[\u200C\u200D]/g, '')
    .replace(/«\s*/g, '“')
    .replace(/\s*»/g, '”')
    .split(PUNCTUATION)
    .map((part, i) => (i % 2 ? part.replaceAll('।', '.') : part.trim() && convert(part)))
    .join('')
    .trim();
}
