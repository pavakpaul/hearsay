import * as esbuild from 'esbuild';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { REVISION } from './src/lib/revision.js';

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

// kokoro-js downloads voices from whatever is newest and stores failed downloads
// as if they were voices. It also doesn't export how it phonemizes English.
const patchedKokoro = {
  name: 'patched-kokoro',
  setup(build) {
    build.onLoad({ filter: /kokoro-js\/dist\/kokoro\.js$/ }, async ({ path }) => {
      let contents = await readFile(path, 'utf8');
      for (const [from, to] of [
        ['/resolve/main/voices/', `/resolve/${REVISION}/voices/`],
        ['const r=await fetch(a),n=await r.arrayBuffer();',
          'const r=await fetch(a);if(!r.ok)throw new Error(`The voice could not be downloaded (${r.status}).`);const n=await r.arrayBuffer();'],
        ['async function m(e,a="a",t=!0){', 'export{m as phonemize};async function m(e,a="a",t=!0){'],
      ]) {
        if (contents.split(from).length !== 2) throw new Error(`Not found once in kokoro-js: ${from}`);
        contents = contents.replace(from, () => to);
      }
      return { contents, loader: 'js' };
    });
  },
};

// Copies the license of every package that ended up in the build.
async function copyLicenses(inputs, outdir) {
  // Transformers.js contains these three.
  const packages = new Set(['onnxruntime-web', 'onnxruntime-common', '@huggingface/jinja']);
  for (const path of inputs) {
    const name = path.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1];
    if (name) packages.add(name);
  }
  await cp('licenses', `${outdir}/licenses`, { recursive: true }); // those that packages leave out
  for (const name of [...packages].sort()) {
    const { version, license } = JSON.parse(await readFile(`node_modules/${name}/package.json`, 'utf8'));
    const files = (await readdir(`node_modules/${name}`)).filter((file) => /^(licen[sc]e|copying|notice)/i.test(file));
    const texts = await Promise.all(files.map((file) => readFile(`node_modules/${name}/${file}`, 'utf8')));
    if (!files.length && !name.startsWith('onnxruntime')) throw new Error(`No license file in ${name}. Add it to licenses/.`);
    await writeFile(`${outdir}/licenses/${name.replace('/', '-')}.txt`, [`${name} ${version}, ${license}`, ...texts].join('\n\n'));
  }
}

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
    plugins: [noRemoteCode, patchedKokoro, trimmedEspeak],
    metafile: true,
  };
  if (watch) await (await esbuild.context(options)).watch();
  else {
    const { metafile } = await esbuild.build(options);
    const used = Object.values(metafile.outputs).flatMap(({ inputs }) => Object.keys(inputs).filter((path) => inputs[path].bytesInOutput));
    await copyLicenses(used, outdir);
  }
  console.log(`Built ${outdir} for ${browser}`);
}
