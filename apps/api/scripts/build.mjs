// Bundles the API for production with esbuild (decision 0003): the server (`dist/server.mjs`) and the console
// commands (`dist/console/<name>.mjs`). Workspace code is inlined; sharp and workerd (native) stay outside the bundle and are
// installed next to it in the image.
//   node scripts/build.mjs   → dist/server.mjs, dist/task-thread.mjs (thread tasks, decision 0013 point 21), dist/process-thread.mjs
//                               (modules' processes, decision 0013 point 12), dist/console/create-admin.mjs,
//                               dist/console/new-env-file.mjs, dist/console/restore.mjs, dist/console/export.mjs, dist/console/import.mjs, dist/console/maintenance.mjs,
//                               dist/console/create-member.mjs, dist/console/create-token.mjs, dist/console/settings.mjs,
//                               dist/console/rotate-secrets.mjs, dist/console/doctor.mjs, dist/console/update-preview.mjs, dist/console/install.mjs,
//                               dist/console/migrate.mjs, dist/console/status.mjs, dist/console/schema.mjs, dist/console/env.mjs,
//                               dist/console/module.mjs, dist/console/queue.mjs, dist/console/generate-secrets.mjs, dist/console/backup-target.mjs, and SHADE's licence beside them (decision 0005): LICENSE,
//                               NOTICE, the admin template's MIT notice (apps/admin/LICENSE, as NOTICE names it) and
//                               third-party-licences.json, which the About screen reads (src/http/controllers/about.ts)
// Server packages (decision 0011) run on the API's own SDK, zod and drizzle: the server is built together with
// one file per shared module (`shared-modules/<name>.mjs`, src/installed/package-imports.ts), with code
// splitting, so those files and the server share one copy of everything (`chunks/`). Every console command that loads
// the modules (`PLUGIN_COMMANDS`: `rotate-secrets` runs their `onSecretsRotated`, the others read what they declare)
// is built with the server too and shares that copy: a module's imports of the SDK, zod and drizzle resolve to the
// files in `shared-modules/`, and module state in the kernel (the module switch) stays one copy.
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const repo = fileURLToPath(new URL('../../..', import.meta.url))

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

/** The console commands that load the modules, built with the server (code splitting) rather than on their own. */
const PLUGIN_COMMANDS = ['rotate-secrets', 'create-token', 'export', 'import', 'queue', 'schema', 'status']

/** The shared modules' entries: `shared-modules/<name>` → src/installed/shared-modules/<name>.ts. */
const sharedModules = () => Object.fromEntries(readdirSync(`${root}src/installed/shared-modules`)
  .filter(file => file.endsWith('.ts'))
  .map(file => [`shared-modules/${file.slice(0, -3)}`, `${root}src/installed/shared-modules/${file}`]))

/**
 * Builds the API into `outdir`. `extraEntries` join the server's build and share its chunks (the module hooks' test
 * builds a check script this way).
 */
export async function buildApi({ outdir = `${root}dist`, extraEntries = {} } = {}) {
  await build({
    ...common,
    splitting: true,
    chunkNames: 'chunks/[name]-[hash]',
    entryPoints: { 'server': `${root}src/server.ts`, ...Object.fromEntries(PLUGIN_COMMANDS.map(name => [`console/${name}`, `${root}src/console/${name}.ts`])), 'task-thread': `${root}src/threads/task-thread.ts`, 'process-thread': `${root}src/threads/process-thread.ts`, ...sharedModules(), ...extraEntries },
    outdir
  })
  await build({ ...common, entryPoints: { 'create-admin': `${root}src/console/create-admin.ts`, 'new-env-file': `${root}src/console/new-env-file.ts`, 'restore': `${root}src/console/restore.ts`, 'maintenance': `${root}src/console/maintenance.ts`, 'create-member': `${root}src/console/create-member.ts`, 'settings': `${root}src/console/settings.ts`, 'doctor': `${root}src/console/doctor.ts`, 'update-preview': `${root}src/console/update-preview.ts`, 'install': `${root}src/console/install.ts`, 'migrate': `${root}src/console/migrate.ts`, 'env': `${root}src/console/env.ts`, 'module': `${root}src/console/module.ts`, 'generate-secrets': `${root}src/console/generate-secrets.ts`, 'backup-target': `${root}src/console/backup-target.ts` }, outdir: `${outdir}/console` })
}

/**
 * Licences pnpm can't read from a package, checked by hand: vaul-vue (through Nuxt UI) ships no LICENSE file and no
 * `license` field, and its repository (github.com/unovue/vaul-vue) is MIT; tosource (through @nuxtjs/i18n) has no
 * `license` field, and its LICENSE file is the zlib licence's text.
 */
export const KNOWN_LICENCES = { 'vaul-vue': 'MIT', 'tosource': 'Zlib' }

/** The production packages of the API and the admin, by name, with their versions and licences (`pnpm licenses list`). */
export function thirdPartyLicences() {
  const execPath = process.env.npm_execpath
  const viaNode = execPath && /pnpm/i.test(execPath) && /\.[cm]?js$/.test(execPath)
  const args = ['licenses', 'list', '--prod', '--json', '--filter', '@shadestack/api', '--filter', '@shadestack/admin']
  const result = viaNode
    ? spawnSync(process.execPath, [execPath, ...args], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    : spawnSync('pnpm', args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' })
  if (result.status !== 0) throw new Error(`pnpm licenses list failed: ${result.stderr || result.error}`)
  const byLicence = JSON.parse(result.stdout)
  const packages = Object.entries(byLicence).flatMap(([license, list]) => list.map(item => ({
    name: item.name,
    versions: [...item.versions].sort(),
    license: license === 'Unknown' && KNOWN_LICENCES[item.name] ? KNOWN_LICENCES[item.name] : license
  })))
  // The workspace's own packages are SHADE.
  return packages.filter(item => !item.name.startsWith('@shadestack/')).sort((a, b) => a.name.localeCompare(b.name))
}

/** SHADE's licence files and the third-party list, beside the built server in `outdir`. */
export function writeLicences(outdir = `${root}dist`) {
  copyFileSync(`${repo}LICENSE`, `${outdir}/LICENSE`)
  copyFileSync(`${repo}NOTICE`, `${outdir}/NOTICE`)
  mkdirSync(`${outdir}/apps/admin`, { recursive: true })
  copyFileSync(`${repo}apps/admin/LICENSE`, `${outdir}/apps/admin/LICENSE`)
  // The release keys of the image (decision 0019 point 6.1): the kernel reads this file at start, beside the bundle
  // or one folder up (its chunks), never from the environment.
  copyFileSync(`${repo}shade/kernel/modules/release-keys.json`, `${outdir}/release-keys.json`)
  // The image's signed revocation list (decision 0019 points 6.4 and 6.5, batch RS6b): read and verified at start,
  // beside the release keys; null until the release job signs the first list.
  copyFileSync(`${repo}shade/kernel/modules/revocations.json`, `${outdir}/revocations.json`)
  writeFileSync(`${outdir}/third-party-licences.json`, `${JSON.stringify(thirdPartyLicences(), null, 2)}
`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await buildApi()
  writeLicences()
}
