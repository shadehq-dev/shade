// `pnpm perf:scoping`: what scoped statements and row-level security would cost, measured before either is built
// (scripts/load/README.md, "The cost of scoping"). From SHADE's folder, inside the SHADE workspace:
//
//   node scripts/load/scoping.mjs [--out <file>] [--runs 5] [--results <folder>] [--keep] [--reuse] [--report]
//
// `--reuse` measures again on the containers an earlier run with `--keep` and the same `--results` left: no seed, this
// folder's load scripts copied in. `--report` only prints the tables again from the `--results` folder of a run.
//
// It starts a Postgres of its own with the test server's settings (in memory, fsync off) and pg_stat_statements, so no
// other check's statements land on it, and a `node:26-alpine` container that holds the workspace as `pnpm perf` does.
// Then (`scoping.ts`): it seeds the full-size instance of `pnpm perf`, makes a role that owns nothing and turns
// row-level security on for every table; counts each request's statements and transactions; and runs `--runs` passes,
// each timing the statements alone and the API's requests as the owner and as that role in turn. Before each pass it
// notes what else the machine is running. Prints the tables and the projection as Markdown (and writes them to `--out`).
// Test containers only; never point it at a client's instance.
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
const runs = Number(option('--runs', '5'))
const reuse = args.includes('--reuse')
const report = args.includes('--report')
const keep = args.includes('--keep') || reuse || report

if (!existsSync(join(workspace, 'pnpm-workspace.yaml')) || !existsSync(join(workspace, 'plugins', 'website', 'plugin.ts'))) {
  console.error('This runs inside the SHADE workspace: it installs the website, payments, commerce and appointments plugins, the neighbours of shade/ (plugins/).')
  process.exit(2)
}

const IMAGE = 'node:26-alpine'
const POSTGRES_IMAGE = 'postgres:18-alpine'
const NETWORK = 'shade_default'
const PNPM = 'pnpm@12.18.0'
const slot = testSlot()
const names = { postgres: `shade-scoping-postgres-${slot}`, work: `shade-scoping-work-${slot}` }
function cleanup() {
  if (keep) return
  for (const name of Object.values(names)) spawnSync('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' })
}
process.on('exit', cleanup)
process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))
const PG_URL = `postgres://shade:shade@${names.postgres}:5432/postgres`
const run = (command, commandArgs, options = {}) => spawnSync(command, commandArgs, { stdio: 'inherit', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, ...options })
const capture = (command, commandArgs) => spawnSync(command, commandArgs, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
const need = (result, what) => {
  if (result.status !== 0) {
    console.error(`${what} failed`)
    process.exit(result.status ?? 1)
  }
}

const results = option('--results') ? resolve(option('--results')) : mkdtempSync(join(tmpdir(), 'shade-scoping-'))
mkdirSync(results, { recursive: true })
const sh = (script, env = {}, cwd = '/work/shade') => run('docker', ['exec', '-w', cwd, ...Object.entries({ SHADE_TEST_SLOT: String(slot), SHADE_TEST_DATABASE_URL: PG_URL, SHADE_TEST_REDIS_URL: `redis://:shade@redis-test:6379/${slot}`, OUT: '/out', ...env }).flatMap(([key, value]) => ['-e', `${key}=${value}`]), names.work, 'sh', '-c', script])
if (report) {
  if (!existsSync(join(results, 'counts.json'))) {
    console.error('--report needs the --results folder of an earlier run.')
    process.exit(2)
  }
} else if (reuse) {
  if (capture('docker', ['exec', names.work, 'test', '-f', '/cache/instance-scoping.json']).status !== 0) {
    console.error('--reuse needs the containers of an earlier run kept with --keep, and the same --results folder.')
    process.exit(2)
  }
  need(run('docker', ['cp', join(shade, 'scripts', 'load'), `${names.work}:/work/shade/scripts`]), 'Copying the load scripts')
} else {
  ensureTestDatabase()
  ensureTestRedis()
  need(run('node', ['scripts/e2e-build.mjs'], { cwd: shade }), 'Building the API')

  for (const name of Object.values(names)) run('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' })
  // The test server's settings (docker-compose.yml, postgres-test), plus pg_stat_statements and a log file with each
  // statement's virtual transaction id (`%v`) for the counts.
  need(run('docker', ['run', '-d', '--name', names.postgres, '--network', NETWORK, '--tmpfs', '/var/lib/postgresql', '-e', 'POSTGRES_USER=shade', '-e', 'POSTGRES_PASSWORD=shade', POSTGRES_IMAGE, 'postgres', '-c', 'max_connections=400', '-c', 'max_locks_per_transaction=256', '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off', '-c', 'shared_preload_libraries=pg_stat_statements', '-c', 'logging_collector=on', '-c', 'log_directory=log', '-c', 'log_filename=postgresql.log', '-c', 'log_line_prefix=%m|%u|%a|%v|%p|'], { stdio: 'ignore' }), 'Starting Postgres')
  for (let tries = 0; tries < 60; tries++) {
    if (capture('docker', ['exec', names.postgres, 'pg_isready', '-U', 'shade']).status === 0) break
    spawnSync('node', ['-e', 'setTimeout(() => {}, 1000)'])
  }
  need(run('docker', ['run', '-d', '--name', names.work, '--network', NETWORK, '-v', 'shade-load-cache:/cache', '-v', `${workspace}:/source:ro`, '-v', `${results}:/out`, IMAGE, 'sleep', 'infinity'], { stdio: 'ignore' }), 'Starting the container')

  const exclude = ['./node_modules', '*/node_modules', '.git', 'e2e/.data', '*/.nuxt', '*/.output', './docs', './site', './plans', './plugins/analytics', './plugins/discord', './plugins/editorial', './plugins/error-forwarding', './plugins/forms', './plugins/import', './plugins/nl', './plugins/project', './shade/apps/admin'].map(path => `--exclude='${path}'`).join(' ')
  const filters = ['@shadestack/core', '@shadestack/api', '@shadestack/e2e', '@shadestack/plugin-website', '@shadestack/plugin-payments', 'shade-plugin-commerce', 'shade-plugin-appointments'].map(name => `--filter "${name}..."`).join(' ')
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
}

/** Passed through for a shorter run: `BLOCKS`, `PER_BLOCK` (the statements alone) and `PAIRS` (each request's). */
const sizes = Object.fromEntries(['BLOCKS', 'PER_BLOCK', 'PAIRS'].filter(name => process.env[name]).map(name => [name, process.env[name]]))
/** One step of `scoping.ts`, its whole output kept in the results folder; its own lines shown, and the end of the output when it fails. */
const step = (mode, env = {}) => sh(`node scripts/load/scoping.ts ${mode} > /out/${mode}.log 2>&1; status=$?; grep "^\\[scoping\\]" /out/${mode}.log >&2; [ $status -eq 0 ] || tail -n 30 /out/${mode}.log >&2; exit $status`, { ...sizes, ...env })
if (!reuse && !report) {
  console.error('\n[scoping] seeding the full-size instance on the private Postgres')
  need(step('prepare'), 'Seeding')
}
if (!report) need(step('counts'), 'Counting')

/** What else the machine runs: the containers' CPU and, on Windows, Node processes per worktree. */
function machine() {
  const stats = capture('docker', ['stats', '--no-stream', '--format', '{{.Name}} {{.CPUPerc}}']).stdout.trim().split('\n').filter(line => !line.includes('shade-scoping-'))
  const busy = stats.filter(line => Number.parseFloat(line.split(' ')[1]) >= 5)
  let lanes = []
  if (process.platform === 'win32') {
    const lines = capture('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | ForEach-Object { $_.CommandLine }']).stdout.split('\n')
    const counts = new Map()
    for (const line of lines) {
      const lane = /[\\/](wt-[\w-]+)[\\/]/.exec(line)?.[1]
      if (lane) counts.set(lane, (counts.get(lane) ?? 0) + 1)
    }
    lanes = [...counts].map(([lane, count]) => `${lane} (${count} Node processes)`)
  }
  return { busyContainers: busy, lanes }
}
/** The two shapes of the policy (scoping.ts, `SHAPES`): `split` as the plan words it, `single` the check in one `(select …)`. */
const SHAPES = ['split', 'single']
const passes = []
if (report) {
  // The tables again from a results folder: every pass file in it, with what else ran when it was noted.
  const machines = existsSync(join(results, 'machines.json')) ? JSON.parse(readFileSync(join(results, 'machines.json'), 'utf8')) : {}
  for (const shape of SHAPES) {
    for (let pass = 1; existsSync(join(results, `pass-${shape}-${pass}.json`)); pass++) passes.push({ shape, ...(machines[`${shape}-${pass}`] ?? { before: null, after: null }), ...JSON.parse(readFileSync(join(results, `pass-${shape}-${pass}.json`), 'utf8')) })
  }
} else {
  const machines = {}
  for (const shape of SHAPES) {
    need(step('policies', { POLICY: shape }), `The ${shape} policies`)
    for (let pass = 1; pass <= runs; pass++) {
      const before = machine()
      console.error(`
[scoping] ${shape} policies, pass ${pass} of ${runs}; also running: ${[...before.busyContainers, ...before.lanes].join(', ') || 'nothing seen'}`)
      need(step('pass', { PASS: `${shape}-${pass}` }), `Pass ${pass} (${shape})`)
      const after = machine()
      machines[`${shape}-${pass}`] = { before, after }
      passes.push({ shape, before, after, ...JSON.parse(readFileSync(join(results, `pass-${shape}-${pass}.json`), 'utf8')) })
    }
  }
  writeFileSync(join(results, 'machines.json'), JSON.stringify(machines))
  need(step('policies', { POLICY: 'split' }), 'The split policies')
}
const { counts } = JSON.parse(readFileSync(join(results, 'counts.json'), 'utf8'))

// ── The tables ──────────────────────────────────────────────────────────────────────────────────────────────────────
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}
const f = (value, digits = 1) => (value === undefined || Number.isNaN(value) ? '-' : String(Math.round(value * 10 ** digits) / 10 ** digits))
const caseNames = Object.keys(passes[0].statements)
/** A case's time: the median of every pass's median (µs). */
const us = name => median(passes.map(pass => pass.statements[name].medianUs))
const output = [`### The statements alone (µs, one connection; ${passes.length} passes)`, '', '| Case | Median | Passes (median each) | p90 (last pass) |', '| --- | ---: | --- | ---: |']
for (const name of caseNames) output.push(`| ${name} | ${f(us(name))} | ${passes.map(pass => f(pass.statements[name].medianUs)).join(', ')} | ${f(passes.at(-1).statements[name].p90Us)} |`)

const roundTrip = us('round trip (select 1)')
const plain = us('one row by key')
const wrapBegin = us('one row by key, scoped through begin') - plain
const wrapPiped = us('one row by key, scoped and pipelined') - plain
const policyStatement = us('one row by key, policy on') - plain
const fivePlain = us('five statements in a transaction')
const fivePiped = us('five statements, scoped, owner changed twice (pipelined), policy on') - fivePlain
const fiveAwaited = us('five statements, scoped, owner changed twice (each awaited), policy on') - fivePlain
/** The settings at a transaction's start and two changes of owner, all sent with a statement: the five statements' extra less their policies. */
const inTransaction = Math.max(0, fivePiped - 5 * policyStatement)
output.push('', `A round trip on this setup: ${f(roundTrip)} µs. One statement scoped through postgres.js's \`begin\` (its own round trip for \`BEGIN\`, the settings sent with the statement, then \`COMMIT\`): +${f(wrapBegin)} µs; scoped and pipelined on a reserved connection (\`BEGIN\`, the settings, the statement and \`COMMIT\` in one flight): +${f(wrapPiped)} µs; the policy on one statement: +${f(policyStatement)} µs. Five statements in a transaction with the settings at the start and the owner changed twice, each sent with a statement: +${f(fivePiped)} µs (of which the settings and changes about ${f(inTransaction)} µs); with each change of owner awaited on its own: +${f(fiveAwaited)} µs.`)

const items = Object.keys(passes[0].requests)
const countOf = item => counts.find(entry => entry.item === item)
const share = (ms, owner) => `${f(ms, 2)} (${f(100 * ms / owner)}%)`
// The projection, per request: the policies' cost as measured, plus the handle's from the statements alone. "As it
// reads today": each statement on its own gets its own scoped transaction, and each transaction opened gets the settings
// and two changes of owner. "One transaction": the request's reads run in one transaction, scoped once, with two
// changes of owner (two of the three settings statements `inTransaction` stands for). At 0.5 ms a
// round trip: the extra round trips (two for each statement scoped through `begin`, none pipelined) cost 0.5 ms each
// instead of this setup's, and so does each of the request's own statements in the baseline.
const extraAt = (localUs, roundTrips) => localUs / 1000 + roundTrips * (0.5 - roundTrip / 1000)
for (const shape of SHAPES) {
  const ofShape = passes.filter(pass => pass.shape === shape)
  output.push('', `### The requests with the ${shape} policies (ms; owner against policies on, asked in turn; ${ofShape.length} passes)`, '', '| Request | Statements | Transactions opened | Statements on their own | Owner: median (passes) | Policies on: median (passes) | Difference: median of pairs (passes) |', '| --- | ---: | ---: | ---: | --- | --- | --- |')
  const rows = []
  for (const item of items) {
    const perPass = ofShape.map((pass) => {
      const { ownerMs, appMs } = pass.requests[item]
      return { owner: median(ownerMs), app: median(appMs), difference: median(ownerMs.map((ms, n) => appMs[n] - ms)) }
    })
    const row = { item, owner: median(perPass.map(p => p.owner)), app: median(perPass.map(p => p.app)), difference: median(perPass.map(p => p.difference)), count: countOf(item) }
    rows.push(row)
    output.push(`| ${item} | ${f(row.count?.statements)} | ${f(row.count?.explicit)} | ${f(row.count?.autocommit)} | ${f(row.owner, 2)} (${perPass.map(p => f(p.owner, 2)).join(', ')}) | ${f(row.app, 2)} (${perPass.map(p => f(p.app, 2)).join(', ')}) | ${f(row.difference, 2)} (${perPass.map(p => f(p.difference, 2)).join(', ')}) |`)
  }
  output.push('', `### Projection with the ${shape} policies (added ms and share of the owner's median)`, '', '| Request | Owner (ms) | Policies (measured) | Handle, as it reads today, through `begin` | Same, pipelined | One transaction a request, through `begin` | Same, pipelined | As it reads today through `begin`, at 0.5 ms a round trip | One transaction, pipelined, at 0.5 ms a round trip |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  const gate = []
  for (const row of rows) {
    const own = row.count?.autocommit ?? 0
    const opened = row.count?.explicit ?? 0
    const ownerFar = row.owner + (row.count?.statements ?? 0) * (0.5 - roundTrip / 1000)
    const policies = Math.max(0, row.difference)
    const todayBegin = policies + (own * wrapBegin + opened * inTransaction) / 1000
    const todayPiped = policies + (own * wrapPiped + opened * inTransaction) / 1000
    const oneBegin = policies + (wrapBegin + inTransaction * 2 / 3) / 1000
    const onePiped = policies + (wrapPiped + inTransaction * 2 / 3) / 1000
    const todayFar = policies + extraAt(own * wrapBegin + opened * inTransaction, own * 2)
    const oneFar = policies + extraAt(wrapPiped + inTransaction * 2 / 3, 0)
    output.push(`| ${row.item} | ${f(row.owner, 2)} | ${share(policies, row.owner)} | ${share(todayBegin, row.owner)} | ${share(todayPiped, row.owner)} | ${share(oneBegin, row.owner)} | ${share(onePiped, row.owner)} | ${share(todayFar, ownerFar)} | ${share(oneFar, ownerFar)} |`)
    gate.push({ item: row.item, todayBegin: 100 * todayBegin / row.owner, todayPiped: 100 * todayPiped / row.owner, onePiped: 100 * onePiped / row.owner, oneFar: 100 * oneFar / ownerFar })
  }
  const over = key => gate.filter(g => g[key] > 10).map(g => g.item).join(', ') || 'none'
  output.push('', `Over 10% (0019 point 14.2) with the ${shape} policies: as the requests read today, through \`begin\`: ${over('todayBegin')}; pipelined: ${over('todayPiped')}; one transaction a request, pipelined: ${over('onePiped')}; the same at 0.5 ms a round trip: ${over('oneFar')}.`)
}

// ── The plans ──────────────────────────────────────────────────────────────────────────────────────────────────────
// Each read the requests sent, planned as the owner and as `shade_app` under each shape: the same nodes in the same
// order (filters, conditions and the policies' init plans and one-time filters left out)?
const nodes = plan => plan.split('\n').map(line => line.replace(/^\s*(->\s*)?/, '')).filter(line => line && !line.includes(':') && line !== 'Result' && !line.startsWith('InitPlan')).join('\n')
output.push('', '### Plans with the policies on', '')
for (const entry of counts) {
  const differ = Object.fromEntries(SHAPES.map(shape => [shape, entry.plans.filter(plan => nodes(plan.owner) !== nodes(plan[shape]))]))
  output.push(`- ${entry.item}: ${entry.plans.length} reads; another plan than the owner's: ${SHAPES.map(shape => `${differ[shape].length} with the ${shape} policies`).join(', ')}`)
  for (const plan of differ.single) output.push('', '```', plan.query.slice(0, 300), '-- owner', plan.owner, '-- single', plan.single, '```', '')
}
output.push('', '### What else ran', '')
const seen = noted => (noted ? [...noted.busyContainers, ...noted.lanes].join(', ') || 'nothing seen' : 'not noted')
passes.forEach(pass => output.push(`- ${pass.shape} ${passes.filter(other => other.shape === pass.shape).indexOf(pass) + 1}: before: ${seen(pass.before)}; after: ${seen(pass.after)}`))

const markdown = `${output.join('\n')}\n`
console.log(markdown)
writeFileSync(join(results, 'scoping.md'), markdown)
if (outFile) {
  mkdirSync(resolve(outFile, '..'), { recursive: true })
  writeFileSync(outFile, markdown)
}
