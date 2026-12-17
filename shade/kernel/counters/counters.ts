import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '../context.ts'
import type { DbOrTx } from '../db/index.ts'
import { kernelData, type DataContext } from '../data/module-data.ts'
import { log } from '../log.ts'
import { createRegistry } from '../registry.ts'
import { registerCoreSchedule } from '../schedules/registry.ts'
import { registerDataMigration } from '../upgrades/data-migrations.ts'
import { counters } from './counters.sql.ts'

/*
 * The counters (RS5h, amending decision 0004 point 15.6), in the kernel: one row of the `counters` table per owner and
 * kind — entries per collection, a module's private files' bytes, a module's kv keys, the Usage limits (`usage` as the
 * owner) — kept in the write's own transaction with one upsert, never a `count(*)` on the counted table. The writes
 * that change a count bump it (`bumpCounter`); the checks read it (`readCounter`, `sumOfKind`). A limit whose counter
 * cannot be read fails closed.
 *
 * The parts that own a kind register how to recount it (`registerCounterKind`), as the parts that own a usage count
 * register theirs with the limits part. The daily `counters.reconcile` schedule recounts every registered kind,
 * repairs a drift and reports it; the `core:counters` data migration fills the table once from the same recounts.
 */

/** The owner of a Usage limit's counter. */
export const USAGE_OWNER = 'usage'

/** What one recount of a kind answers: every owner of the kind and its true value now. */
export type CounterRecount = (db: DbOrTx, now: Date) => Promise<{ owner: string, value: number }[]>

const kinds = createRegistry<CounterRecount>('counter kind', 'refuse')

/** Registers a counter kind and how to recount it (the part that owns what is counted, at import). */
export function registerCounterKind(kind: string, recount: CounterRecount): void {
  kinds.register(kind, recount)
}

/** The names of the registered counter kinds. */
export function counterKindNames(): string[] {
  return kinds.names()
}

/** The handle the statements run on, as the kernel, on the caller's database or transaction. */
const asKernel = (tx: DbOrTx): DbOrTx => kernelData.db({ db: tx })

/**
 * Adds `delta` to the counter of `owner` and `kind`, in the caller's transaction, with one upsert; the write that
 * changes the count calls this in its own transaction, so a rolled-back write rolls its counter back too. `delta` 0
 * writes nothing.
 */
export async function bumpCounter(tx: DbOrTx, owner: string, kind: string, delta: number): Promise<void> {
  if (!delta) return
  await asKernel(tx).insert(counters).values({ owner, kind, value: delta })
    .onConflictDoUpdate({ target: [counters.owner, counters.kind], set: { value: sql`${counters.value} + ${delta}` } })
}

/** The counter of `owner` and `kind` now: a point read, 0 for a counter no write has made yet. */
export async function readCounter(tx: DbOrTx, owner: string, kind: string): Promise<number> {
  const [row] = await asKernel(tx).select({ value: counters.value }).from(counters).where(and(eq(counters.owner, owner), eq(counters.kind, kind)))
  return row?.value ?? 0
}

/** Every counter of `kind` added up (the entries limit, over every collection's counter). */
export async function sumOfKind(tx: DbOrTx, kind: string): Promise<number> {
  const [row] = await asKernel(tx).select({ total: sql<string>`coalesce(sum(${counters.value}), 0)::bigint` }).from(counters).where(eq(counters.kind, kind))
  return Number(row?.total ?? 0)
}

/** A drift the reconcile found and repaired: the counter's value was `was` (null: the row was missing), now `now`. */
export interface CounterDrift {
  kind: string
  owner: string
  was: number | null
  now: number
}

/**
 * Recounts every registered kind and repairs the counters that drifted, in `ctx`'s database; a drift is reported in the
 * log and returned. One row per owner: a counter whose owner is gone (an uninstalled plugin, a removed collection)
 * is deleted; a missing or wrong one is set to the recounted value.
 */
export async function reconcileCounters(ctx: DataContext, now = new Date()): Promise<CounterDrift[]> {
  const db = asKernel(ctx.db)
  const drifts: CounterDrift[] = []
  for (const [kind, recount] of kinds.entries()) {
    const expected = new Map((await recount(ctx.db, now)).map(row => [row.owner, row.value]))
    const stored = await db.select().from(counters).where(eq(counters.kind, kind))
    const storedByOwner = new Map(stored.map(row => [row.owner, row.value]))
    for (const row of stored) {
      if (expected.has(row.owner)) continue
      await db.delete(counters).where(and(eq(counters.kind, kind), eq(counters.owner, row.owner)))
      drifts.push({ kind, owner: row.owner, was: row.value, now: 0 })
    }
    for (const [owner, value] of expected) {
      const was = storedByOwner.get(owner)
      if (was !== undefined && was === value) continue
      await db.insert(counters).values({ owner, kind, value })
        .onConflictDoUpdate({ target: [counters.owner, counters.kind], set: { value } })
      drifts.push({ kind, owner, was: was ?? null, now: value })
    }
  }
  for (const drift of drifts) {
    log.warn('a counter had drifted from its count and was repaired', { kind: drift.kind, owner: drift.owner, was: drift.was, now: drift.now })
  }
  return drifts
}

// ─── filled once, and reconciled daily ───────────────────────────────────────────────────────────────────

/** Fills the counters once (RS5h): every registered kind, recounted and written in one batch. */
registerDataMigration('counters', {
  version: 1,
  run: async (ctx) => {
    const drifts = await reconcileCounters(ctx)
    return { cursor: null, done: true, processed: drifts.length }
  }
})

/** Reconciles the counters with a count once a day, on the worker, with core's other schedules. */
export const COUNTERS_RECONCILE_SCHEDULE = {
  name: 'counters.reconcile',
  intervalMs: 24 * 60 * 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await reconcileCounters(ctx)
  }
}

registerCoreSchedule(COUNTERS_RECONCILE_SCHEDULE)
