// Splits text into chunks that are quick to synthesize one at a time.

export const MAX_TEXT = 500_000; // about 9 hours of speech
export const MAX_CHUNK = 300; // Kokoro accepts about 510 phonemes per request.
export const MAX_CHUNK_CJK = 90; // Chinese and Japanese characters stand for more sounds.

const ABBREVIATION = /(?:^|[\s("'“])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|inc|ltd|co|dept|gov|gen|sen|rep|[A-Z])\.\s*$/i;
const NUMBERED = /(?:^|[\s(])(?:fig|no|vol|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.\s*$/i; // when a number follows

function sentences(paragraph) {
  const out = [];
  let end = ''; // of the last sentence
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(paragraph)) {
    const goesOn =
      (ABBREVIATION.test(end) && !/\p{Script=Han}/u.test(end + segment)) || (NUMBERED.test(end) && /^\d/.test(segment));
    if (goesOn) out[out.length - 1] += segment;
    else out.push(segment);
    end = ((goesOn ? end : '') + segment).slice(-12);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

// Breaks an overlong sentence at the last clause mark, else space, that fits.
function splitLong(sentence, max) {
  const out = [];
  let rest = sentence;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const clause = Math.max(...[...',;:—，；：、'].map((mark) => head.lastIndexOf(mark))) + 1;
    const space = head.lastIndexOf(' ');
    let cut = clause > max / 3 ? clause : space > 0 ? space : max;
    if (cut > 1 && /[\uD800-\uDBFF]/.test(rest[cut - 1])) cut -= 1; // keep surrogate pairs whole
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

// Returns [{ text, language, startsParagraph }]. `languageOf` names a sentence's
// language, if it has one; a chunk never mixes languages.
// `short` makes chunks of about one sentence, for engines that work on several.
export function chunkText(text, languageOf = () => undefined, short = false) {
  const chunks = [];
  let language;
  for (const raw of text.split(/\n+/)) {
    const paragraph = raw.replace(/[\s\u200B\u00AD]+/g, (m) => (/\s/.test(m) ? ' ' : '')).trim();
    if (!/[\p{L}\p{N}]/u.test(paragraph)) continue; // nothing speakable
    const limit = (paragraph.match(CJK)?.length ?? 0) > paragraph.length / 4 ? MAX_CHUNK_CJK : MAX_CHUNK;
    const max = short ? limit / 2 : limit; // for one sentence
    const joined = short ? limit / 4 : limit; // for several
    let current;
    for (const piece of sentences(paragraph).flatMap((s) => splitLong(s, max))) {
      const own = languageOf(piece) ?? language;
      // The very first chunk is a single sentence so that speech starts sooner.
      const fits = current && chunks.length > 1 && own === language && current.text.length + piece.length < joined;
      if (fits) current.text += ` ${piece}`;
      else chunks.push((current = { text: piece, language: own, startsParagraph: !current }));
      language = own;
    }
  }
  return chunks;
}

// Splits phonemes that are too long for the model, preferably after punctuation.
export function splitPhonemes(phonemes, max = 500) {
  const out = [];
  let rest = phonemes.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const mark = Math.max(...[...'.!?;:,—'].map((c) => head.lastIndexOf(c))) + 1;
    const cut = mark > max / 3 ? mark : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (/\p{L}/u.test(rest)) out.push(rest);
  return out;
}
