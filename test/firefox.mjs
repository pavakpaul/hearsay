// Drives the built extension in Firefox:
//   node test/firefox.mjs [fake | server | kokoro [mode] [language]]
// Needs geckodriver on the PATH. FIREFOX and GECKODRIVER can name other binaries.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Builder } from 'selenium-webdriver';
import firefox from 'selenium-webdriver/firefox.js';
import { requested, startServer, step, until } from './helpers.mjs';

const { FIREFOX, GECKODRIVER, HEARSAY_SERVER, SCREENSHOTS } = process.env;
const [suite = 'fake', mode = 'compact', language = 'a'] = process.argv.slice(2);
const { base, fake, requests, server } = await startServer();
fake.seconds = 4; // without a sound card, Firefox ends clips about 2 s early

const dir = await mkdtemp(join(tmpdir(), 'hearsay-'));
await cp('dist-firefox', join(dir, 'ext'), { recursive: true });
execFileSync('zip', ['-qr', '../ext.xpi', '.'], { cwd: join(dir, 'ext') });

const options = new firefox.Options()
  .addArguments('-headless')
  .setPreference('extensions.webextOptionalPermissionPrompts', false) // grants without asking
  .setPreference('extensions.background.idle.timeout', 12_000) // stricter than the usual 30 s
  .setPreference('browser.download.folderList', 2)
  .setPreference('browser.download.dir', dir);
if (FIREFOX) options.setBinary(FIREFOX);
const service = new firefox.ServiceBuilder(GECKODRIVER).addArguments('--allow-system-access');
const driver = await new Builder().forBrowser('firefox').setFirefoxOptions(options).setFirefoxService(service).build();

try {
  await driver.manage().setTimeouts({ script: 100_000 });
  await driver.installAddon(join(dir, 'ext.xpi'), true);
  const [setupTab] = await driver.getAllWindowHandles(); // the setup page opens in the blank tab
  await until(async () => /options\.html$/.test(await driver.getCurrentUrl()), 'the setup page');
  const tabs = { options: setupTab };

  const on = async (tab, script, ...args) => {
    await driver.switchTo().window(tab);
    return driver.executeScript(script, ...args);
  };
  const set = (id, value) => on(tabs.options, `
    const field = document.getElementById(arguments[0]);
    field.value = arguments[1];
    field.dispatchEvent(new Event('input', { bubbles: true }));`, id, value);
  const click = async (tab, selector) => {
    await driver.switchTo().window(tab);
    await driver.findElement({ css: selector }).click(); // a real click, as permission requests need
  };
  const text = (tab, selector) => on(tab, 'return document.querySelector(arguments[0])?.textContent ?? ""', selector);
  const status = (pattern, ms = 20_000) =>
    until(async () => pattern.test(await text(tabs.options, '#status')), `status ${pattern}`, ms).catch(async (e) => {
      throw new Error(`${e.message}; it was "${await text(tabs.options, '#status')}"`);
    });
  const message = async (target, type, data = {}) => {
    await driver.switchTo().window(tabs.options);
    return driver.executeAsyncScript(`
      const [message, done] = arguments;
      chrome.runtime.sendMessage(message).then((reply) => done(reply?.error ?? reply?.value), (e) => done(String(e)));`,
      { target, type, ...data });
  };
  const state = () => message('player', 'state');

  await until(() => on(tabs.options, 'return Boolean(document.querySelector("#language option"))'), 'the setup page to load');

  if (suite === 'fake') {
    await step('setting up a server asks for access and plays a test', async () => {
      await click(tabs.options, '[value=kokoro]');
      await set('baseUrl', base);
      await click(tabs.options, '#save');
      await status(/select text on any page/);
      assert.equal(requests[0].voice, 'af_heart');
    });

    await on(tabs.options, 'chrome.tabs.create({ url: "popup.html" })');
    tabs.popup = await until(
      async () => (await driver.getAllWindowHandles()).find((h) => h !== tabs.options), 'popup');

    await step('the toolbar button shows and reads the selection', async () => {
      requests.length = 0;
      // The popup closes when another tab is used, so the setup page watches it from behind.
      await on(tabs.options, `window.seen = [];
        const timer = setInterval(() => {
          const popup = chrome.extension.getViews({ type: 'popup' })[0]?.document;
          const read = popup?.getElementById('read');
          if (!read || read.disabled) return;
          clearInterval(timer);
          seen.push(...[...popup.querySelectorAll('#text p')].map((p) => p.textContent));
          read.click();
        }, 200);`);
      await driver.switchTo().newWindow('tab');
      // Setup gave access to 127.0.0.1. Here, only the click on the button gives access.
      await driver.get(`${base.replace('127.0.0.1', 'localhost')}/page`);
      await driver.executeScript('getSelection().selectAllChildren(document.body)');
      await driver.setContext('chrome');
      await driver.executeScript('document.querySelector(".webextension-browser-action[id^=hearsay]").click()');
      await driver.setContext('content');
      await until(() => 'Heading' in requested('input'), 'a request');
      assert.deepEqual(await on(tabs.options, 'return seen'),
        ['Heading', 'First sentence. Second sentence.', 'Another paragraph.']);
      await message('player', 'stop');
    });

    await step('the selection is read, with controls and highlighting', async () => {
      requests.length = 0;
      await message('background', 'read', { text: 'Heading\nFirst sentence. Second sentence.' });
      await until(async () => /Heading/.test(await text(tabs.popup, '#text .current')), 'the highlight');
      await until(async () => (await state()).status === 'idle', 'the end', 20_000);
    });

    await step('mixed text switches voice, and the popup follows', async () => {
      requests.length = 0;
      await message('background', 'read', { text: 'An English paragraph.\n今天天气很好。\nBack to English.' });
      await until(async () => (await text(tabs.popup, '#text .current')) === '今天天气很好。', 'the highlight');
      if (SCREENSHOTS) await writeFile(join(SCREENSHOTS, 'firefox-popup.png'), await driver.takeScreenshot(), 'base64');
      await click(tabs.popup, '#toggle');
      await until(async () => (await state()).status === 'paused', 'pause');
      await click(tabs.popup, '#toggle');
      await until(async () => (await state()).status === 'idle', 'the end', 20_000);
      assert.deepEqual(requested('voice'), {
        'An English paragraph.': 'af_heart', '今天天气很好。': 'zf_xiaoxiao', 'Back to English.': 'af_heart',
      });
    });

    await step('audio downloads as an MP3', async () => {
      await message('background', 'read', { text: 'Save this. And this.' });
      await click(tabs.popup, '#save');
      const size = async () => (await readFile(join(dir, 'Save this.mp3')).catch(() => '')).length;
      await until(async () => (await size()) > 10_000, 'the file');
    });

    await step('the background page survives a section longer than its idle limit', async () => {
      fake.seconds = 20;
      await message('background', 'read', { text: 'One long section.' });
      await until(async () => (await state()).status === 'playing', 'playback');
      const start = Date.now();
      await new Promise((r) => setTimeout(r, 17_000)); // no messages meanwhile
      assert.equal((await state()).status, 'playing');
      await until(async () => (await state()).status === 'idle', 'the end', 20_000);
      assert.ok(Date.now() - start > 17_500);
    });
  }

  if (suite === 'server') {
    assert.ok(HEARSAY_SERVER, 'Set HEARSAY_SERVER');
    await step('a real server works', async () => {
      await click(tabs.options, '[value=kokoro]');
      await set('baseUrl', HEARSAY_SERVER);
      await click(tabs.options, '#load-voices');
      await status(/Found \d+ voices/);
      await click(tabs.options, '#save');
      await status(/select text on any page/, 20_000);
      await message('background', 'read', { text: 'An English sentence. 今天天气很好。' });
      await until(async () => (await state()).index === 1, 'the Chinese part', 20_000);
      await until(async () => (await state()).status === 'idle', 'the end', 20_000);
    });
  }

  if (suite === 'kokoro') {
    await step('Kokoro keeps up with playback in the browser', async () => {
      await set('mode', mode);
      await set('language', language);
      await click(tabs.options, '#save');
      await status(/Saved\. Generating/, 100_000);
      await status(/select text on any page/, 40_000);
      const sentence = language === 'z'
        ? '今天天气很好，我们一起去公园散步，然后在湖边喝茶。'
        : 'Browsers can now run small neural networks on their own computers.';
      await driver.switchTo().window(tabs.options);
      const events = await driver.executeAsyncScript(`
        const [text, done] = arguments;
        const start = Date.now();
        const events = [];
        chrome.runtime.onMessage.addListener(({ type, state }) => {
          if (type !== 'state') return;
          events.push([Date.now() - start, state.status, state.index]);
          if (['idle', 'error'].includes(state.status) && events.length > 2) done(events);
        });
        chrome.runtime.sendMessage({ target: 'background', type: 'read', text });`, Array(6).fill(sentence).join(' '));
      const waits = [];
      events.forEach(([time, name], i) => name === 'loading' && events[i + 1] && waits.push(events[i + 1][0] - time));
      console.log(`  waited before each section (ms): ${waits.join(', ')}`);
      assert.equal(events.at(-1)[1], 'idle');
    });
  }
} finally {
  await driver.quit();
  server.close();
  await rm(dir, { recursive: true, force: true });
}
