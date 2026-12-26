# Hearsay

A browser extension that reads selected text aloud with natural voices. Select text, right-click, and choose **Read aloud**, or click the toolbar button.

You choose where the voice comes from:

- **In this browser** (default): [Kokoro](https://github.com/hexgrad/kokoro) runs on your computer. It uses the graphics card if it can and the processor otherwise. It needs one 326 MB download, or 92 MB for a compact version that runs slower. Japanese needs another 18 MB for its dictionary.
- **Kokoro server:** your own [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI), on your computer or network.
- **OpenAI**, with your API key.
- **Other server:** anything compatible with the OpenAI `/v1/audio/speech` API.

Kokoro speaks English, Chinese, French, Hindi, Italian, Japanese, Portuguese and Spanish. Hearsay can switch language to match the text, with a voice of your choice for each.

The toolbar button shows the selected text and has pause, skip, stop and speed controls, and can download the speech as an MP3 file. `Alt+Shift+R` reads the selection and `Alt+Shift+P` pauses.

If your DAC or wireless speakers cut off the first word, set a **Wake-up delay** in the settings.

## Install from source

Needs Node.js 20 or later.

```sh
npm install
npm run build
```

**Brave, Chrome or Edge:** open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick the `dist` folder.

**Firefox** 140 or later: open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `dist-firefox/manifest.json`. It stays until Firefox restarts.

**Graphics card in Firefox:** some versions, such as Firefox on Linux, have WebGPU turned off. To use the graphics card, open `about:config` and set `dom.webgpu.enabled` to `true`. Then reload Hearsay's settings and choose **Full, on the graphics card**.

On the processor, in-browser Kokoro takes longer to start in Firefox and uses more memory (up to about 2.5 GB, or 1 GB with the compact model). Firefox gives extensions one processor thread at a time, so Hearsay runs several copies of the model to keep up.

## Develop

```sh
npm run watch      # rebuild when files in src change
npm test           # unit tests
npx playwright install chromium
npm run test:e2e   # the built extension in Chromium, against a fake server
npm run package    # hearsay-chrome.zip and hearsay-firefox.zip for the stores
node test/firefox.mjs   # the built extension in Firefox; needs Firefox and geckodriver
```

To also test a real server, run `HEARSAY_SERVER=http://host:port node test/e2e.mjs server`. To test the in-browser model, run `node test/e2e.mjs kokoro compact`, which downloads 92 MB, or `cpu` instead of `compact` for the full model. Add a language key from `src/lib/languages.js`, such as `z` for Chinese, to test that language.

| Path | Purpose |
| --- | --- |
| `src/background.js` | Menu, shortcuts, reading the selection |
| `src/player.js` | Queue and playback, in an offscreen page |
| `src/kokoro-worker.js` | In-browser Kokoro |
| `src/g2p/` | Turns text into Kokoro's phonemes, for languages other than English |
| `src/engines/` | One module per kind of voice source |
| `src/lib/platform.js` | Browser-specific code |

## Privacy and license

See [PRIVACY.md](PRIVACY.md). Hearsay's own source is [MIT](LICENSE). The built extension is distributed under GPL-3.0, because it includes eSpeak NG; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
