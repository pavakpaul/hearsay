import * as esbuild from 'esbuild';
import { cp, mkdir, readFile, rm } from 'node:fs/promises';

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

const options = {
  entryPoints: ['background', 'player', 'kokoro-worker', 'popup', 'options'].map((n) => `src/${n}.js`),
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  legalComments: 'eof',
  logLevel: 'info',
  logOverride: { 'empty-import-meta': 'silent' },
  plugins: [noRemoteCode],
};

if (watch) await (await esbuild.context(options)).watch();
else await esbuild.build(options);
