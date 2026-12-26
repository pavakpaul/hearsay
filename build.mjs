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

await rm('dist', { recursive: true, force: true });
await mkdir('dist/ort', { recursive: true });
await cp('static', 'dist', { recursive: true });
await cp('LICENSE', 'dist/LICENSE');
await cp('THIRD_PARTY_NOTICES.md', 'dist/THIRD_PARTY_NOTICES.md');
for (const ext of ['mjs', 'wasm']) {
  const file = `ort-wasm-simd-threaded.jsep.${ext}`;
  await cp(`${TRANSFORMERS}/${file}`, `dist/ort/${file}`);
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
await writeFile('dist/espeak-ng.data', Buffer.concat(kept));

const trimmedEspeak = {
  name: 'trimmed-espeak',
  setup(build) {
    build.onLoad({ filter: /espeak-ng\.js$/ }, () => ({
      contents: espeakLoader.replace('await import("module")', '{}'), // Node only
      loader: 'js',
    }));
  },
};

const options = {
  entryPoints: ['background', 'player', 'kokoro-worker', 'popup', 'options'].map((n) => `src/${n}.js`),
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  legalComments: 'eof',
  logLevel: 'info',
  logOverride: { 'empty-import-meta': 'silent' },
  plugins: [noRemoteCode, trimmedEspeak],
};

if (watch) await (await esbuild.context(options)).watch();
else await esbuild.build(options);
