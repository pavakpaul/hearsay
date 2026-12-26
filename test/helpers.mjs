import { once } from 'node:events';
import http from 'node:http';

export const until = async (check, what, ms = 10_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

function tone(seconds) {
  const samples = Math.round(8000 * seconds);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.sin(i / 3) * 5000, 44 + i * 2);
  return wav;
}

// A fake speech server without CORS headers, plus a page to read from.
const requests = [];
const fake = { failing: false, answer: 'audio', delay: 0, seconds: 0.8 };
const server = http.createServer(async (req, res) => {
  if (req.url === '/page') {
    res.setHeader('Content-Type', 'text/html');
    return res.end('<h1>Heading</h1><p>First sentence. Second sentence.</p><p>Another paragraph.</p>');
  }
  if (req.url === '/v1/audio/voices') return res.end(JSON.stringify({ voices: ['one', { id: 'two' }] }));
  if (req.method !== 'POST') return res.writeHead(404).end();
  let body = '';
  for await (const part of req) body += part;
  requests.push({ url: req.url, auth: req.headers.authorization, ...JSON.parse(body) });
  await new Promise((r) => setTimeout(r, fake.delay));
  if (fake.failing) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: { message: 'Bad voice' } }));
  }
  if (fake.answer === 'redirect') return res.writeHead(307, { Location: '/v1/elsewhere' }).end();
  if (fake.answer === 'page') {
    res.setHeader('Content-Type', 'text/html');
    return res.end('<p>Please log in');
  }
  res.setHeader('Content-Type', 'audio/wav');
  if (fake.answer === 'flood') {
    const part = Buffer.alloc(1_000_000);
    let sent = 0;
    for (; !res.destroyed && sent < 200e6; sent += part.length) if (!res.write(part)) await Promise.race(['drain', 'close'].map((event) => once(res, event)));
    fake.flooded = sent;
    return res.end();
  }
  if (fake.answer === 'noise') return res.end('not audio');
  res.end(tone(fake.seconds));
});

// Sections are requested side by side, so they can arrive in any order.
export const requested = (field) => Object.fromEntries(requests.map((r) => [r.input, r[field]]));

export async function startServer() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, fake, requests, server };
}

export async function step(name, run) {
  const start = Date.now();
  try {
    await run();
  } catch (error) {
    // Shown on the run's page on GitHub, where logs need signing in.
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=${name}::${error.message.replace(/\s+/g, ' ')}`);
    throw error;
  }
  console.log(`ok - ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
}
