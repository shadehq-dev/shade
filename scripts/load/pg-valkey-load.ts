// The content API part of `pg-valkey.mjs`, run in the Linux container on the driver's own Postgres and Valkey.
//
//   node scripts/load/pg-valkey-load.ts prepare   seeds the instance (seed.ts, named `pgvk`), makes a read token and lets the
//                                                  backlog the seed leaves drain
//   node scripts/load/pg-valkey-load.ts phase     one phase (`PHASE`): the API's content API under k6 for 30 seconds, with or
//                                                  without background work on Valkey or on Postgres beside it
//
// The driver reads the two servers' CPU from their containers between the markers `<phase>.start` and `<phase>.end`
// that a phase writes to `$OUT`. Here the phase samples Postgres's connections and its transaction rate.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createDb } from '../../shade/exports/db.ts'
import { createApiToken, createLocalFiles, createPreviewTokens, log, trace, createVault, type ServiceContext } from '../../shade/exports/core.ts'
import { resetPermissions } from '../../shade/exports/testing.ts'
import { loadDevModules } from '../../shade/exports/installed.ts'
import { registerE2eModules, type E2eModule } from '../../e2e/modules.ts'
import { FIXTURE_PLUGINS, PLUGIN_FOLDERS, seedInstance, sqlOn, startApi, type InstanceInfo } from './seed.ts'
import { benchDatabase, jobPayload, open, outboxQueue, postgresCache, postgresCounter, postgresQueue, SCHEMA, valkeyCache, valkeyCounter, valkeyPorts, Waker, type Cache, type Counter, type Queue } from './pg-valkey-variants.ts'

const mode = process.argv[2]
const OUT = process.env.OUT ?? '/out'
const NAME = 'pgvk'
const PORT = 4341
const READ_FILE = '/tmp/pgvk-read.json'
const DURATION = process.env.DURATION ?? '30s'
const VUS = process.env.VUS ?? '20'
const PROXY_SECRET = 'perf-proxy-secret-perf-proxy-secret-0123456789'
const log2 = (text: string) => console.error(`[pgvk] ${text}`)
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const now = () => performance.now()
const stop = async (child: { kill: (signal: string) => boolean, once: (event: string, handler: () => void) => unknown }) => {
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  child.kill('SIGKILL')
  await exited
}

const server = process.env.SHADE_TEST_DATABASE_URL!
const redisUrl = process.env.SHADE_TEST_REDIS_URL!

if (mode === 'prepare') {
  const info = await seedInstance(NAME, Number(process.env.SCALE ?? 1))
  // A read token, and the slugs of posts the content API can answer for (as perf-load.ts does).
  const db = createDb(info.databaseUrl, { max: 1 })
  const [owner] = await sqlOn(db)(`select id from team_members where email = '${info.admin.email}'`)
  resetPermissions()
  await registerE2eModules((await loadDevModules([...PLUGIN_FOLDERS, ...FIXTURE_PLUGINS])).map(({ plugin, dir }) => ({ plugin, dir }) as unknown as E2eModule))
  const ctx: ServiceContext = { db, actor: { id: owner!.id!, role: 'admin', name: 'Perf' }, via: 'cli', files: createLocalFiles({ root: '/work/uploads', publicBaseUrl: `${info.apiUrl}/uploads` }), rebuild: { request: () => {}, flush: async () => {} }, log, trace, vault: createVault(info.appSecret, 'shade:plugin-settings'), previews: createPreviewTokens(info.appSecret) }
  const token = (await createApiToken(ctx, { name: 'Perf read', kind: 'read' })).raw
  const published = (await sqlOn(db)('select slug from website_posts where status = \'published\' and slug ~ \'^bericht-[0-9]+$\' order by slug')).map(row => row.slug!)
  const slugs = Array.from({ length: 50 }, (_, n) => published[Math.floor(n * published.length / 50)]!)
  writeFileSync(READ_FILE, JSON.stringify({ token, slugs }))
  await db.$client.end()

  // The seed leaves a backlog no worker ran (queued mail, address follows): one container works it off, so the phases start at rest.
  const { child } = await startApi(info, PORT, 'all', { SHADE_PROXY_SECRET: PROXY_SECRET })
  const watch = createDb(info.databaseUrl, { max: 1 })
  const commits = async () => Number((await sqlOn(watch)('select xact_commit from pg_stat_database where datname = current_database()'))[0]!.xact_commit)
  const began = Date.now()
  let quiet = 0
  let last = await commits()
  while (quiet < 2 && Date.now() - began < 300_000) {
    await sleep(5000)
    const next = await commits()
    quiet = next - last <= 12 ? quiet + 1 : 0
    last = next
  }
  log2(`backlog drained after ${Math.round((Date.now() - began) / 1000)} s`)
  await watch.$client.end()
  await stop(child)
  process.exit(0)
}

// ── One phase ───────────────────────────────────────────────────────────────────────────────────────────────────────
const phase = process.env.PHASE!
const slug = phase.replace(/[^a-z]+/gi, '-')
const info = JSON.parse(readFileSync(`/cache/instance-${NAME}.json`, 'utf8')) as InstanceInfo
const { token, slugs } = JSON.parse(readFileSync(READ_FILE, 'utf8')) as { token: string, slugs: string[] }
const backend = phase.includes('Valkey') ? 'valkey' : phase.includes('Postgres') ? 'postgres' : null
const paced = phase.includes('paced') && !phase.includes('unpaced')

/** What the background does: the content API's neighbours, a queue, a cache and the counters, each of one backend. */
const PACED = { jobs: 100, cache: 800, hits: 400 }
const UNPACED_CLIENTS = 8
let background = 0
const stopFlag = { on: false }
const workers: Promise<void>[] = []
let cleanup: (() => Promise<void>) | null = null

if (backend) {
  const bench = await benchDatabase(server, `pgvk_load_${slug}`.toLowerCase().slice(0, 60))
  // The pool the product's own default has (createDb: 10), so what Postgres sees is what an instance would open.
  const pool = open(bench.url, 10)
  const workerPool = open(bench.url, 10, true)
  await pool.sql.unsafe(SCHEMA)
  const ports = valkeyPorts(redisUrl, `pgvk-load-${randomBytes(3).toString('hex')}:`)
  await ports.ping()
  const queue: Queue = backend === 'valkey' ? outboxQueue(pool.sql, ports) : postgresQueue(pool.sql, 'recommended', workerPool.sql)
  const cache: Cache = backend === 'valkey' ? valkeyCache(ports) : postgresCache(pool.sql, 'jsonb')
  const counter: Counter = backend === 'valkey' ? valkeyCounter(ports) : postgresCounter(pool.sql)
  const body = randomBytes(768).toString('base64')
  for (let k = 0; k < 1000; k++) await cache.set(`k${k}`, { n: k, body }, 3_600_000)

  const wake = new Waker()
  const relayWake = new Waker()
  const unsubscribe = backend === 'valkey'
    ? await ports.ports.messages.subscribe('packages', () => relayWake.fire())
    : await pool.sql.listen('queue', () => wake.fire()).then(listener => () => listener.unlisten())
  // The relay (outbox variant only) and four consumers.
  if (queue.relay) {
    workers.push((async () => {
      while (!stopFlag.on) {
        await relayWake.wait(1000)
        if (await queue.relay!()) wake.fire()
      }
    })())
  }
  for (let worker = 0; worker < 4; worker++) {
    workers.push((async () => {
      while (!stopFlag.on) {
        const job = await queue.claim(`w${worker}`).catch(() => null)
        if (!job) {
          await wake.wait(1000)
          continue
        }
        await queue.complete(job)
      }
    })())
  }
  // A job counts once, when it is added; the consumers' claims and completions are the same job's.
  const addJob = async (n: number) => {
    await queue.enqueue(jobPayload(n))
    await queue.wake?.()
    background++
  }
  const cacheOp = async () => {
    const key = `k${Math.floor(Math.random() * 1000)}`
    if (Math.random() < 0.1) await cache.set(key, { n: 0, body }, 3_600_000)
    else await cache.get(key)
    background++
  }
  const hit = async () => {
    await counter.hit(`ip:${Math.floor(Math.random() * 5000)}`, { limit: 100, windowMs: 60_000 })
    background++
  }

  if (paced) {
    // Open loop: each tick starts its share of operations, without waiting for the earlier ones.
    const start = now()
    const issued = { jobs: 0, cache: 0, hits: 0 }
    workers.push((async () => {
      let inFlight = 0
      while (!stopFlag.on) {
        const due = (now() - start) / 1000
        for (const [kind, rate, run] of [['jobs', PACED.jobs, () => addJob(issued.jobs)], ['cache', PACED.cache, cacheOp], ['hits', PACED.hits, hit]] as const) {
          while (issued[kind] < due * rate && inFlight < 300) {
            issued[kind]++
            inFlight++
            void run().catch(() => undefined).finally(() => {
              inFlight--
            })
          }
        }
        await sleep(10)
      }
    })())
  } else {
    let n = 0
    for (let client = 0; client < UNPACED_CLIENTS; client++) {
      for (const run of [() => addJob(n++), cacheOp, hit]) {
        workers.push((async () => {
          while (!stopFlag.on) await run().catch(() => sleep(5))
        })())
      }
    }
  }
  cleanup = async () => {
    stopFlag.on = true
    relayWake.fire()
    wake.fire()
    await Promise.all(workers)
    await unsubscribe()
    await pool.close()
    await workerPool.close()
    await ports.close()
    await bench.drop()
  }
}

const { child } = await startApi(info, PORT, 'all', { SHADE_PROXY_SECRET: PROXY_SECRET })
const monitor = open(server, 1)
const total = async () => Number((await monitor.sql.unsafe('select sum(xact_commit + xact_rollback) as n from pg_stat_database'))[0]!.n)
const clients = async () => Number((await monitor.sql.unsafe('select count(*) as n from pg_stat_activity where backend_type = \'client backend\' and pid <> pg_backend_pid()'))[0]!.n)
await sleep(3000)

const counts: number[] = []
const sampler = (async () => {
  while (!stopFlag.on) {
    counts.push(await clients())
    await sleep(500)
  }
})()
const transactionsFrom = await total()
const backgroundFrom = background
writeFileSync(`${OUT}/${slug}.start`, String(Date.now()))
const startedAt = now()
const summaryFile = `/tmp/k6-${slug}.json`
await new Promise<void>((resolve, reject) => {
  const run = spawn('/cache/k6', ['run', '--quiet', '--summary-export', summaryFile, '/work/shade/scripts/load/content.js'], {
    env: { ...process.env, BASE_URL: `http://127.0.0.1:${PORT}`, TOKEN: token, COLLECTION: 'website-posts', SLUGS: slugs.join(','), VUS, DURATION },
    stdio: ['ignore', 'ignore', 'inherit']
  })
  run.on('exit', code => (code === 0 || code === 99 ? resolve() : reject(new Error(`k6 exited with ${code}`))))
})
const seconds = (now() - startedAt) / 1000
writeFileSync(`${OUT}/${slug}.end`, String(Date.now()))
const transactions = (await total()) - transactionsFrom
const backgroundDone = background - backgroundFrom
stopFlag.on = true
await sampler
await monitor.close()
await cleanup?.()
await stop(child)

const metrics = (JSON.parse(readFileSync(summaryFile, 'utf8')) as { metrics: Record<string, Record<string, number>> }).metrics
const duration = metrics.http_req_duration!
writeFileSync(`${OUT}/phase-${slug}.json`, JSON.stringify({
  phase,
  seconds,
  k6: { rate: metrics.http_reqs!.rate, p50: duration['p(50)'], p95: duration['p(95)'], p99: duration['p(99)'], checks: metrics.checks?.value },
  backgroundPerSecond: backend ? backgroundDone / seconds : 0,
  connections: { mean: counts.reduce((sum, count) => sum + count, 0) / Math.max(1, counts.length), max: Math.max(0, ...counts) },
  transactionsPerSecond: transactions / seconds
}, null, 2))
log2(`${phase}: ${Math.round(metrics.http_reqs!.rate!)} req/s, p95 ${Math.round(duration['p(95)']!)} ms`)
process.exit(0)
