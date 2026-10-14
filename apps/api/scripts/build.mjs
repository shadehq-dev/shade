// Bundles the API for production with esbuild (decision 0033): the server (`dist/server.mjs`) and the console
// commands (`dist/console/<name>.mjs`). Workspace code is inlined; sharp and workerd (native) stay outside the bundle and are
// installed next to it in the image.
//   node scripts/build.mjs   → dist/server.mjs, dist/console/create-admin.mjs
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const outdir = `${root}dist`

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  legalComments: 'none',
  // Native: sharp (libvips) and workerd (the sandbox's binary, found next to its package) are installed, not bundled.
  external: ['sharp', 'workerd'],
  outExtension: { '.js': '.mjs' },
  // Some dependencies are CommonJS and call require(); give the ESM bundle one (named apart from the code's own).
  banner: { js: 'import { createRequire as shadeCreateRequire } from \'node:module\'; const require = shadeCreateRequire(import.meta.url);' }
}

await build({ ...common, entryPoints: { server: `${root}src/server.ts` }, outdir })
await build({ ...common, entryPoints: { 'create-admin': `${root}src/console/create-admin.ts` }, outdir: `${outdir}/console` })
