import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkText, MAX_CHUNK } from '../src/lib/text.js';
import { normalizeBaseUrl, originPattern } from '../src/lib/settings.js';

test('the first chunk is one sentence and later ones are packed', () => {
  assert.deepEqual(chunkText('One here. Two here. Three here.'), ['One here.', 'Two here. Three here.']);
});

test('abbreviations do not end a sentence', () => {
  assert.deepEqual(chunkText('Dr. Smith met J. Doe. They talked.'), ['Dr. Smith met J. Doe.', 'They talked.']);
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
