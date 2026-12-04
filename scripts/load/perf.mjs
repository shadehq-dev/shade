// `pnpm perf`: the performance baseline of an instance at a bigger client's size, and the same at a tenth of it
// (scripts/load/README.md, "Measuring an instance"). From SHADE's folder, inside the SHADE workspace:
//
//   node scripts/load/perf.mjs [--out <file>] [--scales 1,0.1] [--no-load] [--keep]
//
// What it does, all on the test containers and from a Linux container (Docker Desktop's port forward would otherwise
// add about 40 ms to every large statement):
// 1. builds the API when its sources changed (`scripts/e2e-build.mjs`, as the browser tests do);
// 2. copies the workspace into a `node:26-alpine` container and installs what the instance needs from the lockfile;
// 3. for each scale, `perf-run.ts` makes a throwaway database (`seed.ts`), switches its statement log on and makes the
//    timed calls between marker statements;
// 4. at full size, `perf-load.ts` measures start-up, memory and k6's load (the binary of the pinned `grafana/k6` image);
// 5. counts the statements of each call from the test Postgres's own log, and prints the tables (and writes them as
//    Markdown to `--out`).
// Never point it at a client's instance: it makes databases and fills them, on the test Postgres only.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestDatabase } from '../test-database.mjs'
import { ensureTestRedis } from '../test-redis.mjs'
import { testSlot } from '../test-slot.mjs'

const shade = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const workspace = resolve(shade, '..')
const args = process.argv.slice(2)
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const outFile = option('--out')
const scales = option('--scales', '1,0.1').split(',').map(Number)
const withLoad = !args.includes('--no-load') && scales.includes(1)
const keep = args.includes('--keep')

if (!existsSync(join(workspace, 'pnpm-workspace.yaml')) || !existsSync(join(workspace, 'modules', 'website', 'module.ts'))) {
  console.error('pnpm perf runs inside the SHADE workspace: it installs the website, payments, commerce and appointments plugins, which are its neighbours of shade/ (modules/).')
  process.exit(2)
}

const IMAGE = 'node:26-alpine'
const K6_IMAGE = 'grafana/k6:1.3.0'
const NETWORK = 'shade_default'
const PNPM = 'pnpm@12.18.0'
const slot = testSlot()
const container = `shade-perf-${slot}`
const run = (command, commandArgs, options = {}) => spawnSync(command, commandArgs, { stdio: 'inherit', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, ...options })
const need = (result, what) => {
  if (result.status !== 0) {
    console.error(`${what} failed`)
    process.exit(result.status ?? 1)
  }
}

ensureTestDatabase()
ensureTestRedis()
need(run('node', ['scripts/e2e-build.mjs'], { cwd: shade }), 'Building the API')

// The k6 binary of the pinned image, kept in the cache volume the load scripts share.
need(run('docker', ['run', '--rm', '--user', 'root', '--entrypoint', 'sh', '-v', 'shade-load-cache:/cache', K6_IMAGE, '-c', '[ -x /cache/k6 ] || cp /usr/bin/k6 /cache/k6']), 'Keeping k6')

run('docker', ['rm', '-f', container], { stdio: 'ignore' })
need(run('docker', ['run', '-d', '--name', container, '--network', NETWORK, '-v', 'shade-load-cache:/cache', '-v', `${workspace}:/source:ro`, IMAGE, 'sleep', 'infinity'], { stdio: 'ignore' }), 'Starting the container')
const sh = (script, env = {}, cwd = '/work/shade') => run('docker', ['exec', '-w', cwd, ...Object.entries({
  SHADE_TEST_SLOT: String(slot),
  SHADE_TEST_DATABASE_URL: 'postgres://shade:shade@postgres-test:5432/shade',
  SHADE_TEST_REDIS_URL: `redis://:shade@redis-test:6379/${slot}`,
  ...env
}).flatMap(([key, value]) => ['-e', `${key}=${value}`]), container, 'sh', '-c', script])

const exclude = ['./node_modules', '*/node_modules', '.git', 'e2e/.data', '*/.nuxt', '*/.output', './docs', './site', './plans', './modules/analytics', './modules/discord', './modules/editorial', './modules/error-forwarding', './modules/forms', './modules/import', './modules/nl', './modules/project', './shade/apps/admin'].map(path => `--exclude='${path}'`).join(' ')
const filters = ['@shadestack/core', '@shadestack/api', '@shadestack/e2e', '@shadestack/module-website', '@shadestack/module-payments', '@shadestack/module-commerce', '@shadestack/module-appointments'].map(name => `--filter "${name}..."`).join(' ')
need(sh([
  'set -e',
  'mkdir -p /work /out',
  `cd /source && tar -cf - ${exclude} . | tar -xf - -C /work`,
  'cd /work',
  'export npm_config_cache=/cache/npm',
  `command -v pnpm >/dev/null || npm install --global ${PNPM} >/dev/null 2>&1`,
  'pnpm config set store-dir /cache/store >/dev/null',
  `pnpm install --frozen-lockfile ${filters} >/dev/null`
].join('\n'), {}, '/'), 'Installing in the container')

const started = Math.floor(Date.now() / 1000) - 5
for (const scale of scales) {
  console.error(`\n[perf] measuring the instance at scale ${scale}`)
  need(sh('set -o pipefail; node scripts/load/perf-run.ts 2>&1 | grep "^\\[perf\\]\\|Error" >&2', { SCALE: String(scale), OUT: '/out', ...(process.env.RUNS ? { RUNS: process.env.RUNS } : {}) }), `The measurements at scale ${scale}`)
}
if (withLoad) need(sh('set -o pipefail; node scripts/load/perf-load.ts 2>&1 | grep "^\\[perf\\]\\|rror" >&2', { OUT: '/out' }), 'The load run')

// Results out, the Postgres log in.
const results = mkdtempSync(join(tmpdir(), 'shade-perf-'))
need(run('docker', ['cp', `${container}:/out/.`, results]), 'Copying the results')
const logs = spawnSync('docker', ['compose', '-p', 'shade', '-f', join(shade, 'docker-compose.yml'), 'logs', '--no-log-prefix', '--since', String(started), 'postgres-test'], { encoding: 'utf8', maxBuffer: 1 << 30 })
const lines = `${logs.stdout}\n${logs.stderr}`.split('\n')
if (!keep) run('docker', ['rm', '-f', container], { stdio: 'ignore' })

/** Statements counted up to each marker, from the log: `log_statement = all` writes `statement:` or `execute <name>:` per statement. */
const cumulative = new Map()
let statements = 0
for (const line of lines) {
  if (!/LOG:\s+(statement|execute [^:]*):/.test(line)) continue
  statements++
  const marked = line.match(/PBM (\S+:\d+)/)
  if (marked) cumulative.set(marked[1], statements)
}
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}
const queriesOf = (name, runInfo) => {
  const from = cumulative.get(`${name}:${runInfo.from}`)
  const to = cumulative.get(`${name}:${runInfo.to}`)
  return from === undefined || to === undefined ? null : to - from - 1
}

const byScale = new Map()
for (const scale of scales) {
  const name = scale === 1 ? 'full' : `x${String(scale).replace('.', '')}`
  const file = join(results, `${name}.json`)
  if (!existsSync(file)) continue
  const data = JSON.parse(readFileSync(file, 'utf8'))
  // The instance's own polling (about 0.8 statements a second) lands in every window: counted net of the idle rate times the call's duration.
  const idle = data.samples.find(sample => sample.area === 'Idle')
  const idleRate = idle ? median(idle.runs.map(item => (queriesOf(name, item) ?? 0) / (item.ms / 1000))) : 0
  const net = (item, sample) => Math.max(0, (queriesOf(name, item) ?? Number.NaN) - (sample.area === 'Idle' ? 0 : idleRate * item.ms / 1000))
  byScale.set(scale, new Map(data.samples.map(sample => [`${sample.area}\u0000${sample.item}`, { ...sample, ms: median(sample.runs.map(item => item.ms)) / (sample.per ?? 1), queries: median(sample.runs.map(item => net(item, sample)).filter(value => !Number.isNaN(value))) / (sample.per ?? 1), counts: data.counts }])))
}

/** The labels (plan thresholds): slow over 200 ms at full size; grows when more than 3 times slower at full than at a tenth (and over 20 ms, below which the clock decides); fine under 50 ms. */
function label(full, tenth) {
  if (full.area === 'Idle') return '-'
  if (full.ms > 200) return 'slow'
  if (tenth && full.ms > 20 && full.ms / tenth.ms > 3) return 'grows'
  return full.ms < 50 ? 'fine' : 'over 50 ms'
}
const format = value => (value === undefined || value === null || Number.isNaN(value) ? '-' : String(Math.round(value * 10) / 10))
const lastScale = scales.filter(scale => scale !== 1).sort((a, b) => b - a)[0]
const tenthName = lastScale ? `${lastScale} size` : 'Small size'
const fullItems = byScale.get(1) ?? new Map()
const tenthItems = lastScale ? byScale.get(lastScale) ?? new Map() : new Map()
const output = []
const areas = [...new Set([...fullItems.values()].map(item => item.area))]
for (const area of areas) {
  output.push(`### ${area}`, '', `| Item | Full: time (ms) | Full: queries | ${tenthName}: time (ms) | ${tenthName}: queries | Growth (time) | Label |`, '| --- | ---: | ---: | ---: | ---: | ---: | --- |')
  for (const [key, full] of fullItems) {
    if (full.area !== area) continue
    const tenth = tenthItems.get(key)
    const growth = tenth && tenth.ms > 0 ? full.ms / tenth.ms : null
    const per = full.per ? ` (per message; ${full.per} a send)` : ''
    const note = full.note ? ` (${full.note.replace(/\|/g, '/')})` : ''
    output.push(`| ${full.item}${per}${note} | ${format(full.ms)} | ${format(full.queries)} | ${format(tenth?.ms)} | ${format(tenth?.queries)} | ${growth === null ? '-' : `${format(growth)}x`} | ${label(full, tenth)} |`)
  }
  output.push('')
}
const load = existsSync(join(results, 'load.json')) ? JSON.parse(readFileSync(join(results, 'load.json'), 'utf8')) : null
if (load) {
  output.push('### Start-up and memory (full-size instance)', '', '| Role | Spawn to /health 200 (ms, three runs) | Resident at rest (MB) | Peak under the content API load (MB) |', '| --- | --- | ---: | ---: |')
  for (const [role, data] of Object.entries(load.roles)) output.push(`| ${role} | ${data.readyMs.join(', ')} | ${format(data.restMb)} | ${format(data.loadPeakMb)} |`)
  output.push('', `### Load (k6, ${load.vus} virtual users, ${load.duration})`, '', '| Script | req/s | Checks passed | Durations (p50 / p95 / p99, ms) |', '| --- | ---: | ---: | --- |')
  for (const [script, entry] of Object.entries(load.loads)) {
    const metrics = entry.summary.metrics
    const duration = metrics.http_req_duration ?? {}
    const named = Object.entries(metrics).filter(([key]) => key.startsWith('http_req_duration{name:'))
    const spread = named.length ? named.map(([key, value]) => `${key.slice(23, -1)} ${format(value['p(50)'])} / ${format(value['p(95)'])} / ${format(value['p(99)'])}`).join('; ') : `${format(duration['p(50)'])} / ${format(duration['p(95)'])} / ${format(duration['p(99)'])}`
    output.push(`| ${script} | ${format(metrics.http_reqs?.rate)} | ${format((metrics.checks?.value ?? 0) * 100)}% | ${spread} |`)
  }
  output.push('')
}
const first = [...byScale.values()][0]?.values().next().value
const sizes = first ? Object.entries(first.counts).map(([table, count]) => `${table} ${count}`).join(', ') : ''
const markdown = `${output.join('\n')}\nRows at the largest size: ${sizes}.\n`
console.log(markdown)
if (outFile) {
  mkdirSync(resolve(outFile, '..'), { recursive: true })
  writeFileSync(outFile, markdown)
}
