// Bundles the API for production with esbuild (decision 0004): the server (`dist/server.mjs`) and the console
// commands (`dist/console/<name>.mjs`). Workspace code is inlined; sharp and workerd (native) stay outside the bundle and are
// installed next to it in the image.
//   node scripts/build.mjs   → dist/server.mjs, dist/accessibility-worker.mjs (decision 0013), dist/process-thread.mjs
//                               (plugins' processes, decision 0010 point 16), dist/console/create-admin.mjs,
//                               dist/console/env-file.mjs
// Server packages (decision 0007) run on the API's own SDK, zod and drizzle: the server is built together with
// `plugin-hooks.mjs` and one file per shared module (`shared-modules/<name>.mjs`, src/plugin-modules.ts), with code
// splitting, so those files and the server share one copy of everything (`chunks/`).
import { build } from 'esbuild'
import { readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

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

/** The shared modules' entries: `shared-modules/<name>` → src/shared-modules/<name>.ts. */
const sharedModules = () => Object.fromEntries(readdirSync(`${root}src/shared-modules`)
  .filter(file => file.endsWith('.ts'))
  .map(file => [`shared-modules/${file.slice(0, -3)}`, `${root}src/shared-modules/${file}`]))

/**
 * Builds the API into `outdir`. `extraEntries` join the server's build and share its chunks (the module hooks' test
 * builds a check script this way).
 */
export async function buildApi({ outdir = `${root}dist`, extraEntries = {} } = {}) {
  await build({
    ...common,
    splitting: true,
    chunkNames: 'chunks/[name]-[hash]',
    entryPoints: { 'server': `${root}src/server.ts`, 'plugin-hooks': `${root}src/plugin-hooks.mjs`, 'accessibility-worker': `${root}src/accessibility-worker.ts`, 'process-thread': `${root}src/process-thread.ts`, ...sharedModules(), ...extraEntries },
    outdir
  })
  await build({ ...common, entryPoints: { 'create-admin': `${root}src/console/create-admin.ts`, 'env-file': `${root}src/console/env-file.ts` }, outdir: `${outdir}/console` })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await buildApi()
