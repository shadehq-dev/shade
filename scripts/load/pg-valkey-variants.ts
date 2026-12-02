// The two sides of the Postgres-against-Valkey measurement (`pg-valkey.mjs`): what SHADE does on Valkey today (its own
// driver, `apps/api/src/redis/`, so the same Lua scripts and commands) and a prototype of the same work on Postgres.
// The prototypes live here only, in the measuring scripts: nothing of them is in the product's ports.
//
// What the prototypes leave out (so they are simpler than a product driver would be): a job claimed by a consumer that
// died is never handed out again, there are no delayed jobs, no dedupe key and no retry; a cache has no groups. Each
// would add work to the Postgres side, so the numbers favour it a little.
import { createDb } from '../../shade/exports/db.ts'
import { createRedisPorts, type RedisPorts } from '../../apps/api/src/redis/driver.ts'

export type Sql = ReturnType<typeof createDb>['$client']

export interface Job { id: string, payload: unknown }

/** The queue as the measurements use it: one job in, one claimed, one completed. */
export interface Queue {
  name: string
  /** Adds a job together with a small business row in one transaction, when the variant can (otherwise just the job). */
  enqueue(payload: unknown): Promise<void>
  /** One job for `consumer`, or null. */
  claim(consumer: string): Promise<Job | null>
  complete(job: Job): Promise<void>
  /** Called once the last job is in (the outbox variant's relay runs here and while draining). */
  relay?(): Promise<number>
  /** Whether a wake-up message should follow an enqueue (the variant brings its own: NOTIFY in the transaction, a publish after the add). */
  wake?(): Promise<void>
}

export interface Cache {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown, ttlMs: number): Promise<void>
}

export interface Counter {
  hit(key: string, window: { limit: number, windowMs: number }): Promise<{ count: number, allowed: boolean }>
}

export const open = (url: string, max: number): { sql: Sql, close(): Promise<void> } => {
  const db = createDb(url, { max })
  return { sql: db.$client, close: () => db.$client.end() }
}

/** A throwaway database on the server: its URL, and a way to drop it. */
export async function benchDatabase(server: string, name: string): Promise<{ url: string, drop(): Promise<void> }> {
  const admin = open(server, 1)
  await admin.sql.unsafe(`drop database if exists "${name}" with (force)`)
  await admin.sql.unsafe(`create database "${name}"`)
  await admin.close()
  const url = new URL(server)
  url.pathname = `/${name}`
  return {
    url: url.toString(),
    async drop() {
      const again = open(server, 1)
      await again.sql.unsafe(`drop database if exists "${name}" with (force)`)
      await again.close()
    }
  }
}

export const SCHEMA = `
create table orders (id uuid primary key default gen_random_uuid(), total int not null, created_at timestamptz not null default now());
-- The product's outbox, cut to the columns the queue's life touches (shade/features/queue/server/queue.sql.ts).
create table queue_outbox (
  id uuid primary key default gen_random_uuid(), queue text not null, payload jsonb not null,
  created_at timestamptz not null default now(), run_at timestamptz not null default now(),
  sent_at timestamptz, finished_at timestamptz, outcome text, attempts integer
);
create index queue_outbox_due_idx on queue_outbox (run_at) where finished_at is null;
-- The prototype: the table is the queue.
create table pg_jobs (
  id uuid primary key default gen_random_uuid(), queue text not null, payload jsonb not null,
  run_at timestamptz not null default now(), state text not null default 'ready',
  claimed_by text, claimed_at timestamptz, attempts integer not null default 0
);
create index pg_jobs_ready_idx on pg_jobs (queue, run_at, id) where state = 'ready';
create unlogged table pg_cache_json (key text primary key, value jsonb not null, expires_at timestamptz not null);
create unlogged table pg_cache_bytes (key text primary key, value bytea not null, expires_at timestamptz not null);
create unlogged table pg_counters (key text primary key, count integer not null, expires_at timestamptz not null);
`

/** A job of the size of an email's (a recipient, a template and its data). */
export const jobPayload = (n: number) => ({ to: `person-${n}@example.org`, template: 'order-confirmation', data: { order: n, lines: [{ sku: 'A-100', qty: 2 }, { sku: 'B-200', qty: 1 }], note: 'x'.repeat(120) } })

export const QUEUE = 'bench'

/** The Valkey side, through SHADE's own driver. */
export function valkeyPorts(url: string, prefix: string): RedisPorts {
  return createRedisPorts(url, { prefix })
}

/** Queue port alone: add, claim one, ack. What a job costs Valkey, without its record. */
export function valkeyQueue(ports: RedisPorts): Queue {
  const { queue, messages } = ports.ports
  return {
    name: 'Valkey',
    async enqueue(payload) {
      await queue.add(QUEUE, payload)
    },
    async claim(consumer) {
      const [job] = await queue.claim(QUEUE, consumer, { max: 1, visibilityMs: 60_000 })
      return job ? { id: job.id, payload: job.payload } : null
    },
    async complete(job) {
      await queue.ack(QUEUE, job.id)
    },
    wake: () => messages.publish('plugins', { kind: 'queue' } as never)
  }
}

/**
 * The queue as SHADE runs it now: a row in the outbox with the change (one transaction), a relay that marks a batch sent
 * (`for update skip locked`) and adds each to Valkey, a consumer that claims, records the job finished in the outbox and
 * acks (`features/queue/server/queue.ts`: `relayBatch`, `finish`).
 */
export function outboxQueue(sql: Sql, ports: RedisPorts): Queue {
  const { queue, messages } = ports.ports
  return {
    name: 'Valkey with the outbox',
    async enqueue(payload) {
      await sql.begin(async (tx) => {
        await tx`insert into orders (total) values (100)`
        await tx`insert into queue_outbox (queue, payload) values (${QUEUE}, ${tx.json(payload as never)})`
      })
    },
    async relay() {
      let total = 0
      for (let sent = 100; sent === 100;) {
        const rows = await sql.begin(async (tx) => {
          const found = await tx<{ id: string, payload: unknown }[]>`select id, payload from queue_outbox where finished_at is null and sent_at is null and run_at <= now() order by run_at, created_at limit 100 for update skip locked`
          if (found.length) await tx`update queue_outbox set sent_at = now() where id in ${tx(found.map(row => row.id))}`
          return found
        })
        for (const row of rows) await queue.add(QUEUE, { outbox: row.id, data: row.payload }, { dedupeKey: row.id })
        sent = rows.length
        total += sent
      }
      return total
    },
    async claim(consumer) {
      const [job] = await queue.claim(QUEUE, consumer, { max: 1, visibilityMs: 60_000 })
      return job ? { id: job.id, payload: job.payload } : null
    },
    async complete(job) {
      const { outbox } = job.payload as { outbox: string }
      await sql`update queue_outbox set finished_at = now(), outcome = 'done', attempts = 1, payload = '{}'::jsonb where id = ${outbox} and finished_at is null`
      await queue.ack(QUEUE, job.id)
    },
    wake: () => messages.publish('plugins', { kind: 'queue' } as never)
  }
}

/**
 * The Postgres prototype: the job row is inserted with the change, claimed with `for update skip locked`, completed by an update.
 * - `'naive'`: NOTIFY inside the enqueue's transaction, claim and complete as plain statements (as the database is set).
 * - `'recommended'`: the enqueue is as durable as the change it belongs to (the database's own commit setting) and NOTIFY
 *   goes out after the commit (the caller's `wake`); claim and complete are transactions with `set local
 *   synchronous_commit = off` (a job may run twice after a crash, which the handlers already allow).
 */
export function postgresQueue(sql: Sql, mode: 'naive' | 'recommended' = 'naive'): Queue {
  const recommended = mode === 'recommended'
  return {
    name: recommended ? 'Postgres, as recommended' : 'Postgres',
    async enqueue(payload) {
      await sql.begin(async (tx) => {
        await tx`insert into orders (total) values (100)`
        await tx`insert into pg_jobs (queue, payload) values (${QUEUE}, ${tx.json(payload as never)})`
        // The wake-up rides on the commit: listeners hear of it exactly when the row is visible.
        if (!recommended) await tx`select pg_notify('queue', ${QUEUE})`
      })
    },
    ...(recommended ? { wake: async () => { await sql`select pg_notify('queue', ${QUEUE})` } } : {}),
    async claim(consumer) {
      const run = async (on: typeof sql): Promise<{ id: string, payload: unknown } | undefined> => {
        const [row] = await on<{ id: string, payload: unknown }[]>`
          update pg_jobs set state = 'claimed', claimed_by = ${consumer}, claimed_at = now(), attempts = attempts + 1
          where id = (select id from pg_jobs where queue = ${QUEUE} and state = 'ready' and run_at <= now() order by run_at, id for update skip locked limit 1)
          returning id, payload`
        return row
      }
      const row = recommended
        ? await sql.begin(async (tx) => {
            await tx`set local synchronous_commit = off`
            return await run(tx as unknown as typeof sql)
          })
        : await run(sql)
      return row ? { id: row.id, payload: row.payload } : null
    },
    async complete(job) {
      if (!recommended) {
        await sql`update pg_jobs set state = 'done', payload = '{}'::jsonb where id = ${job.id}`
        return
      }
      await sql.begin(async (tx) => {
        await tx`set local synchronous_commit = off`
        await tx`update pg_jobs set state = 'done', payload = '{}'::jsonb where id = ${job.id}`
      })
    }
  }
}

/** Valkey's cache port: values as JSON with an expiry. */
export function valkeyCache(ports: RedisPorts): Cache {
  const { cache } = ports.ports
  return { get: key => cache.get(key), set: (key, value, ttlMs) => cache.set(key, value, ttlMs) }
}

/** Postgres: an unlogged table keyed by text, the value `jsonb` or `bytea` (the JSON as text), an expiry column read as a miss when past. */
export function postgresCache(sql: Sql, kind: 'jsonb' | 'bytea'): Cache {
  if (kind === 'jsonb') {
    return {
      async get(key) {
        const [row] = await sql<{ value: unknown }[]>`select value from pg_cache_json where key = ${key} and expires_at > now()`
        return row?.value ?? null
      },
      async set(key, value, ttlMs) {
        await sql`insert into pg_cache_json (key, value, expires_at) values (${key}, ${sql.json(value as never)}, now() + ${ttlMs} * interval '1 millisecond')
          on conflict (key) do update set value = excluded.value, expires_at = excluded.expires_at`
      }
    }
  }
  return {
    async get(key) {
      const [row] = await sql<{ value: Buffer }[]>`select value from pg_cache_bytes where key = ${key} and expires_at > now()`
      return row ? JSON.parse(row.value.toString('utf8')) as unknown : null
    },
    async set(key, value, ttlMs) {
      await sql`insert into pg_cache_bytes (key, value, expires_at) values (${key}, ${Buffer.from(JSON.stringify(value ?? null))}, now() + ${ttlMs} * interval '1 millisecond')
        on conflict (key) do update set value = excluded.value, expires_at = excluded.expires_at`
    }
  }
}

/** Valkey's counters port (the `HIT` script: INCR, PEXPIRE on the first hit). */
export function valkeyCounter(ports: RedisPorts): Counter {
  const { counters } = ports.ports
  return { hit: async (key, window) => counters.hit(key, window) }
}

/** Postgres: one upsert that counts, or starts again once the window has passed. One statement, so one row lock decides the order. */
export function postgresCounter(sql: Sql): Counter {
  return {
    async hit(key, { limit, windowMs }) {
      const [row] = await sql<{ count: number }[]>`
        insert into pg_counters as c (key, count, expires_at) values (${key}, 1, now() + ${windowMs} * interval '1 millisecond')
        on conflict (key) do update set
          count = case when c.expires_at <= now() then 1 else c.count + 1 end,
          expires_at = case when c.expires_at <= now() then now() + ${windowMs} * interval '1 millisecond' else c.expires_at end
        returning count`
      return { count: row!.count, allowed: row!.count <= limit }
    }
  }
}

/** Starts waiting workers when told to (a message arrived), or after `pollMs`. A wake that comes with nobody waiting is kept. */
export class Waker {
  #waiting = new Set<() => void>()
  #pending = false
  fire(): void {
    if (!this.#waiting.size) this.#pending = true
    for (const wake of [...this.#waiting]) wake()
  }

  async wait(pollMs: number): Promise<void> {
    if (this.#pending) {
      this.#pending = false
      return
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.#waiting.delete(done)
        resolve()
      }
      const timer = setTimeout(done, pollMs)
      this.#waiting.add(done)
    })
  }
}
