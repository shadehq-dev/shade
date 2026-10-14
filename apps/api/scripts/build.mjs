// Bundles the API for production with esbuild (decision 0033): the server (`dist/server.mjs`) and the console
// commands (`dist/console/<name>.mjs`). Workspace code is inlined; sharp (native) stays outside the bundle and is
// installed next to it in the image.
//
//   node scripts/build.mjs                       → dist/server.mjs, dist/console/create-admin.mjs
//   node scripts/build.mjs --console <outdir>    → only the console commands, into <outdir>
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const consoleOnly = process.argv[2] === '--console'
const outdir = consoleOnly ? process.argv[3] : `${root}dist`
if (!outdir) throw new Error('usage: build.mjs [--console <outdir>]')

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  legalComments: 'none',
  external: ['sharp'],
  outExtension: { '.js': '.mjs' },
  // Some dependencies are CommonJS and call require(); give the ESM bundle one.
  banner: { js: 'import { createRequire } from \'node:module\'; const require = createRequire(import.meta.url);' }
}

await build({
  ...common,
  entryPoints: { 'create-admin': `${root}src/console/create-admin.ts` },
  outdir: consoleOnly ? outdir : `${outdir}/console`
})
if (!consoleOnly) {
  await build({ ...common, entryPoints: { server: `${root}src/server.ts` }, outdir })
}
