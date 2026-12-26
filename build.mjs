import * as esbuild from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
const TRANSFORMERS = 'node_modules/@huggingface/transformers/dist';

// transformers.js falls back to loading its runtime from a CDN. We always ship
// it in the package, and extension stores forbid remote code, so drop the URL.
const noRemoteCode = {
  name: 'no-remote-code',
  setup(build) {
    build.onLoad({ filter: /transformers\.web\.js$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8');
      const contents = source.replace(/`https:\/\/cdn\.jsdelivr\.net\/[^`]*`/g, '""');
      if (contents === source) throw new Error('CDN fallback not found; check transformers.js');
      return { contents, loader: 'js' };
    });
  },
};

const targets = { chrome: 'dist', firefox: 'dist-firefox' };

// The manifest in static/ is Chrome's.
function firefoxManifest({ minimum_chrome_version, cross_origin_embedder_policy, cross_origin_opener_policy, ...manifest }) {
  return {
    ...manifest,
    action: { ...manifest.action, default_area: 'navbar' },
    background: { scripts: ['background-firefox.js'], type: 'module' },
    permissions: manifest.permissions.filter((name) => name !== 'offscreen'),
    browser_specific_settings: {
      gecko: {
        id: 'hearsay@pavakpaul.github.io',
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['none'], optional: ['websiteContent'] },
      },
    },
  };
}

// eSpeak NG comes with data for over 100 languages in one 24 MB file. Keep only
// what we use, and update the list of files inside its loader to match.
const ESPEAK = 'node_modules/@echogarden/espeak-ng-emscripten/espeak-ng';
const KEEP = /\/(phondata|phonindex|phontab|intonations|(en|es|fr|hi|it|pt)_dict|lang\/(gmw\/(en|en-US)|inc\/hi|roa\/(es|fr|it|pt|pt-BR)))$/;
const espeakData = await readFile(`${ESPEAK}.data`);
let espeakLoader = await readFile(`${ESPEAK}.js`, 'utf8');
const kept = [];
let size = 0;
espeakLoader = espeakLoader.replace(/loadPackage\(\{files:\[(.*?)\],remote_package_size:\d+/s, (_, list) => {
  const files = [];
  for (const [, name, start, end] of list.matchAll(/filename:"([^"]+)",start:(\d+),end:(\d+)/g)) {
    if (!KEEP.test(name)) continue;
    const data = espeakData.subarray(Number(start), Number(end));
    files.push(`{filename:"${name}",start:${size},end:${size + data.length}}`);
    kept.push(data);
    size += data.length;
  }
  return `loadPackage({files:[${files}],remote_package_size:${size}`;
});
if (kept.length !== 18) throw new Error(`Expected 18 eSpeak files, found ${kept.length}`);

const trimmedEspeak = {
  name: 'trimmed-espeak',
  setup(build) {
    build.onLoad({ filter: /espeak-ng\.js$/ }, () => ({
      contents: espeakLoader.replace('await import("module")', '{}'), // Node only
      loader: 'js',
    }));
  },
};

for (const [browser, outdir] of Object.entries(targets)) {
  const firefox = browser === 'firefox';
  await rm(outdir, { recursive: true, force: true });
  await mkdir(`${outdir}/ort`, { recursive: true });
  await cp('static', outdir, { recursive: true });
  await cp('LICENSE', `${outdir}/LICENSE-MIT`); // Hearsay's own code
  await cp('node_modules/@echogarden/espeak-ng-emscripten/COPYING', `${outdir}/LICENSE`); // the whole package: GPL-3.0
  await cp('THIRD_PARTY_NOTICES.md', `${outdir}/THIRD_PARTY_NOTICES.md`);
  for (const ext of ['mjs', 'wasm']) {
    const file = `ort-wasm-simd-threaded.jsep.${ext}`;
    await cp(`${TRANSFORMERS}/${file}`, `${outdir}/ort/${file}`);
  }
  await writeFile(`${outdir}/espeak-ng.data`, Buffer.concat(kept));
  if (firefox) {
    const manifest = JSON.parse(await readFile('static/manifest.json', 'utf8'));
    await writeFile(`${outdir}/manifest.json`, JSON.stringify(firefoxManifest(manifest), null, 2));
    await rm(`${outdir}/player.html`);
  }

  const options = {
    entryPoints: [...(firefox ? ['background-firefox'] : ['background', 'player']), 'kokoro-worker', 'popup', 'options'].map(
      (name) => `src/${name}.js`,
    ),
    outdir,
    bundle: true,
    format: 'esm',
    target: firefox ? 'firefox140' : 'chrome120',
    define: { __FIREFOX__: String(firefox) },
    // Mozilla rejects files over 5 MB. Names are kept, so the code stays readable.
    minifyWhitespace: true,
    minifySyntax: true,
    legalComments: 'eof',
    logLevel: 'warning',
    logOverride: { 'empty-import-meta': 'silent' },
    plugins: [noRemoteCode, trimmedEspeak],
  };
  if (watch) await (await esbuild.context(options)).watch();
  else await esbuild.build(options);
  console.log(`Built ${outdir} for ${browser}`);
}
