// Bundles the command-line tools next to the Nuxt server (`.output/server/cli/`), so the production image can run
// `node .output/server/cli/create-admin.mjs`. Workspace code is inlined; sharp (native) resolves from the server's
// own node_modules, which Nitro fills for the build platform.
import { build } from 'esbuild'

await build({
  entryPoints: { 'create-admin': 'scripts/create-admin.ts' },
  outdir: '.output/server/cli',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  legalComments: 'none',
  external: ['sharp'],
  // Some dependencies are CommonJS and call require(); give the ESM bundle one.
  banner: { js: 'import { createRequire } from \'node:module\'; const require = createRequire(import.meta.url);' }
})
