// Runs a load script of this folder from a Linux container on the test containers' network (read and publish speed
// RP4): `node scripts/load/linux.mjs scripts/load/follow.ts [--source <a SHADE checkout>]`, from SHADE's folder.
//
// Why: on Windows and macOS, Docker Desktop's port forward adds about 40 ms to every statement over 16 KB on its way
// from the host to a Postgres in Docker (README.md), so a script run from the host measures the forward, not SHADE. Here
// the script runs where a server would: Linux, next to Postgres (`postgres-test`) and Redis (`redis-test`) on their own
// network. The checkout is copied into the container (read-only mount, no host node_modules: those are the host's
// platform), and SHADE's core is installed there from the lockfile, its store kept in the Docker volume
// `shade-load-cache` between runs. `--source` measures another checkout (main, for a before and after) with this one's
// load scripts. The test containers are started first if they aren't running.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestDatabase } from '../test-database.mjs'
import { ensureTestRedis } from '../test-redis.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const shade = resolve(here, '..', '..')
const args = process.argv.slice(2)
const at = args.indexOf('--source')
const source = at >= 0 ? resolve(args.splice(at, 2)[1]) : shade
const [script, ...rest] = args
if (!script) {
  console.error('Usage: node scripts/load/linux.mjs <script, such as scripts/load/follow.ts> [--source <SHADE checkout>]')
  process.exit(2)
}

/** The image the scripts run in: Node as SHADE's `engines` asks, pinned to its major on purpose. */
const IMAGE = 'node:26-alpine'
/** The compose project's network: always `shade` (scripts/test-database.mjs). */
const NETWORK = 'shade_default'
const PNPM = 'pnpm@12.18.0'

ensureTestDatabase()
ensureTestRedis()

const exclude = ['./node_modules', '*/node_modules', './.git', './e2e/.data', '*/.nuxt', '*/.output', '*/dist'].map(path => `--exclude='${path}'`).join(' ')
const quoted = [script, ...rest].map(arg => `'${arg.replace(/'/g, `'\\''`)}'`).join(' ')
const steps = [
  'set -e',
  'mkdir -p /work',
  `cd /source && tar -cf - ${exclude} . | tar -xf - -C /work`,
  // This checkout's load scripts, whatever checkout is measured.
  'rm -rf /work/scripts/load && cp -r /load /work/scripts/load',
  'cd /work',
  'export npm_config_cache=/cache/npm',
  `command -v pnpm >/dev/null || npm install --global ${PNPM} >/dev/null 2>&1`,
  'pnpm config set store-dir /cache/store >/dev/null',
  'pnpm install --frozen-lockfile --filter "@shadestack/core..." >/dev/null',
  `node ${quoted}`
].join('\n')

const result = spawnSync('docker', [
  'run', '--rm', '--network', NETWORK,
  '-v', `${source}:/source:ro`,
  '-v', `${resolve(here)}:/load:ro`,
  '-v', 'shade-load-cache:/cache',
  '-e', 'SHADE_TEST_DATABASE_URL=postgres://shade:shade@postgres-test:5432/shade',
  '-e', 'SHADE_TEST_REDIS_URL=redis://redis-test:6379',
  '-e', `SHADE_TEST_SLOT=${process.env.SHADE_TEST_SLOT ?? '9'}`,
  ...['POSTS', 'RUNS'].filter(name => process.env[name]).flatMap(name => ['-e', `${name}=${process.env[name]}`]),
  IMAGE, 'sh', '-c', steps
], { stdio: 'inherit', env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
process.exit(result.status ?? 1)
