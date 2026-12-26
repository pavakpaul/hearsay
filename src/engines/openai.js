// Any server that speaks the OpenAI audio API, including Kokoro-FastAPI.

const headers = ({ apiKey }) => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {});

const MAX_AUDIO = 50_000_000; // a section is under two minutes of speech
const MAX_OTHER = 1_000_000;

function explain(error, url) {
  if (error.name === 'AbortError') return error;
  if (error.name === 'TimeoutError') return new Error(`${new URL(url).host} took too long to answer.`);
  return new Error(`Could not reach ${new URL(url).host}. Is the server running?`);
}

// Reads the answer, but no more than `max` bytes.
async function readBody(response, max) {
  if (!response.body) return new Blob();
  const parts = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read().catch((error) => {
      throw explain(error, response.url);
    });
    if (done) return new Blob(parts, { type: response.headers.get('Content-Type') ?? '' });
    size += value.length;
    if (size > max) {
      reader.cancel().catch(() => {});
      throw new Error('The server sent far more data than expected.');
    }
    parts.push(value);
  }
}

async function request(url, options) {
  let response;
  try {
    response = await fetch(url, { credentials: 'omit', redirect: 'manual', ...options });
  } catch (error) {
    throw explain(error, url);
  }
  if (response.type === 'opaqueredirect') {
    // Following it could send the text somewhere the user didn't choose.
    throw new Error('The server redirects to another address. Enter that address instead.');
  }
  if (response.ok) return response;
  const body = await readBody(response, MAX_OTHER).then((blob) => blob.text(), () => '');
  let detail = '';
  try {
    const json = JSON.parse(body);
    detail = json.error?.message ?? json.detail?.message ?? json.detail ?? json.message ?? '';
  } catch {}
  if (typeof detail !== 'string') detail = JSON.stringify(detail);
  if (!detail && response.status === 401) detail = 'Check the API key.';
  throw new Error(`The server answered ${response.status}. ${detail}`.trim().slice(0, 300));
}

export async function synthesize(text, config, signal) {
  const response = await request(`${config.baseUrl}/audio/speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers(config) },
    body: JSON.stringify({ model: config.model, voice: config.voice, input: text, response_format: 'mp3' }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  });
  if (/^(text\/|application\/json)/.test(response.headers.get('Content-Type'))) {
    throw new Error('The server did not answer with audio. Check its address.');
  }
  const blob = await readBody(response, MAX_AUDIO);
  if (!blob.size) throw new Error('The server returned no audio.');
  return blob;
}

// Not part of the OpenAI API, but Kokoro-FastAPI and others offer it.
export async function listVoices(config) {
  const response = await request(`${config.baseUrl}/audio/voices`, {
    headers: headers(config),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await readBody(response, MAX_OTHER);
  let json;
  try {
    json = JSON.parse(await body.text());
  } catch {
    throw new Error('The server did not answer with a list of voices. Check its address.');
  }
  const list = Array.isArray(json) ? json : json.voices ?? json.data ?? [];
  return list.map((v) => (typeof v === 'string' ? v : v.id ?? v.voice_id ?? v.name)).filter(Boolean);
}
