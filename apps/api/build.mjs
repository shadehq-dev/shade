// Bundles the API into one ESM file for production (smaller image, faster start, less memory than
// compiling TypeScript at runtime). Workspace packages are inlined; the only runtime dependency is sharp, which
// ships a native binary per platform and is installed next to the bundle by the Dockerfile.
import { build } from 'esbuild'

await build({
  entryPoints: { 'server': 'src/server.ts', 'create-admin': 'scripts/create-admin.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  minify: false,
  legalComments: 'none',
  external: ['sharp'],
  // Some dependencies are CommonJS and call require(); give the ESM bundle one.
  banner: { js: 'import { createRequire } from \'node:module\'; const require = createRequire(import.meta.url);' }
})
