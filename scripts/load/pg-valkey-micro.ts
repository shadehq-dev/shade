// The queue, cache, counter and message measurements of `pg-valkey.mjs`, run in the Linux container against one Postgres
// and one Valkey (`PGVK_PG_URL`, `PGVK_REDIS_URL`), each case a few seconds on its own throwaway database. The two sides
// are in `pg-valkey-variants.ts`. Results go to `$OUT/micro-<label>.json`; progress lines start with `[pgvk]`.
import { randomBytes } from 'node:crypto'
import { connect } from 'node:net'
import { readFileSync, writeFileSync } from 'node:fs'
import { benchDatabase, Waker, jobPayload, open, outboxQueue, postgresCache, postgresCounter, postgresQueue, SCHEMA, valkeyCache, valkeyCounter, valkeyPorts, valkeyQueue, type Cache, type Counter, type Queue, type Sql } from './pg-valkey-variants.ts'

const server = process.env.PGVK_PG_URL!
const redisUrl = process.env.PGVK_REDIS_URL!
const label = process.env.PGVK_LABEL ?? 'run'
const OUT = process.env.OUT ?? '/out'
const quick = process.env.QUICK === '1'
/** Seconds per timed case. */
const SECONDS = quick ? 1 : Number(process.env.SECONDS ?? 4)
const DRAIN_JOBS = quick ? 500 : 6000

const log = (text: string) => console.error(`[pgvk] ${text}`)
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const now = () => performance.now()

interface Timing { ops: number, perSecond: number, p50: number, p95: number, p99: number, p999: number, max: number, errors: number, errorMax: number }

function percentiles(samples: number[]): { p50: number, p95: number, p99: number, p999: number, max: number } {
  const sorted = Float64Array.from(samples).sort()
  const at = (share: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]! : Number.NaN)
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), p999: at(0.999), max: sorted.length ? sorted[sorted.length - 1]! : Number.NaN }
}
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/** `concurrency` closed loops of `work` for `seconds`: how many finished, how fast, and how long each took. */
async function loop(concurrency: number, seconds: number, work: (worker: number, step: number) => Promise<void>): Promise<Timing> {
  const latencies: number[] = []
  let errors = 0
  let errorMax = 0
  const stopAt = now() + seconds * 1000
  const started = now()
  await Promise.all(Array.from({ length: concurrency }, async (_, worker) => {
    for (let step = 0; now() < stopAt; step++) {
      const from = now()
      try {
        await work(worker, step)
        latencies.push(now() - from)
      } catch {
        errors++
        errorMax = Math.max(errorMax, now() - from)
        await sleep(5)
      }
    }
  }))
  const elapsed = (now() - started) / 1000
  return { ops: latencies.length, perSecond: round(latencies.length / elapsed, 0), ...Object.fromEntries(Object.entries(percentiles(latencies)).map(([key, value]) => [key, round(value)])) as Omit<Timing, 'ops' | 'perSecond' | 'errors' | 'errorMax'>, errors, errorMax: round(errorMax) }
}

/** Raw RESP over a socket, for what the driver has no port for (killing connections in the failure case). */
function valkeyCommand(...parts: string[]): Promise<void> {
  const url = new URL(redisUrl)
  return new Promise((resolve, reject) => {
    const socket = connect(Number(url.port || 6379), url.hostname)
    const resp = (args: string[]) => `*${args.length}\r\n${args.map(arg => `$${Buffer.byteLength(arg)}\r\n${arg}\r\n`).join('')}`
    const password = decodeURIComponent(url.password)
    socket.on('error', reject)
    socket.on('connect', () => {
      if (password) socket.write(resp(['AUTH', password]))
      socket.write(resp(parts))
    })
    let replies = 0
    socket.on('data', (chunk) => {
      replies += chunk.toString().split('\r\n').filter(line => /^[+:-]/.test(line)).length
      if (replies >= (password ? 2 : 1)) {
        socket.end()
        resolve()
      }
    })
  })
}

const result = {
  label,
  seconds: SECONDS,
  queue: [] as Record<string, unknown>[],
  cache: [] as Record<string, unknown>[],
  counters: [] as Record<string, unknown>[],
  messages: [] as Record<string, unknown>[],
  settings: {} as Record<string, string>,
  /** One insert and its commit, one client: what a durable commit costs on this disk. */
  commit: {} as Record<string, number>
}

const database = await benchDatabase(server, `pgvk_${label}`)
const setup = open(database.url, 1)
await setup.sql.unsafe(SCHEMA)
for (const name of ['synchronous_commit', 'fsync', 'shared_buffers', 'max_connections']) {
  result.settings[name] = String((await setup.sql.unsafe(`show ${name}`))[0]![name])
}

{
  const timing = await loop(1, 2, async () => {
    await setup.sql`insert into orders (total) values (1)`
  })
  result.commit = { perSecond: timing.perSecond, p50: timing.p50, p95: timing.p95 }
}
await setup.close()

const ports = valkeyPorts(redisUrl, `pgvk-${label}-${randomBytes(3).toString('hex')}:`)
await ports.ping()

// ── Queue ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The queue cases' Valkey connection: new for each case, on a Valkey emptied first (a case's backlog must not be the next one's). */
let queuePorts = ports
async function freshValkey(): Promise<void> {
  await valkeyCommand('FLUSHALL')
  if (queuePorts !== ports) await queuePorts.close()
  queuePorts = valkeyPorts(redisUrl, `pgvk-${label}-${randomBytes(3).toString('hex')}:`)
  await queuePorts.ping()
}

type QueueMaker = (sql: Sql, workers: Sql) => { queue: Queue, subscribe(wake: () => void): Promise<() => Promise<void>> }
const queueMakers: QueueMaker[] = [
  () => ({ queue: valkeyQueue(queuePorts), subscribe: wake => queuePorts.ports.messages.subscribe('packages', wake) }),
  sql => ({ queue: outboxQueue(sql, queuePorts), subscribe: wake => queuePorts.ports.messages.subscribe('packages', wake) }),
  (sql, workers) => ({
    queue: postgresQueue(sql, 'recommended', workers),
    async subscribe(wake) {
      const listener = await sql.listen('queue', wake)
      return () => listener.unlisten()
    }
  }),
  sql => ({
    queue: postgresQueue(sql),
    async subscribe(wake) {
      const listener = await sql.listen('queue', wake)
      return () => listener.unlisten()
    }
  })
]

/** A pool for the queue's enqueues, and one beside it for its workers, whose commits do not wait for the disk. */
function openQueue(max: number) {
  const main = open(database.url, max)
  const workers = open(database.url, max, true)
  return { sql: main.sql, workers: workers.sql, close: async () => {
    await main.close()
    await workers.close()
  }
  }
}

async function queueCases(make: QueueMaker): Promise<void> {
  const reset = open(database.url, 1)
  const fresh = async () => {
    await reset.sql.unsafe('truncate orders, queue_outbox, pg_jobs')
    await freshValkey()
  }
  const sample = make(reset.sql, reset.sql).queue
  const name = sample.name
  log(`queue: ${name}`)

  // Enqueue alone: 16 producers, each adds a job (with a business row in one transaction where the variant has one).
  {
    await fresh()
    const pool = openQueue(16)
    const { queue } = make(pool.sql, pool.workers)
    let n = 0
    const timing = await loop(16, SECONDS, async () => {
      await queue.enqueue(jobPayload(n++))
    })
    result.queue.push({ test: 'enqueue', variant: name, workers: 16, ...timing })
    // The outbox variant's relay: its due rows to Valkey.
    if (queue.relay) {
      const from = now()
      const moved = await queue.relay()
      result.queue.push({ test: 'relay', variant: name, jobs: moved, perSecond: round(moved / ((now() - from) / 1000), 0) })
    }
    await pool.close()
  }

  for (const workers of [1, 4, 16]) {
    // Drain: a backlog claimed and completed by `workers` workers until none is left.
    {
      await fresh()
      const pool = openQueue(workers + 4)
      const { queue } = make(pool.sql, pool.workers)
      await Promise.all(Array.from({ length: 8 }, async (_, producer) => {
        for (let n = producer; n < DRAIN_JOBS; n += 8) await queue.enqueue(jobPayload(n))
      }))
      await queue.relay?.()
      const latencies: number[] = []
      let done = 0
      const from = now()
      await Promise.all(Array.from({ length: workers }, async (_, worker) => {
        for (;;) {
          const began = now()
          const job = await queue.claim(`worker-${worker}`)
          if (!job) return
          await queue.complete(job)
          latencies.push(now() - began)
          done++
        }
      }))
      const elapsed = (now() - from) / 1000
      result.queue.push({ test: 'drain', variant: name, workers, jobs: done, perSecond: round(done / elapsed, 0), ...Object.fromEntries(Object.entries(percentiles(latencies)).map(([key, value]) => [key, round(value)])) })
      await pool.close()
    }

    // Cycle: each worker adds a job, claims one and completes it, over and over (enqueue, claim and complete together).
    {
      await fresh()
      const pool = openQueue(workers + 2)
      const { queue } = make(pool.sql, pool.workers)
      const relaying = { on: true }
      const relay = (async () => {
        while (relaying.on) {
          if (!(await queue.relay?.())) await sleep(5)
        }
      })()
      let n = 0
      const timing = await loop(workers, SECONDS, async (worker) => {
        await queue.enqueue(jobPayload(n++))
        for (;;) {
          const job = await queue.claim(`worker-${worker}`)
          if (job) return await queue.complete(job)
          await sleep(1)
        }
      })
      relaying.on = false
      await relay
      result.queue.push({ test: 'cycle', variant: name, workers, ...timing })
      await pool.close()
    }

    // Latency: 200 jobs a second arrive (not waiting for each other), `workers` workers woken by the variant's own message
    // (Postgres: NOTIFY in the transaction; Valkey: a publish after the add, as the outbox's relay and consumer are woken).
    {
      await fresh()
      const pool = openQueue(workers + 8)
      const { queue, subscribe } = make(pool.sql, pool.workers)
      const wake = new Waker()
      const relayWake = new Waker()
      let stopped = false
      const relayLoop = queue.relay
        ? (async () => {
            while (!stopped) {
              await relayWake.wait(1000)
              if (await queue.relay!()) {
                wake.fire()
                void queue.wake?.()
              }
            }
          })()
        : null
      const unsubscribe = await subscribe(() => (queue.relay ? relayWake.fire() : wake.fire()))
      const latencies: number[] = []
      const consumers = Array.from({ length: workers }, async (_, worker) => {
        while (!stopped) {
          const job = await queue.claim(`worker-${worker}`)
          if (!job) {
            await wake.wait(1000)
            continue
          }
          const payload = job.payload as { sent?: number, data?: { sent?: number } }
          latencies.push(now() - (payload.sent ?? payload.data!.sent!))
          await queue.complete(job)
        }
      })
      const total = Math.floor(SECONDS * 200)
      const tick = now()
      const adds: Promise<void>[] = []
      for (let n = 0; n < total; n++) {
        const due = tick + n * 5
        await sleep(Math.max(0, due - now()))
        adds.push(queue.enqueue({ ...jobPayload(n), sent: now() }).then(() => queue.wake?.()))
      }
      await Promise.all(adds)
      const until = now() + 5000
      while (latencies.length < total && now() < until) await sleep(20)
      stopped = true
      relayWake.fire()
      wake.fire()
      await Promise.all([relayLoop, ...consumers].filter(Boolean))
      await unsubscribe()
      result.queue.push({ test: 'latency at 200 a second', variant: name, workers, jobs: latencies.length, ...Object.fromEntries(Object.entries(percentiles(latencies)).map(([key, value]) => [key, round(value)])) })
      await pool.close()
    }
  }

  // Enqueue inside a transaction that fails: does the job vanish with it? (The row does for Postgres and the outbox; a
  // Valkey add made before the rollback stays.)
  {
    await fresh()
    const pool = openQueue(2)
    const { queue } = make(pool.sql, pool.workers)
    let survived = 0
    for (let n = 0; n < 20; n++) {
      try {
        await pool.sql.begin(async (tx) => {
          await tx`insert into orders (total) values (1)`
          if (name === 'Valkey') await queue.enqueue(jobPayload(n))
          else if (name.startsWith('Postgres')) await tx`insert into pg_jobs (queue, payload) values ('bench', '{}'::jsonb)`
          else await tx`insert into queue_outbox (queue, payload) values ('bench', '{}'::jsonb)`
          throw new Error('rolled back')
        })
      } catch {
        // The point.
      }
    }
    await queue.relay?.()
    for (;;) {
      const job = await queue.claim('check')
      if (!job) break
      survived++
      await queue.complete(job)
    }
    result.queue.push({ test: 'after 20 rolled-back changes', variant: name, jobsLeft: survived })
    await pool.close()
  }
  await reset.close()
}
for (const make of queueMakers) await queueCases(make)

// `ONLY=queue`: a re-run of the queue cases alone, written into the earlier run's file in place of its queue rows.
if (process.env.ONLY === 'queue') {
  const file = `${OUT}/micro-${label}.json`
  const earlier = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...earlier, queue: result.queue, commit: result.commit }, null, 2))
  log('done')
  process.exit(0)
}

// ── Cache ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// Values that do not compress (random text), so a TOASTed jsonb is not helped by its compression, and Valkey holds the same bytes.
const value = (bytes: number, n: number) => ({ n, body: randomBytes(Math.floor(bytes * 0.75)).toString('base64'), tags: ['site', 'page'] })
for (const [sizeLabel, bytes, keys] of [['1 KB', 1024, 1000], ['100 KB', 102_400, 100]] as const) {
  const pool = open(database.url, 16)
  const variants: [string, Cache][] = [['Valkey', valkeyCache(ports)], ['Postgres jsonb', postgresCache(pool.sql, 'jsonb')], ['Postgres bytea', postgresCache(pool.sql, 'bytea')]]
  for (const [name, cache] of variants) {
    log(`cache: ${name} ${sizeLabel}`)
    for (let k = 0; k < keys; k++) await cache.set(`k${k}`, value(bytes, k), 600_000)
    for (const concurrency of [1, 16]) {
      const read = await loop(concurrency, SECONDS, async () => {
        if (!await cache.get(`k${Math.floor(Math.random() * keys)}`)) throw new Error('miss')
      })
      result.cache.push({ test: 'read (hit)', variant: name, size: sizeLabel, concurrency, ...read })
      const write = await loop(concurrency, SECONDS, async (_, step) => {
        await cache.set(`k${Math.floor(Math.random() * keys)}`, value(bytes, step), 600_000)
      })
      result.cache.push({ test: 'write', variant: name, size: sizeLabel, concurrency, ...write })
    }
  }
  await pool.close()
}

// ── Counters ────────────────────────────────────────────────────────────────────────────────────────────────────────
const WINDOW = { limit: 1000, windowMs: 60_000 }
async function counterCases(name: string, counter: Counter, kill: () => Promise<void>): Promise<void> {
  log(`counters: ${name}`)
  const many = await loop(16, SECONDS, async () => {
    await counter.hit(`many:${Math.floor(Math.random() * 10_000)}`, WINDOW)
  })
  result.counters.push({ test: '10,000 keys, 16 clients', variant: name, ...many })
  for (const [clients, tag] of [[16, 'a'], [64, 'b']] as const) {
    let allowed = 0
    const hot = await loop(clients, SECONDS, async () => {
      if ((await counter.hit(`hot:${tag}:${name}`, WINDOW)).allowed) allowed++
    })
    result.counters.push({ test: `one key, ${clients} clients (limit ${WINDOW.limit})`, variant: name, ...hot, allowed })
  }
  // Connections cut four times a second while 16 clients hit one key: nothing counted past the limit is allowed, and a
  // hit that cannot be counted is an error (the caller answers 503), never a pass.
  let allowed = 0
  const stop = { on: true }
  const killer = (async () => {
    while (stop.on) {
      await sleep(250)
      await kill().catch(() => undefined)
    }
  })()
  const broken = await loop(16, SECONDS, async () => {
    if ((await counter.hit(`cut:${name}`, { limit: 500, windowMs: 60_000 })).allowed) allowed++
  })
  stop.on = false
  await killer
  result.counters.push({ test: 'one key, connections cut 4 a second (limit 500)', variant: name, ...broken, allowed })
}
{
  const pool = open(database.url, 64)
  await counterCases('Valkey', valkeyCounter(ports), () => valkeyCommand('CLIENT', 'KILL', 'TYPE', 'normal', 'SKIPME', 'yes'))
  const admin = open(database.url, 1)
  await counterCases('Postgres', postgresCounter(pool.sql), async () => {
    await admin.sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`
  })
  await admin.close()
  await pool.close()
}

// ── Messages ────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  log('messages')
  const pool = open(database.url, 16)
  const sides: { name: string, send(): Promise<void>, listen(handler: () => void): Promise<() => Promise<void>> }[] = [
    { name: 'Valkey publish', send: () => ports.ports.messages.publish('packages', { kind: 'ping' } as never), listen: handler => ports.ports.messages.subscribe('packages', handler) },
    {
      name: 'Postgres NOTIFY',
      send: async () => {
        await pool.sql`select pg_notify('ping', 'x')`
      },
      async listen(handler) {
        const listener = await pool.sql.listen('ping', handler)
        return () => listener.unlisten()
      }
    }
  ]
  for (const side of sides) {
    let received = 0
    let arrived: (() => void) | null = null
    const unlisten = await side.listen(() => {
      received++
      arrived?.()
    })
    await sleep(100)
    const latencies: number[] = []
    for (let n = 0; n < (quick ? 100 : 1000); n++) {
      const from = now()
      const heard = new Promise<void>((resolve) => {
        arrived = resolve
      })
      await side.send()
      await heard
      latencies.push(now() - from)
    }
    arrived = null
    received = 0
    const burst = await loop(16, SECONDS, () => side.send())
    await sleep(500)
    result.messages.push({ variant: side.name, roundTrip: Object.fromEntries(Object.entries(percentiles(latencies)).map(([key, value]) => [key, round(value)])), sentPerSecond: burst.perSecond, received, sent: burst.ops })
    await unlisten()
  }
  await pool.close()
}

writeFileSync(`${OUT}/micro-${label}.json`, JSON.stringify(result, null, 2))
await ports.close()
await database.drop()
log('done')
process.exit(0)
