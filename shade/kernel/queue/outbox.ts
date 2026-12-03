import { and, count, desc, eq, gte, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/index.ts'
import { queueOutbox } from './queue.sql.ts'
import { kernelData } from '../data/module-data.ts'

/*
 * The outbox's rows as the operations module's queue part reads, takes back and purges them (decision 0019 point 1.3:
 * the kernel keeps the table, the module keeps the permission checks, the audit entries and its registrations): the
 * console's `queue` report and `queue --cancel`, the retention kind `queue-jobs` and the `queued-jobs` count.
 */

/**
 * Marks a job not finished, by its outbox id, as `cancelled`, its data cleared; kept for the outbox's retention as any
 * finished job is. Its queue and whether it was sent, or null when it finished already or there is no such job.
 */
export async function cancelOutboxJob(tx: DbOrTx, id: string): Promise<{ queue: string, sentAt: Date | null } | null> {
  tx = kernelData.db({ db: tx })
  const [job] = await tx.update(queueOutbox).set({ finishedAt: new Date(), outcome: 'cancelled', payload: {} })
    .where(and(eq(queueOutbox.id, id), isNull(queueOutbox.finishedAt)))
    .returning({ queue: queueOutbox.queue, sentAt: queueOutbox.sentAt })
  return job ?? null
}

/** The finished jobs (done or given up) that finished before `before`, purged; how many. */
export async function purgeFinishedJobs(db: DbOrTx, before: Date): Promise<number> {
  db = kernelData.db({ db })
  return (await db.delete(queueOutbox)
    .where(and(isNotNull(queueOutbox.finishedAt), lt(queueOutbox.finishedAt, before)))
    .returning({ id: queueOutbox.id })).length
}

/** The jobs waiting or running, on the outbox's partial index. */
export async function countUnfinishedJobs(db: DbOrTx): Promise<number> {
  db = kernelData.db({ db })
  const [row] = await db.select({ value: count() }).from(queueOutbox).where(isNull(queueOutbox.finishedAt))
  return row?.value ?? 0
}

/**
 * The outbox per queue since `since` (jobs not finished, and those finished since then by outcome), the newest `limit`
 * not finished and the newest `limit` that gave up since then, never their data.
 */
export async function readOutbox(db: DbOrTx, options: { since: Date, limit: number }) {
  db = kernelData.db({ db })
  const { since, limit } = options
  const recent = gte(queueOutbox.finishedAt, since)
  const [counts, pending, failed] = await Promise.all([
    db.select({
      queue: queueOutbox.queue,
      waiting: sql<number>`count(*) filter (where ${queueOutbox.finishedAt} is null and ${queueOutbox.sentAt} is null)::int`,
      inFlight: sql<number>`count(*) filter (where ${queueOutbox.finishedAt} is null and ${queueOutbox.sentAt} is not null)::int`,
      failed: sql<number>`count(*) filter (where ${queueOutbox.outcome} = 'gave-up')::int`,
      finished: sql<number>`count(*) filter (where ${queueOutbox.outcome} = 'done')::int`,
      cancelled: sql<number>`count(*) filter (where ${queueOutbox.outcome} = 'cancelled')::int`
    }).from(queueOutbox)
      .where(or(isNull(queueOutbox.finishedAt), recent))
      .groupBy(queueOutbox.queue)
      .orderBy(queueOutbox.queue),
    db.select({ id: queueOutbox.id, queue: queueOutbox.queue, createdAt: queueOutbox.createdAt, runAt: queueOutbox.runAt, sentAt: queueOutbox.sentAt })
      .from(queueOutbox)
      .where(isNull(queueOutbox.finishedAt))
      .orderBy(desc(queueOutbox.createdAt))
      .limit(limit),
    db.select({ id: queueOutbox.id, queue: queueOutbox.queue, attempts: queueOutbox.attempts, error: queueOutbox.error, finishedAt: queueOutbox.finishedAt, eventId: queueOutbox.eventId })
      .from(queueOutbox)
      .where(and(eq(queueOutbox.outcome, 'gave-up'), recent, isNotNull(queueOutbox.finishedAt)))
      .orderBy(desc(queueOutbox.finishedAt))
      .limit(limit)
  ])
  return { counts, pending, failed }
}
