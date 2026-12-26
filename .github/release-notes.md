Select text on a page, right-click and choose **Read aloud**. By default, speech is generated on your computer and your text never leaves it.

**Brave, Chrome or Edge:** download `hearsay-chrome.zip` and unzip it into a folder you'll keep. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick that folder.

**Firefox 140 or later:** download `hearsay-firefox.zip`; don't unzip it. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick the file. Firefox removes it when it restarts. Load it again then; your settings and the downloaded model are kept. To use the graphics card on Linux, first set `dom.webgpu.enabled` to `true` in `about:config`.

Hearsay then opens its settings. Choose **Download model** (up to 326 MB, once), and you're ready.

Something wrong? [Open an issue](https://github.com/pavakpaul/hearsay/issues) with your browser, operating system and what happened.
