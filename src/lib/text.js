// Splits text into chunks that are quick to synthesize one at a time.

export const MAX_CHUNK = 300; // Kokoro accepts about 510 phonemes per request.

const ABBREVIATION = /(?:^|[\s("'“])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|fig|no|vol|inc|ltd|co|dept|gov|gen|sen|rep|[A-Z])\.\s*$/i;

function sentences(paragraph) {
  const out = [];
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(paragraph)) {
    if (out.length && ABBREVIATION.test(out.at(-1))) out[out.length - 1] += segment;
    else out.push(segment);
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
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut -= 1; // keep surrogate pairs whole
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function chunkText(text, max = MAX_CHUNK) {
  const chunks = [];
  for (const raw of text.split(/\n+/)) {
    const paragraph = raw.replace(/[\s\u200B\u00AD]+/g, (m) => (/\s/.test(m) ? ' ' : '')).trim();
    if (!/[\p{L}\p{N}]/u.test(paragraph)) continue; // nothing speakable
    let current = '';
    for (const piece of sentences(paragraph).flatMap((s) => splitLong(s, max))) {
      // The very first chunk is a single sentence so that speech starts sooner.
      const fits = current && chunks.length > 0 && current.length + piece.length < max;
      if (fits) current += ` ${piece}`;
      else {
        if (current) chunks.push(current);
        current = piece;
      }
    }
    if (current) chunks.push(current);
  }
  return chunks;
}
