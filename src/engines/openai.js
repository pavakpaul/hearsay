// Any server that speaks the OpenAI audio API, including Kokoro-FastAPI.

const headers = ({ apiKey }) => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {});

async function request(url, options) {
  let response;
  try {
    response = await fetch(url, { credentials: 'omit', redirect: 'manual', ...options });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    if (error.name === 'TimeoutError') throw new Error(`${new URL(url).host} took too long to answer.`);
    throw new Error(`Could not reach ${new URL(url).host}. Is the server running?`);
  }
  if (response.type === 'opaqueredirect') {
    // Following it could send the text somewhere the user didn't choose.
    throw new Error('The server redirects to another address. Enter that address instead.');
  }
  if (response.ok) return response;
  const body = await response.text().catch(() => '');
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
  const blob = await response.blob();
  if (!blob.size) throw new Error('The server returned no audio.');
  return blob;
}

// Not part of the OpenAI API, but Kokoro-FastAPI and others offer it.
export async function listVoices(config) {
  const response = await request(`${config.baseUrl}/audio/voices`, {
    headers: headers(config),
    signal: AbortSignal.timeout(10_000),
  });
  const json = await response.json().catch(() => {
    throw new Error('The server did not answer with a list of voices. Check its address.');
  });
  const list = Array.isArray(json) ? json : json.voices ?? json.data ?? [];
  return list.map((v) => (typeof v === 'string' ? v : v.id ?? v.voice_id ?? v.name)).filter(Boolean);
}
