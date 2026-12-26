// Drives the built extension in Chromium. See "Develop" in the README.
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const { HEARSAY_SERVER, SCREENSHOTS } = process.env;
const suite = process.argv[2] ?? 'fake'; // fake, server or kokoro; safe to run side by side
const until = async (check, what, ms = 10_000) => {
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
let failing = false;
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
  if (failing) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: { message: 'Bad voice' } }));
  }
  res.setHeader('Content-Type', 'audio/wav');
  res.end(tone(0.8));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// Permission prompts can't be clicked in a test, so grant access up front.
const dir = await mkdtemp(join(tmpdir(), 'hearsay-'));
await cp('dist', join(dir, 'ext'), { recursive: true });
const manifest = JSON.parse(await readFile(join(dir, 'ext/manifest.json')));
manifest.host_permissions = ['http://*/*'];
await writeFile(join(dir, 'ext/manifest.json'), JSON.stringify(manifest));

const context = await chromium.launchPersistentContext(join(dir, 'profile'), {
  channel: 'chromium',
  args: [`--disable-extensions-except=${dir}/ext`, `--load-extension=${dir}/ext`, '--mute-audio'],
});

async function step(name, run) {
  const start = Date.now();
  await run();
  console.log(`ok - ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
}

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
  const origin = worker.url().replace('/background.js', '');
  const errors = [];
  const watchErrors = (page) => page.on('pageerror', (e) => errors.push(e.message));

  const options = await until(() => context.pages().find((p) => p.url().endsWith('/options.html')), 'setup page');
  watchErrors(options);
  const status = (pattern, ms) =>
    until(async () => pattern.test(await options.textContent('#status')), `status ${pattern}`, ms).catch(async (e) => {
      throw new Error(`${e.message}; it was "${await options.textContent('#status')}"`);
    });
  const page = await context.newPage();
  await page.goto(`${base}/page`);
  const popup = await context.newPage();
  watchErrors(popup);
  await popup.setViewportSize({ width: 320, height: 260 });
  await popup.goto(`${origin}/popup.html`);
  const state = () => worker.evaluate(async () => (await chrome.runtime.sendMessage({ target: 'player', type: 'state' }).catch(() => null))?.value);
  // Playwright's own click is slow in background tabs, which skews timings.
  const press = (id) => popup.evaluate((id) => document.getElementById(id).click(), id);
  const shot = (p, name) => SCREENSHOTS && p.screenshot({ path: join(SCREENSHOTS, `${name}.png`), fullPage: true });

  const clickMenu = async () => {
    await page.bringToFront();
    await page.evaluate(() => getSelection().selectAllChildren(document.body));
    await worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      chrome.contextMenus.onClicked.dispatch({ menuItemId: 'read', frameId: 0, selectionText: 'fallback' }, tab);
    }, `${base}/page`.replace(/:\d+/, ''));
  };

  await step('the setup page opens on install with the browser voice selected', async () => {
    assert.ok(await options.isChecked('[value=browser]'));
    assert.match(await options.textContent('#save'), /Download model/);
    assert.equal(await options.inputValue('#browser-voice'), 'af_heart');
    await shot(options, 'setup-browser');
  });

  if (suite === 'fake') {
    await step('setting up a server lists voices and plays a test', async () => {
      await options.check('[value=custom]');
      await options.fill('#baseUrl', `${base}/web/`);
      await options.fill('#apiKey', 'secret');
      await options.click('#load-voices');
      await status(/Found 2 voices/);
      await options.fill('#voice', 'two');
      await shot(options, 'setup-server');
      await options.click('#save');
      await status(/select text on any page/);
      assert.equal(requests[0].url, '/v1/audio/speech');
      assert.equal(requests[0].auth, 'Bearer secret');
      assert.equal(requests[0].voice, 'two');
    });

    await step('the menu reads the selection in chunks, and controls work', async () => {
      requests.length = 0;
      await clickMenu();
      await until(async () => (await state())?.status === 'playing', 'playback');
      await until(async () => /Heading/.test(await popup.textContent('#now')), 'popup text');
      await shot(popup, 'popup-playing');
      await press('toggle');
      const paused = await until(async () => ((await state()).status === 'paused' ? state() : null), 'pause');
      await new Promise((r) => setTimeout(r, 1200));
      assert.deepEqual(await state(), paused, 'nothing advances while paused');
      await press('next');
      assert.equal((await state()).index, paused.index + 1);
      await press('toggle');
      await until(async () => (await state()).status === 'idle', 'the end');
      assert.deepEqual(requests.map((r) => r.input), ['Heading', 'First sentence. Second sentence.', 'Another paragraph.']);
    });

    await step('stop ends playback, and server errors are shown', async () => {
      await clickMenu();
      await until(async () => (await state()).status === 'playing', 'playback');
      await press('stop');
      await until(async () => (await state()).status === 'idle', 'stop');
      failing = true;
      await clickMenu();
      await until(async () => /400\. Bad voice/.test(await popup.textContent('#now')), 'error text');
      assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '!');
      failing = false;
    });

    await step('the wake-up delay holds back speech, also after a pause', async () => {
      const playing = async (start) => {
        const from = Date.now();
        await start();
        await until(async () => (await state())?.status === 'playing', 'playback');
        return Date.now() - from;
      };
      const normal = await playing(clickMenu);
      await press('stop');
      await options.bringToFront();
      await options.selectOption('#wakeDelay', '1.5');
      await shot(options, 'setup-delay');
      await options.click('#save');
      await status(/select text on any page/);
      const delayed = await playing(clickMenu);
      await press('toggle');
      const resumed = await playing(() => press('toggle'));
      console.log(`  start ${normal} ms, with delay ${delayed} ms, resume ${resumed} ms`);
      assert.ok(normal < 1000 && delayed > 1400 && resumed > 1400 && resumed < 2500);
      await until(async () => (await state()).index === 1, 'the next chunk');
      const next = Date.now();
      await until(async () => (await state()).status === 'playing', 'the next chunk to play');
      assert.ok(Date.now() - next < 500, 'only the start is delayed');
      // Pausing and resuming during the wait must not leave it stuck.
      await press('stop');
      await clickMenu();
      await until(async () => (await state()).status === 'loading', 'loading');
      await press('toggle');
      await press('toggle');
      await until(async () => (await state()).status === 'idle', 'the end');
    });
  }

  if (suite === 'server') {
    assert.ok(HEARSAY_SERVER, 'Set HEARSAY_SERVER');
    await step('a real server works', async () => {
      await options.check('[value=kokoro]');
      await options.fill('#baseUrl', HEARSAY_SERVER);
      await options.click('#load-voices');
      await status(/Found \d+ voices/);
      await options.click('#save');
      await status(/Playing/, 20_000);
      await status(/select text on any page/, 20_000);
    });
  }

  if (suite === 'kokoro') {
    await step('Kokoro downloads and speaks in the browser', async () => {
      await options.check('[value=browser]');
      await options.selectOption('#mode', process.argv[3] ?? 'compact');
      const language = process.argv[4] ?? 'a';
      await options.selectOption('#language', language);
      await shot(options, `setup-language-${language}`);
      await options.click('#save');
      await status(/Saved\. Generating/, 100_000);
      const start = Date.now();
      await status(/Playing/, 60_000);
      console.log(`  first audio after ${Date.now() - start} ms`);
      await status(/select text on any page/, 30_000);
      if (language !== 'z') return;
      // With Chinese set up, English text should switch to an English voice, and Japanese should ask for setup.
      const voiceUsed = (text) => worker.evaluate((text) => new Promise((resolve) => {
        const original = chrome.runtime.sendMessage;
        chrome.runtime.sendMessage = async (message) => {
          if (message.type === 'play') resolve(message.config.voice);
        };
        const tab = { id: -1 };
        chrome.contextMenus.onClicked.dispatch({ selectionText: text }, tab);
        setTimeout(() => { chrome.runtime.sendMessage = original; resolve('none'); }, 500);
      }), text);
      assert.equal(await voiceUsed('This is a perfectly ordinary English sentence about the weather today.'), 'af_heart');
      assert.equal(await voiceUsed('今天天气很好，我们一起去公园散步吧。'), 'zf_xiaoxiao');
      assert.equal(await voiceUsed('これは日本語の文章です。今日は天気がいいですね。'), 'none');
      assert.match(await worker.evaluate(() => chrome.action.getTitle({})), /To read Japanese, choose it once/);
    });
  }

  assert.deepEqual(errors, []);
} finally {
  await context.close();
  server.close();
  await rm(dir, { recursive: true, force: true });
}
