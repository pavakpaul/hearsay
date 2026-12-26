// Drives the built extension in Chromium. See "Develop" in the README.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { requested, startServer, step, until } from './helpers.mjs';

const { HEARSAY_SERVER, SCREENSHOTS } = process.env;
const suite = process.argv[2] ?? 'fake'; // fake, features, mishaps, server or kokoro; safe to run side by side
const { base, fake, requests, server } = await startServer();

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
  await popup.setViewportSize({ width: 360, height: 420 });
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
      await until(async () => /Heading/.test(await popup.textContent('#text .current').catch(() => '')), 'popup text');
      await shot(popup, 'popup-playing');
      await press('toggle');
      const paused = await until(async () => ((await state()).status === 'paused' ? state() : null), 'pause');
      await new Promise((r) => setTimeout(r, 1200));
      assert.deepEqual(await state(), paused, 'nothing advances while paused');
      await press('next');
      assert.equal((await state()).index, paused.index + 1);
      await press('toggle');
      await until(async () => (await state()).status === 'idle', 'the end');
      assert.deepEqual(Object.keys(requested('input')).sort(), ['Another paragraph.', 'First sentence. Second sentence.', 'Heading']);
    assert.equal(requests.length, 3);
    });

    await step('the popup shows the selection when it opens, and reads it', async () => {
      const open = async () => {
        await page.bringToFront(); // the popup is a tab here, and it reads the active one
        await popup.reload();
      };
      await page.evaluate(() => getSelection().removeAllRanges());
      await open();
      await until(async () => /Select some text/.test(await popup.textContent('#now')), 'the hint');
      assert.ok(await popup.isDisabled('#read'));
      await page.evaluate(() => getSelection().selectAllChildren(document.body));
      await open();
      await until(() => popup.isVisible('#text'), 'the selection');
      assert.deepEqual(await popup.locator('#text p').allTextContents(),
        ['Heading', 'First sentence. Second sentence.', 'Another paragraph.']);
      await shot(popup, 'popup-selection');
      await press('read');
      await until(async () => (await state()).status === 'playing', 'playback');
      await press('stop');
      await until(async () => (await state()).status === 'idle', 'stop');
    });

    await step('stop ends playback, and server errors are shown', async () => {
      await clickMenu();
      await until(async () => (await state()).status === 'playing', 'playback');
      await press('stop');
      await until(async () => (await state()).status === 'idle', 'stop');
      fake.failing = true;
      await page.evaluate(() => document.body.append('Not read before.')); // else its audio is reused
      await clickMenu();
      await until(async () => /400\. Bad voice/.test(await popup.textContent('#now')), 'error text');
      fake.failing = false;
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

  if (suite === 'features') {
    const readText = (text) => worker.evaluate((text) => {
      chrome.contextMenus.onClicked.dispatch({ selectionText: text }, { id: -1 });
    }, text);
    const lastVoice = async (text) => {
      requests.length = 0;
      await readText(text);
      // Requests of the previous reading may still come in.
      return (await until(() => requests.find((r) => text.startsWith(r.input)), 'a request')).voice;
    };

    await step('a Kokoro server uses the voice saved for each language', async () => {
      await options.check('[value=kokoro]');
      await options.fill('#baseUrl', base);
      assert.equal(await options.inputValue('#voice'), 'af_heart');
      await options.fill('#voice', 'af_bella');
      await options.selectOption('#language', 'z');
      assert.equal(await options.inputValue('#voice'), 'zf_xiaoxiao');
      await options.focus('#baseUrl');
      await options.focus('#voice');
      assert.equal(await options.inputValue('#voice'), '', 'empty, so that all voices are suggested');
      assert.equal(await options.locator('#voices option').count(), 8);
      await options.focus('#baseUrl');
      assert.equal(await options.inputValue('#voice'), 'zf_xiaoxiao', 'unchanged after leaving');
      await options.fill('#voice', 'zm_yunxi');
      await shot(options, 'setup-kokoro');
      await options.click('#save');
      await status(/select text on any page/);
      assert.equal(requests[0].voice, 'zm_yunxi');
      assert.ok('你好！' in requested('input'));
      requests.length = 0;
      await options.click('#save');
      await until(() => requests.length, 'testing again to use the server, not old audio');
      assert.equal(await lastVoice('This is a perfectly ordinary English sentence about the weather today.'), 'af_bella');
      assert.equal(await lastVoice('今天天气很好，我们一起去公园散步吧。'), 'zm_yunxi');
      assert.equal(await lastVoice('これは日本語の文章です。今日は天気がいいですね。'), 'jf_alpha');
      assert.equal(await lastVoice('你好'), 'zm_yunxi', 'short text');
      requests.length = 0;
      await readText('An English paragraph.\n今天天气很好。\nBack to English.');
      const expected = { 'An English paragraph.': 'af_bella', '今天天气很好。': 'zm_yunxi', 'Back to English.': 'af_bella' };
      await until(() => Object.keys(expected).every((text) => text in requested('voice')), 'three sections');
      for (const [text, voice] of Object.entries(expected)) assert.equal(requested('voice')[text], voice);
      await options.uncheck('#matchLanguage');
      await options.click('#save');
      await status(/select text on any page/);
      assert.equal(await lastVoice('This is a perfectly ordinary English sentence about the weather today.'), 'zm_yunxi');
      await press('stop');
    });

    await step('scrolling over the speed slider changes and saves the speed', async () => {
      await popup.bringToFront();
      await popup.hover('#speed');
      const speed = () => popup.inputValue('#speed');
      await popup.mouse.wheel(0, -100);
      await until(async () => (await speed()) === '1.1', 'faster');
      await popup.mouse.wheel(0, 100);
      await until(async () => (await speed()) === '1', 'normal');
      await popup.mouse.wheel(0, 100);
      await until(async () => (await speed()) === '0.9', 'slower');
      await until(async () => (await worker.evaluate(() => chrome.storage.local.get('speed'))).speed === 0.9, 'saving');
      assert.equal(await popup.textContent('#speed-value'), '0.9×');
    });

    await step('the popup keeps its layout while the highlight follows the speech', async () => {
      await readText(Array.from({ length: 6 }, (_, i) => `Section ${i}. ${'More words to fill it. '.repeat(i * 2)}`).join('\n'));
      const seen = new Map();
      await until(async () => {
        const now = await popup.evaluate(() => {
          const part = document.querySelector('#text .current');
          if (!part) return null;
          const [box, inner] = [document.getElementById('text'), part].map((e) => e.getBoundingClientRect());
          const toggle = document.getElementById('toggle').getBoundingClientRect();
          return { text: part.textContent, layout: [box.height, toggle.top], visible: inner.top < box.bottom && inner.bottom > box.top };
        });
        if (now) seen.set(now.text, now);
        if (seen.size === 5) await shot(popup, 'popup-highlight');
        return seen.size >= 6;
      }, 'all sections', 15_000);
      assert.equal(new Set([...seen.values()].map((s) => String(s.layout))).size, 1, 'nothing moves');
      await until(() => popup.evaluate(() => {
        const [box, part] = ['#text', '#text .current'].map((q) => document.querySelector(q)?.getBoundingClientRect());
        return !part || (part.top >= box.top - 1 && part.top < box.bottom);
      }), 'the highlight to scroll into view');
      await until(async () => (await state()).status === 'idle', 'the end');
    });

    await step('audio downloads as one MP3, reusing what was already generated', async () => {
      const downloads = join(dir, 'downloads');
      await mkdir(downloads);
      const cdp = await context.newCDPSession(popup);
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
      const mp3s = async () => (await readdir(downloads)).filter((name) => name.endsWith('.mp3'));
      requests.length = 0;
      await clickMenu();
      await until(async () => (await state())?.status === 'playing', 'playback');
      await press('save');
      await until(async () => /Saved to your downloads/.test(await popup.textContent('#source')), 'the note');
      await shot(popup, 'popup-saved');
      const [name] = await until(async () => ((await mp3s()).length && (await readFile(join(downloads, (await mp3s())[0]))).length ? mp3s() : null), 'the file');
      assert.equal(name, 'Heading.mp3');
      const file = (await readFile(join(downloads, name))).toString('base64');
      const seconds = await popup.evaluate(async (data) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        return (await new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes.buffer)).duration;
      }, file);
      assert.ok(Math.abs(seconds - 2.4) < 0.2, `three clips of 0.8 s, got ${seconds}`);
      await until(async () => (await state()).status === 'idle', 'the end');
      assert.equal(requests.length, 3, 'each chunk was generated once');
    });

    await step('a download survives stopping, can be cancelled, and reports errors', async () => {
      const text = (n) => Array.from({ length: n }, (_, i) => `Paragraph ${i}.`).join('\n');
      const player = (type, request) => worker.evaluate(
        ([type, request]) => chrome.runtime.sendMessage({ target: 'player', type, ...request }), [type, request]);
      const config = { baseUrl: `${base}/v1`, model: 'm', voice: 'v' };
      const request = { text: text(40), provider: 'custom', config };
      fake.delay = 50;
      await player('play', { ...request, speed: 1, wakeDelay: 0 });
      await player('save', {});
      await player('stop', {});
      await until(async () => (await state()).saveNote?.text === 'Saved to your downloads.', 'the save');
      await player('save', { request: { ...request, text: text(60) } });
      await until(async () => (await state()).saving?.done > 2, 'progress');
      await shot(popup, 'popup-saving');
      await press('save');
      await until(async () => !(await state()).saving, 'cancelling');
      assert.equal((await state()).saveNote, undefined);
      fake.failing = true;
      await player('save', { request: { ...request, text: text(3) } });
      await until(async () => /Could not save the audio.*Bad voice/.test(await popup.textContent('#source')), 'error');
      fake.failing = false;
    });
  }

  if (suite === 'mishaps') {
    const readText = (text) => worker.evaluate((text) => {
      chrome.contextMenus.onClicked.dispatch({ selectionText: text }, { id: -1 });
    }, text);
    const shows = (pattern) => until(async () => pattern.test(await popup.textContent('#now')), String(pattern));
    const badge = () => worker.evaluate(() => chrome.action.getBadgeText({}));

    await step('an API key is not sent to another server', async () => {
      await options.check('[value=custom]');
      await options.fill('#baseUrl', base);
      await options.fill('#apiKey', 'secret');
      await options.click('#save');
      await status(/select text on any page/);
      await options.fill('#baseUrl', `${base}/v1`);
      await options.locator('#baseUrl').blur();
      assert.equal(await options.inputValue('#apiKey'), 'secret', 'the same server');
      const change = async (address) => {
        await options.fill('#baseUrl', address);
        await options.locator('#baseUrl').blur();
      };
      const key = () => options.inputValue('#apiKey');
      await change('http://127.0.0.1:1/v1');
      assert.equal(await key(), '', 'another port is another server');
      await options.click('#save');
      await status(/key was cleared.*continue without/);
      await options.fill('#apiKey', 'typed');
      await change(base);
      assert.equal(await key(), 'typed', 'not used yet');
      await options.click('#load-voices');
      await status(/Found 2 voices/);
      await change('http://127.0.0.1:1/v1');
      assert.equal(await key(), '', 'used with the previous server');
      await options.reload();
      await until(() => options.isVisible('#form'), 'the settings');
      await change('');
      await options.check('[value=openai]');
      await options.check('[value=custom]');
      await change('http://127.0.0.1:1/v1');
      assert.equal(await key(), '', 'also by way of an empty address and another source');
      await options.reload();
      await until(() => options.isVisible('#form'), 'the settings');
      await options.fill('#baseUrl', 'api.example.com');
      await options.locator('#baseUrl').blur();
      assert.equal(await options.inputValue('#apiKey'), '');
      assert.match(await options.textContent('#status'), /key was cleared/);
      await options.fill('#apiKey', 'new');
      await options.fill('#baseUrl', 'api2.example.com');
      await options.locator('#baseUrl').blur();
      assert.equal(await options.inputValue('#apiKey'), 'new', 'typed just now, for the new server');
      await options.reload();
      await until(() => options.isVisible('#form'), 'the settings');
      assert.equal(await options.inputValue('#apiKey'), 'secret', 'what was saved is still there');
    });

    await step('scripts in web pages can reach neither the settings nor the player', async () => {
      const result = await worker.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async () => [
            await chrome.storage.local.get(null).then((all) => Object.keys(all).length, () => 'refused'),
            await chrome.runtime.sendMessage({ target: 'player', type: 'state' }).then((reply) => reply ?? 'ignored', () => 'refused'),
          ],
        });
        return result;
      }, `${base}/page`.replace(/:\d+/, ''));
      assert.equal(result[0], 'refused');
      assert.match(String(result[1]), /ignored|refused/);
    });

    await step('answers that are not audio are explained, and trying again works', async () => {
      for (const [answer, message] of [
        ['page', /did not answer with audio/], ['redirect', /redirects to another address/], ['noise', /not audio that this browser/], ['flood', /far more data than expected/],
      ]) {
        fake.answer = answer;
        await readText('The same text.');
        await shows(message);
      }
      fake.answer = 'audio';
      await readText('The same text.');
      await until(async () => (await state()).status === 'playing', 'playback');
      await until(async () => (await state()).status === 'idle', 'the end');
      assert.ok(!requests.some(({ url }) => url.includes('elsewhere')));
      await until(() => fake.flooded, 'the flood to be cut off');
      assert.ok(fake.flooded < 100e6, `${fake.flooded} bytes were taken`);
    });

    await step('an error waits until the popup is opened', async () => {
      await popup.goto('about:blank');
      await worker.evaluate(() => (chrome.action.openPopup = async () => {})); // else it opens by itself
      await readText('---');
      await until(async () => (await badge()) === '!', 'the badge');
      await popup.goto(`${origin}/popup.html`);
      await shows(/no text to read/);
      await until(async () => (await badge()) === '', 'the badge to go');
      await popup.reload();
      await until(async () => !/no text to read/.test(await popup.textContent('#now')), 'the error to go');
    });

    await step('an error during playback leaves the controls and a download alone', async () => {
      await page.bringToFront();
      await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('h1')));
      await popup.reload();
      fake.seconds = 3;
      await readText('Long enough. To see both.');
      await until(async () => (await state()).status === 'playing', 'playback');
      await until(() => popup.isVisible('#controls'), 'the controls');
      await readText('---');
      // The player refuses this one itself, so playback ends; the menu's own errors don't end it.
      await shows(/no text to read/);
      await readText('Long enough. To see both.');
      await until(() => popup.isVisible('#controls'), 'the controls again');
      assert.ok(!(await popup.isVisible('#now')), 'the old error is gone');
      await options.evaluate(() => chrome.storage.local.set({ provider: 'kokoro', kokoro: { baseUrl: 'http://127.0.0.1/v1' } }));
      await readText('안녕하세요');
      await shows(/can't read the language/);
      assert.ok(await popup.isVisible('#controls'));
      assert.equal((await state()).status, 'playing');
      await press('stop');
      await until(async () => (await popup.textContent('#text')) === 'Heading', 'the selection, which the buttons are for');
      fake.seconds = 0.8;
      await options.evaluate(() => chrome.storage.local.set({ provider: 'custom' }));
    });

    await step('an old error does not return with a download', async () => {
      fake.failing = true;
      await readText('Fails at first.');
      await shows(/Bad voice/);
      fake.failing = false;
      await press('save');
      await until(async () => /Saved to your downloads/.test(await popup.textContent('#source')), 'the note');
      assert.ok(!(await popup.isVisible('#now')));
      assert.equal(await badge(), '');
    });

    await step('changing servers ends a download from the old one', async () => {
      fake.delay = 300;
      await worker.evaluate((text) => chrome.runtime.sendMessage({ target: 'player', type: 'save', request: {
        text, provider: 'custom', config: { baseUrl: `${text.split(' ')[0]}/v1`, model: 'm', voice: 'v' },
      } }), `${base} One.\nTwo.\nThree.\nFour.\nFive.\nSix.\nSeven.\nEight.`);
      await until(async () => (await state()).saving, 'the download');
      await options.evaluate(() => chrome.runtime.sendMessage({ target: 'player', type: 'leaveServer', baseUrl: 'http://other/v1' }));
      assert.ok(!(await state()).saving);
      const sent = requests.length;
      await new Promise((r) => setTimeout(r, 1000));
      assert.equal(requests.length, sent);
      fake.delay = 0;
    });

    await step('closing the settings during a download does not leave the old server in use', async () => {
      await options.check('[value=browser]');
      await options.selectOption('#mode', 'compact');
      fake.seconds = 1;
      await readText('One is read. Two is not sent. Three is not sent. Four is not sent. '.replaceAll('. ', '.\n').repeat(5));
      await until(async () => (await state()).status === 'playing', 'playback from the old server');
      await options.bringToFront();
      await options.click('#save');
      await until(async () => (await state()).status !== 'playing', 'the old reading to stop');
      const sent = requests.length;
      await new Promise((r) => setTimeout(r, 1500));
      assert.equal(requests.length, sent, 'nothing more goes to the old server');
      assert.ok(await options.isDisabled('[value=custom]'), 'nothing can be changed meanwhile');
      await new Promise((r) => setTimeout(r, 300));
      await options.close();
      requests.length = 0;
      await readText('Private text.');
      await until(() => context.pages().find((p) => p.url().endsWith('/options.html')), 'the settings to open');
      assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get('provider')).provider), 'browser');
      assert.equal(requests.length, 0);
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
      if (!'az'.includes(language)) return;
      // Whichever was chosen, the text decides; Japanese should ask for setup.
      const voiceUsed = (text) => worker.evaluate((text) => new Promise((resolve) => {
        const original = chrome.runtime.sendMessage;
        const finish = (voice) => {
          clearTimeout(timer);
          chrome.runtime.sendMessage = original;
          resolve(voice);
        };
        const timer = setTimeout(() => finish('none'), 500);
        chrome.runtime.sendMessage = async (message) => {
          if (message.type === 'play') finish(message.config.voice);
        };
        const tab = { id: -1 };
        chrome.contextMenus.onClicked.dispatch({ selectionText: text }, tab);
      }), text);
      assert.equal(await voiceUsed('This is a perfectly ordinary English sentence about the weather today.'), 'af_heart');
      assert.equal(await voiceUsed('今天天气很好，我们一起去公园散步吧。'), 'zf_xiaoxiao');
      assert.equal(await voiceUsed('你好'), 'zf_xiaoxiao');
      assert.equal(await voiceUsed('Read aloud'), 'af_heart');
      await worker.evaluate(() => chrome.contextMenus.onClicked.dispatch({ selectionText: '重庆的音乐。Good music.' }, { id: -1 }));
      await until(async () => (await state())?.status === 'playing', 'mixed text to play', 20_000);
      await until(async () => (await state()).status === 'idle', 'mixed text to finish', 20_000);
      assert.equal(await voiceUsed('これは日本語の文章です。今日は天気がいいですね。'), 'none');
      await worker.evaluate(() => chrome.contextMenus.onClicked.dispatch({ selectionText: 'これは日本語です。' }, { id: -1 }));
      await until(async () => /To read Japanese, choose it once/.test(await popup.textContent('#now')), 'the error');
      if (language !== 'a') return;

      const sentences = 'One two three four. Two three four five. Three four five six. Four five six seven. Five six seven eight. ';
      await worker.evaluate((text) => chrome.contextMenus.onClicked.dispatch({ selectionText: text }, { id: -1 }), sentences.replaceAll('. ', '.\n').repeat(3));
      await until(async () => (await state())?.status === 'playing', 'playback', 20_000);
      for (let i = 0; i < 9; i++) await press('next');
      const skipped = Date.now();
      await until(async () => (await state()).status === 'playing', 'the section skipped to', 20_000);
      console.log(`  after skipping 9 sections, speech after ${Date.now() - skipped} ms`);
      await press('stop');

      // As phonemes, this is far longer than what the model takes at once.
      const seconds = await options.evaluate((text) => new Promise((resolve, reject) => {
        const engine = new Worker('kokoro-worker.js', { type: 'module' });
        engine.onmessage = ({ data }) => {
          if (data.error) reject(new Error(data.error));
          if (data.value) resolve((data.value.size - 44) / 4 / 24000);
        };
        engine.postMessage({ type: 'generate', text, voice: 'af_heart', mode: 'compact' });
      }), 'NASA, FBI, CIA, HTTP, HTML, WWW and XML. '.repeat(7));
      console.log(`  a long section became ${seconds.toFixed(1)} s of speech`);
      assert.ok(seconds > 36, 'nothing is cut off');
    });
  }

  assert.deepEqual(errors, []);
} finally {
  await context.close();
  server.close();
  await rm(dir, { recursive: true, force: true });
}
