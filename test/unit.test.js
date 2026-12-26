import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileName } from '../src/lib/mp3.js';
import { chunkText as chunk, MAX_CHUNK, splitPhonemes } from '../src/lib/text.js';
import { loadSettings, normalizeBaseUrl, originPattern, voiceFor } from '../src/lib/settings.js';

const chunkText = (text) => chunk(text).map((c) => c.text);

test('the first chunk is one sentence and later ones are packed', () => {
  assert.deepEqual(chunkText('One here. Two here. Three here.'), ['One here.', 'Two here. Three here.']);
});

test('abbreviations do not end a sentence', () => {
  assert.deepEqual(chunkText('Dr. Smith met J. Doe. They talked.'), ['Dr. Smith met J. Doe.', 'They talked.']);
});

test('words that look like abbreviations can end a sentence', () => {
  assert.deepEqual(chunkText('I said no. Then we left. See no. 5 there.'), ['I said no.', 'Then we left. See no. 5 there.']);
  assert.deepEqual(chunkText('Choose plan B. 今天天气很好。'), ['Choose plan B.', '今天天气很好。']);
  assert.deepEqual(chunkText('我们选 B. Then we left.'), ['我们选 B.', 'Then we left.']);
});

test('dates stay whole, and broken characters do no harm', () => {
  assert.deepEqual(chunkText('It opened on Jan. 5. We went.'), ['It opened on Jan. 5.', 'We went.']);
  assert.ok(chunkText(`\uD800 ${'a'.repeat(400)}`).length > 1);
});

test('endless abbreviations do not take endless time', () => {
  const start = performance.now();
  chunkText('A. '.repeat(160_000));
  assert.ok(performance.now() - start < 5000);
});

test('paragraphs stay separate, and unspeakable ones are dropped', () => {
  assert.deepEqual(chunkText('A heading\n\n * * * \nSome  body\ttext.'), ['A heading', 'Some body text.']);
  assert.deepEqual(chunkText(' \n--- '), []);
});

test('long text is split within the limit without losing anything', () => {
  for (const text of ['word '.repeat(400), 'clause here, '.repeat(100), 'x'.repeat(1000), '😀a'.repeat(500), '你好世界，'.repeat(200)]) {
    const chunks = chunkText(text);
    assert.ok(chunks.every((c) => c.length <= MAX_CHUNK && c.isWellFormed()));
    assert.equal(chunks.join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
  }
});

test('base URLs are normalized from whatever was pasted', () => {
  const cases = {
    'http://host:8880/web/': 'http://host:8880/v1',
    'host:8880': 'http://host:8880/v1',
    'api.example.com/openai/v1': 'https://api.example.com/openai/v1',
    '[2606:4700::1111]:8880': 'https://[2606:4700::1111]:8880/v1',
    '[::1]:8880': 'http://[::1]:8880/v1',
    '0.0.0.0:8880': 'http://0.0.0.0:8880/v1',
    '203.0.113.5:8880': 'https://203.0.113.5:8880/v1',
    '172.32.0.1': 'https://172.32.0.1/v1',
    '172.16.0.1': 'http://172.16.0.1/v1',
    '127.0.0.1:8880': 'http://127.0.0.1:8880/v1',
    'nas.local:8880': 'http://nas.local:8880/v1',
    '192.168.0.2:8880/web': 'http://192.168.0.2:8880/v1',
    'https://api.example.com/v1/audio/speech': 'https://api.example.com/v1',
    ' https://example.com/openai/v1/ ': 'https://example.com/openai/v1',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(normalizeBaseUrl(input), expected);
  for (const bad of ['', 'ftp://host', 'http://']) assert.throws(() => normalizeBaseUrl(bad));
});

test('origin patterns leave out the port', () => {
  assert.equal(originPattern('http://host:8880/v1'), 'http://host/*');
});

test('Chinese is cut into shorter chunks, and long phonemes are split', () => {
  assert.ok(chunkText('这是一个句子。'.repeat(60)).every((c) => c.length <= 90));
  const long = 'abc def, '.repeat(150).trim();
  const parts = splitPhonemes(long);
  assert.ok(parts.every((p) => p.length <= 500));
  assert.equal(parts.join(' '), long);
});

test('settings saved by version 0.1.0 keep their voice', async () => {
  const saved = { provider: 'browser', browser: { voice: 'bf_emma', mode: 'cpu' }, modelReady: { cpu: true } };
  globalThis.chrome = { storage: { local: { get: async () => saved } } };
  const { browser } = await loadSettings();
  delete globalThis.chrome;
  assert.equal(browser.language, 'b');
  assert.equal(browser.mode, 'cpu');
  assert.equal(voiceFor(browser, 'b'), 'bf_emma');
  assert.equal(voiceFor(browser, 'z'), 'zf_xiaoxiao');
});

test('the single server voice of version 0.2.0 moves to its language', async () => {
  const load = async (voice) => {
    globalThis.chrome = { storage: { local: { get: async () => ({ kokoro: { baseUrl: 'http://host/v1', voice } }) } } };
    const { kokoro } = await loadSettings();
    delete globalThis.chrome;
    return kokoro;
  };
  const chinese = await load('zm_yunxi');
  assert.equal(chinese.language, 'z');
  assert.equal(voiceFor(chinese, 'z'), 'zm_yunxi');
  assert.equal(voiceFor(chinese, 'a'), 'af_heart');
  assert.equal((await load(undefined)).language, 'a');
});

test('file names are safe', () => {
  assert.equal(fileName('What is a/b: "test"?'), 'What is a b test.mp3');
  assert.equal(fileName('你好，世界。'), '你好，世界。.mp3');
  assert.equal(fileName('...'), 'Hearsay.mp3');
});

test('short chunks hold about one sentence', () => {
  const sentence = 'Browsers can now run small neural networks on their own computers.';
  const chunks = chunk(`${sentence} ${sentence} Yes. No. Maybe.`, undefined, true).map((c) => c.text);
  assert.deepEqual(chunks, [sentence, `${sentence} Yes. No.`, 'Maybe.']);
  assert.ok(chunk('word '.repeat(200), undefined, true).every((c) => c.text.length <= 150));
});
