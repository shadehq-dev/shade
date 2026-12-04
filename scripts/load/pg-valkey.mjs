// `pnpm perf:postgres-valkey`: Postgres against Valkey for the work SHADE gives Valkey today (scripts/load/README.md,
// "Postgres against Valkey"). From SHADE's folder, inside the SHADE workspace:
//
//   node scripts/load/pg-valkey.mjs [--out <file>] [--no-load] [--no-micro] [--results <folder>] [--keep] [--runs 3] [--queue-only] [--seconds 4] [--scale 1] [--duration 30s]
//
// `--results` keeps the raw results in that folder, and `--no-micro` with it measures the load part again and prints the
// tables from the earlier micro results there.
//
// It starts a Postgres and a Valkey of its own (the compose project's images, a network shared with the test containers,
// nothing published to the host), so that no other check's load lands on them, and a `node:26-alpine` container that
// holds the workspace as `pnpm perf` does. Then:
// 1. `pg-valkey-micro.ts` runs the queue, cache, counter and message cases, `--runs` times (3) for each of two settings of
//    the same two servers: Postgres with its defaults (`synchronous_commit` on, `fsync` on, a disk volume), and with
//    `synchronous_commit = off`; the tables show the middle value;
// 2. unless `--no-load`, it seeds an instance at `--scale` on that Postgres (seed.ts) and runs k6's content API against
//    the API: alone, and beside the same background work on Valkey and on Postgres, paced (about what one instance asks)
//    and unpaced, with a run alone between each pair to show drift. Each phase reads the CPU of both servers from their containers' cgroups and samples
//    Postgres's connections (`pg-valkey-load.ts`).
// Prints the tables as Markdown (and writes them to `--out`). Test containers only; never point it at a client's instance.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestDatabase } from '../test-database.mjs'
import { testSlot } from '../test-slot.mjs'

const shade = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const workspace = resolve(shade, '..')
const args = process.argv.slice(2)
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const outFile = option('--out')
const seconds = option('--seconds', '4')
const scale = option('--scale', '1')
const duration = option('--duration', '30s')
const withLoad = !args.includes('--no-load')
const withMicro = !args.includes('--no-micro')
const keep = args.includes('--keep')
const runs = Number(option('--runs', '3'))
const queueOnly = args.includes('--queue-only')

if (!existsSync(join(workspace, 'pnpm-workspace.yaml')) || !existsSync(join(workspace, 'modules', 'website', 'module.ts'))) {
  console.error('This runs inside the SHADE workspace: the load part installs the website, payments, commerce and appointments plugins, the neighbours of shade/ (modules/).')
  process.exit(2)
}

const IMAGE = 'node:26-alpine'
const POSTGRES_IMAGE = 'postgres:18-alpine'
const VALKEY_IMAGE = 'valkey/valkey:9.1-alpine'
const K6_IMAGE = 'grafana/k6:1.3.0'
const NETWORK = 'shade_default'
const PNPM = 'pnpm@12.18.0'
const slot = testSlot()
const names = { postgres: `shade-pgvk-postgres-${slot}`, valkey: `shade-pgvk-valkey-${slot}`, work: `shade-pgvk-work-${slot}` }
/** Removes the containers and the Postgres volume, whatever ends the run (a failure, Ctrl-C, the end), unless `--keep`. */
function cleanup() {
  if (keep) return
  for (const name of Object.values(names)) spawnSync('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' })
}
process.on('exit', cleanup)
process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))
const PG_URL = `postgres://shade:shade@${names.postgres}:5432/postgres`
const REDIS_URL = `redis://:shade@${names.valkey}:6379`
const run = (command, commandArgs, options = {}) => spawnSync(command, commandArgs, { stdio: 'inherit', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, ...options })
const need = (result, what) => {
  if (result.status !== 0) {
    console.error(`${what} failed`)
    process.exit(result.status ?? 1)
  }
}
const capture = (command, commandArgs) => spawnSync(command, commandArgs, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } })

ensureTestDatabase()
if (withLoad) need(run('node', ['scripts/e2e-build.mjs'], { cwd: shade }), 'Building the API')
need(run('docker', ['run', '--rm', '--user', 'root', '--entrypoint', 'sh', '-v', 'shade-load-cache:/cache', K6_IMAGE, '-c', '[ -x /cache/k6 ] || cp /usr/bin/k6 /cache/k6']), 'Keeping k6')

const results = option('--results') ? resolve(option('--results')) : mkdtempSync(join(tmpdir(), 'shade-pgvk-'))
for (const name of Object.values(names)) run('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' })
// Postgres as an operator would run it by default (a disk volume, fsync on), with the test server's connection and lock limits.
need(run('docker', ['run', '-d', '--name', names.postgres, '--network', NETWORK, '-e', 'POSTGRES_USER=shade', '-e', 'POSTGRES_PASSWORD=shade', '-v', '/var/lib/postgresql', POSTGRES_IMAGE, 'postgres', '-c', 'max_connections=400', '-c', 'max_locks_per_transaction=256'], { stdio: 'ignore' }), 'Starting Postgres')
// Valkey as the deploy template and the test server run it: a password, noeviction, nothing on disk.
need(run('docker', ['run', '-d', '--name', names.valkey, '--network', NETWORK, VALKEY_IMAGE, 'valkey-server', '--requirepass', 'shade', '--maxmemory', '1gb', '--maxmemory-policy', 'noeviction', '--appendonly', 'no', '--save', ''], { stdio: 'ignore' }), 'Starting Valkey')
for (let tries = 0; tries < 60; tries++) {
  if (capture('docker', ['exec', names.postgres, 'pg_isready', '-U', 'shade']).status === 0) break
  spawnSync('node', ['-e', 'setTimeout(() => {}, 1000)'])
}
need(run('docker', ['run', '-d', '--name', names.work, '--network', NETWORK, '-v', 'shade-load-cache:/cache', '-v', `${workspace}:/source:ro`, '-v', `${results}:/out`, IMAGE, 'sleep', 'infinity'], { stdio: 'ignore' }), 'Starting the container')

const sh = (script, env = {}, cwd = '/work/shade') => run('docker', ['exec', '-w', cwd, ...Object.entries({ SHADE_TEST_SLOT: String(slot), PGVK_PG_URL: PG_URL, PGVK_REDIS_URL: REDIS_URL, ...env }).flatMap(([key, value]) => ['-e', `${key}=${value}`]), names.work, 'sh', '-c', script])
const psql = sql => capture('docker', ['exec', names.postgres, 'psql', '-U', 'shade', '-Atc', sql])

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

const cpuOf = container => Number(/usage_usec (\d+)/.exec(capture('docker', ['exec', container, 'cat', '/sys/fs/cgroup/cpu.stat']).stdout)?.[1] ?? Number.NaN) / 1e6
const cores = Number(capture('docker', ['info', '--format', '{{.NCPU}}']).stdout.trim())

// 1. The queue, cache, counters and messages, on Postgres as it ships and with its commit made asynchronous.
const settingsRuns = [['durable', 'synchronous_commit on'], ['async-commit', 'synchronous_commit off']]
for (let n = 1; n <= (withMicro ? runs : 0); n++) {
  for (const [label, setting] of settingsRuns) {
    psql(`alter system set ${setting.replace(' ', ' = ')}`)
    psql('select pg_reload_conf()')
    console.error(`\n[pgvk] micro run ${n} of ${runs}: Postgres with ${setting}`)
    need(sh('node scripts/load/pg-valkey-micro.ts 2>&1 | grep "^\\[pgvk\\]\\|rror" >&2', { PGVK_LABEL: `${label}-${n}`, SECONDS: seconds, OUT: '/out', ...(process.env.QUICK ? { QUICK: process.env.QUICK } : {}), ...(queueOnly ? { ONLY: 'queue' } : {}) }), `The measurements (${label}, run ${n})`)
  }
}

// 2. What the Postgres variants add to a Postgres serving the content API.
const phases = []
if (withLoad) {
  psql('alter system set synchronous_commit = on')
  psql('select pg_reload_conf()')
  console.error(`\n[pgvk] seeding the instance at scale ${scale} on the private Postgres`)
  need(sh('node scripts/load/pg-valkey-load.ts prepare 2>&1 | grep "^\\[pgvk\\]\\|rror" >&2', { SCALE: scale, SHADE_TEST_DATABASE_URL: PG_URL, SHADE_TEST_REDIS_URL: REDIS_URL }), 'Seeding')
  for (const phase of ['api alone', 'api with Valkey, paced', 'api with Postgres, paced', 'api alone again', 'api with Valkey, unpaced', 'api with Postgres, unpaced', 'api alone, last']) {
    console.error(`
[pgvk] phase: ${phase}`)
    const marker = `${results}/${phase.replace(/[^a-z]+/gi, '-')}`
    for (const end of ['start', 'end']) rmSync(`${marker}.${end}`, { force: true })
    const child = spawn('docker', ['exec', '-w', '/work/shade', '-e', `PHASE=${phase}`, '-e', `PGVK_PG_URL=${PG_URL}`, '-e', `PGVK_REDIS_URL=${REDIS_URL}`, '-e', `SHADE_TEST_SLOT=${slot}`, '-e', `SHADE_TEST_DATABASE_URL=${PG_URL}`, '-e', `SHADE_TEST_REDIS_URL=${REDIS_URL}`, '-e', 'OUT=/out', '-e', `DURATION=${duration}`, names.work, 'node', 'scripts/load/pg-valkey-load.ts', 'phase'], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
    const exited = new Promise(resolveExit => child.on('exit', resolveExit))
    let finished = false
    exited.then(() => {
      finished = true
    })
    const wait = async (file) => {
      while (!existsSync(file) && !finished) await new Promise(resolveWait => setTimeout(resolveWait, 50))
    }
    // The servers' CPU between the two markers, read from their containers' cgroups (a read takes about a tenth of a second at each end).
    await wait(`${marker}.start`)
    const before = { postgres: cpuOf(names.postgres), valkey: cpuOf(names.valkey), work: cpuOf(names.work), at: Date.now() }
    await wait(`${marker}.end`)
    const after = { postgres: cpuOf(names.postgres), valkey: cpuOf(names.valkey), work: cpuOf(names.work), at: Date.now() }
    if (await exited !== 0) {
      console.error(`The phase ${phase} failed`)
      process.exit(1)
    }
    phases.push({ phase, wall: (after.at - before.at) / 1000, postgresCpu: after.postgres - before.postgres, valkeyCpu: after.valkey - before.valkey, workCpu: after.work - before.work })
  }
}

const machine = `${cores} CPUs in Docker's VM; ${capture('docker', ['exec', names.postgres, 'postgres', '--version']).stdout.trim()}; ${capture('docker', ['exec', names.valkey, 'valkey-server', '--version']).stdout.trim().replace(/ malloc.*/, '')}`

// ── The tables ──────────────────────────────────────────────────────────────────────────────────────────────────────
const read = name => (existsSync(join(results, name)) ? JSON.parse(readFileSync(join(results, name), 'utf8')) : null)
const median = (values) => {
  const sorted = values.filter(value => typeof value === 'number' && !Number.isNaN(value)).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : Number.NaN
}
/** The runs of one setting as one: rows matched by what they measure (test, variant, workers, size, clients), every number its median over the runs. Also each row's spread in `perSecond` (highest over lowest), for the noise line. */
const spreads = []
function merge(runs) {
  const sets = runs.filter(Boolean)
  if (!sets.length) return null
  const combine = (rows) => {
    const first = rows[0]
    const merged = {}
    for (const key of Object.keys(first)) {
      merged[key] = typeof first[key] === 'number' ? median(rows.map(row => row[key])) : (first[key] && typeof first[key] === 'object' ? combine(rows.map(row => row[key])) : first[key])
    }
    if (rows.length > 1 && typeof first.perSecond === 'number' && rows.every(row => row.perSecond > 0)) spreads.push(Math.max(...rows.map(row => row.perSecond)) / Math.min(...rows.map(row => row.perSecond)))
    return merged
  }
  const out = { settings: sets[0].settings, commit: combine(sets.map(set => set.commit)), runs: sets.length }
  for (const list of ['queue', 'cache', 'counters', 'messages']) {
    const rows = new Map()
    for (const set of sets) {
      for (const row of set[list]) {
        const key = [row.test, row.variant, row.workers, row.size, row.concurrency].join('|')
        rows.set(key, [...rows.get(key) ?? [], row])
      }
    }
    out[list] = [...rows.values()].map(combine)
  }
  return out
}
const micro = Object.fromEntries(settingsRuns.map(([label]) => [label, merge(Array.from({ length: runs }, (_, n) => read(`micro-${label}-${n + 1}.json`)))]))
const f = (value, digits = 0) => (value === undefined || value === null || Number.isNaN(value) ? '-' : value >= 100 || digits === 0 ? String(Math.round(value)) : String(Math.round(value * 10 ** digits) / 10 ** digits))
const lat = row => (row ? `${f(row.p50, 1)} / ${f(row.p95, 1)}` : '-')
const lat3 = row => (row ? `${f(row.p50, 1)} / ${f(row.p95, 1)} / ${f(row.p99, 1)}` : '-')
const out = []
const find = (run, list, test, variant, extra = {}) => micro[run]?.[list].find(row => row.test === test && row.variant === variant && Object.entries(extra).every(([key, value]) => row[key] === value))

// The queue's columns: Valkey (no commit setting of its own), then each Postgres shape with commit on and off. The outbox is
// Postgres too (its row and its finished record), so it has both.
const columns = [['Valkey', 'Valkey', 'durable'], ['Valkey with the outbox, commit on', 'Valkey with the outbox', 'durable'], ['Valkey with the outbox, commit off', 'Valkey with the outbox', 'async-commit'], ['Postgres, commit on', 'Postgres', 'durable'], ['Postgres, commit off', 'Postgres', 'async-commit'], ['Postgres as recommended, commit on', 'Postgres, as recommended', 'durable'], ['Postgres as recommended, commit off', 'Postgres, as recommended', 'async-commit']]
const heads = columns.map(([title]) => title)
out.push('### Queue: throughput', '', 'Jobs a second (the middle of the runs). "Commit on" and "commit off" are the Postgres setting `synchronous_commit` for the whole database, which the change that adds a job shares; "as recommended" claims and completes as single statements on a pool whose connections have `synchronous_commit = off`, in every setting. Every column but Valkey\'s alone writes a durable (or not, with commit off) row with the change.', '')
out.push(`| Case | Workers | ${heads.join(' | ')} |`, `| --- | ---: | ${heads.map(() => '---:').join(' | ')} |`)
for (const [test, label] of [['enqueue', 'Enqueue with a business row in one transaction (Valkey alone: the add only)'], ['drain', 'Claim and complete a backlog'], ['cycle', 'Enqueue, claim and complete in one loop']]) {
  for (const workers of test === 'enqueue' ? [16] : [1, 4, 16]) {
    out.push(`| ${label} | ${workers} | ${columns.map(([, variant, run]) => f(find(run, 'queue', test, variant, { workers })?.perSecond)).join(' | ')} |`)
  }
}
const relay = find('durable', 'queue', 'relay', 'Valkey with the outbox')
if (relay) out.push('', `The outbox's relay (its rows to Valkey, in batches of 100, one add each) moved ${f(relay.perSecond)} jobs a second. It commits once per batch, so a job today commits twice (its row with the change, and its finished record); the Postgres prototype commits three times (row, claim, complete), of which "as recommended" makes two without waiting for the disk (on a worker pool with synchronous_commit off).`)
out.push('', '### Queue: latency from enqueue to claim (ms, p50 / p95 / p99)', '', 'Jobs arrive at 200 a second without waiting for each other; workers are woken by the variant\'s own message (a publish; NOTIFY in the transaction, or after the commit for "as recommended"). The jobs take 5 seconds to be counted, so a variant that cannot keep up shows as a latency in seconds.', '')
out.push(`| Workers | ${heads.join(' | ')} |`, `| ---: | ${heads.map(() => '---').join(' | ')} |`)
for (const workers of [1, 4, 16]) out.push(`| ${workers} | ${columns.map(([, variant, run]) => lat3(find(run, 'queue', 'latency at 200 a second', variant, { workers }))).join(' | ')} |`)
const rollback = ['Valkey', 'Valkey with the outbox', 'Postgres', 'Postgres, as recommended'].map(variant => `${variant} ${f(find('durable', 'queue', 'after 20 rolled-back changes', variant)?.jobsLeft)}`).join(', ')
out.push('', `Jobs left over from 20 changes that rolled back after adding their job (0 is right): ${rollback}.`, '')

out.push('### Cache: read and write', '', 'Operations a second, then p50 / p95 in ms (the middle of the runs). Postgres: an unlogged table keyed by text.', '')
out.push('| Size | Case | Clients | Valkey | Postgres jsonb (commit on) | Postgres bytea (commit on) | Postgres jsonb (commit off) |', '| --- | --- | ---: | --- | --- | --- | --- |')
for (const size of ['1 KB', '100 KB']) {
  for (const test of ['read (hit)', 'write']) {
    for (const concurrency of [1, 16]) {
      const one = (run, variant) => {
        const row = find(run, 'cache', test, variant, { size, concurrency })
        return row ? `${f(row.perSecond)} (${lat(row)})` : '-'
      }
      out.push(`| ${size} | ${test} | ${concurrency} | ${one('durable', 'Valkey')} | ${one('durable', 'Postgres jsonb')} | ${one('durable', 'Postgres bytea')} | ${one('async-commit', 'Postgres jsonb')} |`)
    }
  }
}

out.push('', '### Rate-limit counter: increment with an expiry', '', 'Hits a second, then p50 / p95 / p99 in ms (the middle of the runs); for one key the number of hits allowed and the number that errored. In the last row, "slowest hit" is the longest a hit that went through waited (Valkey\'s client reconnects and waits; Postgres\'s fails at once), and "slowest failure" the longest a failing hit took to fail.', '')
out.push('| Case | Valkey | Postgres (commit on) | Postgres (commit off) |', '| --- | --- | --- | --- |')
const counterTests = [...new Set((micro.durable?.counters ?? []).map(row => row.test))]
for (const test of counterTests) {
  const one = (run, variant) => {
    const row = find(run, 'counters', test, variant)
    if (!row) return '-'
    const stall = row.errors > 0 || test.includes('cut') ? `; slowest hit ${f(row.max, 1)} ms (p99.9 ${f(row.p999, 1)}), slowest failure ${f(row.errorMax, 1)} ms` : ''
    return `${f(row.perSecond)} (${lat3(row)})${row.allowed === undefined ? '' : `; allowed ${row.allowed}, errors ${row.errors}`}${stall}`
  }
  out.push(`| ${test} | ${one('durable', 'Valkey')} | ${one('durable', 'Postgres')} | ${one('async-commit', 'Postgres')} |`)
}

out.push('', '### Messages between containers', '', 'Publish and subscribe against NOTIFY and LISTEN: median and 95th percentile of the round trip (ms) from one sender, and what 16 senders achieve, with how many of those messages arrived.', '')
out.push('| Variant | Round trip p50 / p95 (ms) | 16 senders: sent a second | Received of sent |', '| --- | --- | ---: | --- |')
for (const row of micro.durable?.messages ?? []) out.push(`| ${row.variant} | ${f(row.roundTrip.p50, 2)} / ${f(row.roundTrip.p95, 2)} | ${f(row.sentPerSecond)} | ${f(row.received)} of ${f(row.sent)} |`)

if (phases.length) {
  out.push('', '### The extra load on Postgres while the content API runs', '')
  out.push(`k6 at 20 virtual users for ${duration} against one \`all\` container on the full-size instance, its Postgres and Valkey in containers of their own. The background work is one process on a pool of 10 connections: a queue (enqueue with a business row, 4 consumers), a cache (1 KB, nine reads to one write) and counter hits, on Valkey (the queue as it runs today, with its outbox) or on Postgres (the queue as recommended, its workers on a second pool of 10 connections). Paced: 100 jobs, 800 cache operations and 400 counter hits a second (about one counter hit and two cache reads for each of the content API's requests, and a job for every few). Unpaced: each of 8 clients on queue, cache and counters, as fast as they go. A job counts once (when it is added). The container CPU is the API, k6 and the load generator together.`, '')
  out.push('| Phase | Content API req/s | Content API p50 / p95 / p99 (ms) | Background ops a second | Postgres CPU (cores) | Valkey CPU (cores) | Container CPU (cores) | Postgres connections (mean / max) | Transactions a second |', '| --- | ---: | --- | ---: | ---: | ---: | ---: | --- | ---: |')
  for (const entry of phases) {
    const data = read(`phase-${entry.phase.replace(/[^a-z]+/gi, '-')}.json`)
    const k6 = data?.k6
    out.push(`| ${entry.phase} | ${f(k6?.rate)} | ${f(k6?.p50, 1)} / ${f(k6?.p95, 1)} / ${f(k6?.p99, 1)} | ${f(data?.backgroundPerSecond)} | ${f(entry.postgresCpu / entry.wall, 2)} | ${f(entry.valkeyCpu / entry.wall, 2)} | ${f(entry.workCpu / entry.wall, 2)} | ${f(data?.connections?.mean, 1)} / ${f(data?.connections?.max)} | ${f(data?.transactionsPerSecond)} |`)
  }
}

const settings = micro.durable?.settings ?? {}
const commitOf = run => (micro[run]?.commit ? `${f(micro[run].commit.p50, 2)} ms (p95 ${f(micro[run].commit.p95, 2)})` : '-')
const ordered = [...spreads].sort((a, b) => a - b)
const noise = ordered.length ? `Between the ${runs} runs, a cell's highest result over its lowest was ${f(ordered[Math.floor(ordered.length / 2)], 2)}x at the median and ${f(ordered[Math.floor(ordered.length * 0.9)], 2)}x at the 90th percentile (${ordered.length} cells); the single largest was ${f(ordered[ordered.length - 1], 1)}x.` : ''
const markdown = `${out.join('\n')}\n\nMachine and servers: ${machine}. Postgres settings (commit on): ${Object.entries(settings).map(([key, value]) => `${key} ${value}`).join(', ')}; one insert with its commit takes ${commitOf('durable')} on this disk (${commitOf('async-commit')} with \`synchronous_commit\` off); the second setting changes only that. Valkey: password, noeviction, no persistence, as the deploy template. ${seconds} seconds a case, each micro run made ${runs} times and the middle value kept. ${noise}\n`
console.log(markdown)
if (outFile) {
  mkdirSync(resolve(outFile, '..'), { recursive: true })
  writeFileSync(outFile, markdown)
}
