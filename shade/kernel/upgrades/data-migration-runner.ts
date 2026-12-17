import { and, asc, eq, gt, gte, inArray, like, lt, or } from 'drizzle-orm'
import { afterCommit, asModule, inTransaction, type ServiceContext } from '../context.ts'
import { kernelData } from '../data/module-data.ts'
import type { DbOrTx } from '../db/index.ts'
import { QueueHandBack } from '../queue/consumer.ts'
import { isInstalledModuleOn } from '../modules/switch.ts'
import { registerModuleOwnedData } from '../modules/owned-data.ts'
import { announceJobs, defineQueue, enqueue } from '../queue/queue.ts'
import { batchVersion, dataMigrationId, type DataMigrationState, registeredDataMigration, registeredDataMigrations, type DataMigrationBatch, type DataMigrationRecord } from './data-migrations.ts'
import { dataMigrationsTable } from './data-migrations.sql.ts'

/*
 * The runner of data migrations (decision 0004 point 6.1; called background data migrations until 15 November 2026): work on
 * stored data that a release or a trusted module needs done once, such as filling a column an expanding migration
 * added, done on the worker a batch at a time so it never needs maintenance mode. Their types, registry and version
 * rule are in `data-migrations.ts` beside it (decision 0002 point 9.2); the runner is on the kernel's queue. The
 * operations module's `features/data-migrations` keeps Settings' list with Pause, Resume and Retry (`manage.ts`), which
 * reads and changes the rows through the functions at the end of this file.
 *
 * - The worker queues each task whose id it has not seen, or whose version is higher than the one stored, when it starts
 *   (after the migrations, `queueDataMigrations`; `queuesAgain`). A higher version starts the task again from the beginning.
 * - Each batch is one job of the queue `data-migrations.run`, and runs in one transaction with the task's row, locked: what
 *   the batch writes and the cursor it reached are kept together or not at all, so a worker that dies mid-batch loses
 *   only that batch, and the job's next try (or the relay's resend) starts it again from the last cursor. The row lock
 *   keeps one batch of a task at a time across containers: a copy of the job that finds it locked tries again later,
 *   and one for a batch already done is skipped (`batches`).
 * - The next batch is queued in the same transaction, `pauseMs` later (1 second by default, then sent at the relay's
 *   next round, within 5 seconds), so a task never takes the worker from real work for long.
 * - A batch cut off by a stop (decision 0004 point 13.3) rolls back and its job goes back to the queue, its try not
 *   counted. A batch that fails is tried again with backoff; past its tries the task is `failed` with its last error,
 *   until an admin retries it (`modules/operations/data-migrations/server/manage.ts`).
 */

/** The wait between batches when a task names none. */
export const DATA_MIGRATION_PAUSE_MS = 1_000
/** The tries of a batch after the first, before the task is `failed`. */
export const DATA_MIGRATION_RETRIES = 4

/** A queued batch: the task, the version it is for and the batches done before it. */
export interface DataMigrationJob {
  id: string
  version: number
  batches: number
}

/** One job per task waiting at a time: a new version's first batch replaces what waits of the old one. */
export const dataMigrationKey = (id: string) => `task:${id}`

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

/** The states in which a task's batches run. */
const RUNNING: readonly DataMigrationState[] = ['pending', 'running']

/** A batch's answer, checked: a task is the module's code, so a wrong answer fails the batch with what is wrong. */
function checkBatch(id: string, batch: unknown): DataMigrationBatch {
  const value = batch as Partial<DataMigrationBatch> | null
  const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
  if (!value || typeof value !== 'object' || typeof value.done !== 'boolean' || !count(value.processed) || (value.total !== undefined && !count(value.total))) {
    throw new Error(`The task ${id} answered a batch without { cursor, done, processed, total? } (whole numbers from 0)`)
  }
  if (!value.done && value.cursor === undefined) throw new Error(`The task ${id} answered a batch that is not done without a cursor`)
  return value as DataMigrationBatch
}

/**
 * How long a batch this container leaves to another waits before it is claimed again: its row is locked (another
 * container runs a batch of it now), or this container's image has an older version of the task (a rolling update).
 * Given back to the queue (`QueueHandBack`), its try not counted, as often as it takes, so a long rolling update never
 * ends with the task failed.
 */
export const DATA_MIGRATION_HAND_BACK_MS = 15_000

const handBack = (message: string) => new QueueHandBack(DATA_MIGRATION_HAND_BACK_MS, message)

/**
 * Runs the batch `job` stands for, as the queue's handler does (try `attempt`). Skipped when the task is gone from
 * this process, is at another version, is not pending or running (paused, failed, done) or already did that batch.
 */
export async function runDataMigrationBatch(ctx: ServiceContext, job: DataMigrationJob, signal: AbortSignal, attempt = 1): Promise<void> {
  const entry = registeredDataMigration(job.id)
  // Gone (its module was uninstalled), or a newer version is registered here, which the next start queues.
  const version = entry ? batchVersion(entry.task.version, job.version) : 'skip'
  if (!entry || version === 'skip') return
  if (version === 'later') throw handBack(`This container has version ${entry.task.version} of the task ${job.id}, not ${job.version}; tried again later`)
  // A module's task waits while the module is off, without using up its tries, and goes on once it is switched on.
  if (entry.module && !isInstalledModuleOn(entry.module)) throw handBack(`The module ${entry.module} is off; its task ${job.id} waits`)
  const runCtx = entry.module ? asModule(ctx, entry.module) : ctx
  try {
    await inTransaction(runCtx, async (tx) => {
      const [row] = await kernelData.db(tx).select().from(dataMigrationsTable).where(eq(dataMigrationsTable.id, job.id)).for('update', { skipLocked: true })
      if (!row) {
        const [locked] = await kernelData.db(tx).select({ id: dataMigrationsTable.id }).from(dataMigrationsTable).where(eq(dataMigrationsTable.id, job.id))
        if (locked) throw handBack(`The task ${job.id} runs a batch elsewhere; tried again later`)
        return
      }
      if (row.version !== job.version || row.batches !== job.batches || !RUNNING.includes(row.state)) return
      const batch = checkBatch(job.id, await entry.task.run(tx, { cursor: row.cursor ?? null, signal }))
      // Stopped meanwhile: rolled back, whatever the batch did, and its job goes back to the queue.
      signal.throwIfAborted()
      const now = new Date()
      await kernelData.db(tx).update(dataMigrationsTable).set({
        state: batch.done ? 'done' : 'running',
        cursor: batch.done ? null : batch.cursor,
        batches: row.batches + 1,
        processed: row.processed + batch.processed,
        total: batch.total ?? row.total,
        attempts: 0,
        lastError: null,
        startedAt: row.startedAt ?? now,
        finishedAt: batch.done ? now : null,
        updatedAt: now
      }).where(eq(dataMigrationsTable.id, job.id))
      if (!batch.done) {
        const runAt = new Date(now.getTime() + (entry.task.pauseMs ?? DATA_MIGRATION_PAUSE_MS))
        await enqueue(tx.db, dataMigrationQueue, { ...job, batches: row.batches + 1 }, { key: dataMigrationKey(job.id), runAt })
        await afterCommit(tx, () => announceJobs(ctx))
      }
    })
  } catch (error) {
    // A stop or the try's time limit is the queue's to count, and a batch left to another container no failure of the task.
    if (!(error instanceof QueueHandBack) && !signal.aborted) {
      await kernelData.db(ctx).update(dataMigrationsTable).set({ attempts: attempt, lastError: errorText(error), updatedAt: new Date() })
        .where(and(eq(dataMigrationsTable.id, job.id), eq(dataMigrationsTable.version, job.version), eq(dataMigrationsTable.batches, job.batches), inArray(dataMigrationsTable.state, RUNNING)))
    }
    throw error
  }
}

/** A batch past its tries: the task is `failed` with the last error, until an admin retries it. */
async function failDataMigration(db: DbOrTx, job: DataMigrationJob, error: unknown): Promise<void> {
  const now = new Date()
  await db.update(dataMigrationsTable).set({ state: 'failed', attempts: DATA_MIGRATION_RETRIES + 1, lastError: errorText(error), finishedAt: now, updatedAt: now })
    .where(and(eq(dataMigrationsTable.id, job.id), eq(dataMigrationsTable.version, job.version), eq(dataMigrationsTable.batches, job.batches), inArray(dataMigrationsTable.state, RUNNING)))
}

/**
 * The batches' queue. One at a time per worker, so tasks share the worker with real work; its jobs count toward the
 * feature's health (decision 0003 point 20.6), so a failed task shows on the Modules page.
 */
export const dataMigrationQueue = defineQueue<DataMigrationJob>({
  name: 'data-migrations.run',
  feature: 'data-migrations',
  concurrency: 1,
  retries: DATA_MIGRATION_RETRIES,
  backoffMs: 30_000,
  timeoutMs: 55_000,
  handle: (ctx, job, { signal, attempt }) => runDataMigrationBatch(ctx, job, signal, attempt),
  giveUp: (ctx, job, error) => failDataMigration(kernelData.db(ctx), job, error)
})

/** Queues a task's batch `batches` in `tx`, under its key. */
export async function queueBatch(tx: DbOrTx, job: DataMigrationJob): Promise<void> {
  tx = kernelData.db({ db: tx })
  await enqueue(tx, dataMigrationQueue, job, { key: dataMigrationKey(job.id) })
}

/**
 * Queues every registered task the database has not seen, or has at a lower version (which starts again from the
 * beginning), as the system, once the migrations are in: the worker at start. Two workers starting at once queue each
 * once (the row's upsert). The ids it queued.
 */
export async function queueDataMigrations(ctx: ServiceContext): Promise<string[]> {
  const queued: string[] = []
  for (const [id, { task }] of registeredDataMigrations()) {
    const now = new Date()
    const started = await inTransaction(ctx, async (tx) => {
      const [row] = await kernelData.db(tx).insert(dataMigrationsTable).values({ id, version: task.version, state: 'pending', updatedAt: now })
        .onConflictDoUpdate({
          target: dataMigrationsTable.id,
          set: { version: task.version, state: 'pending', cursor: null, batches: 0, processed: 0, total: null, attempts: 0, lastError: null, startedAt: null, finishedAt: null, updatedAt: now },
          // The kernel's version rule (`queuesAgain`), in the upsert so two workers starting at once queue it once.
          setWhere: lt(dataMigrationsTable.version, task.version)
        })
        .returning({ id: dataMigrationsTable.id })
      if (row) await queueBatch(tx.db, { id, version: task.version, batches: 0 })
      return !!row
    })
    if (started) queued.push(id)
  }
  if (queued.length) announceJobs(ctx)
  return queued
}

/**
 * Forgets a task's row, so the next `queueDataMigrations` queues it again from the beginning — a rebuild under a new
 * version of the task, or, for the personal-data index (RS5g), under a rotated instance secret whose hashes differ.
 */
export async function forgetDataMigration(tx: DbOrTx, id: string): Promise<void> {
  await kernelData.db({ db: tx }).delete(dataMigrationsTable).where(eq(dataMigrationsTable.id, id))
}

/** A task's row, as `data_migrations` keeps it. */
export type DataMigrationRow = typeof dataMigrationsTable.$inferSelect

/** Every task the instance has run or will run, by id. */
export async function dataMigrationRows(db: DbOrTx): Promise<DataMigrationRow[]> {
  db = kernelData.db({ db })
  return db.select().from(dataMigrationsTable).orderBy(asc(dataMigrationsTable.id))
}

/** A task's row, locked until the transaction `tx` ends (a batch running now ends first); undefined when there is none. */
export async function lockDataMigration(tx: DbOrTx, id: string): Promise<DataMigrationRow | undefined> {
  tx = kernelData.db({ db: tx })
  const [row] = await tx.select().from(dataMigrationsTable).where(eq(dataMigrationsTable.id, id)).for('update')
  return row
}

/** What an admin's Pause, Resume or Retry may change of a task's row: its state, its failed tries, their error and when it finished. */
export type DataMigrationChange = Partial<Pick<DataMigrationRow, 'state' | 'attempts' | 'lastError' | 'finishedAt'>>

/** Changes a task's row (with `updatedAt` now); the row as it is then. */
export async function updateDataMigration(tx: DbOrTx, id: string, change: DataMigrationChange): Promise<DataMigrationRow> {
  tx = kernelData.db({ db: tx })
  const [row] = await tx.update(dataMigrationsTable).set({ ...change, updatedAt: new Date() }).where(eq(dataMigrationsTable.id, id)).returning()
  return row!
}

/**
 * Every task's id, version and state, for the upgrade's checks (a module's `contractAfter` when it is installed or
 * starts; `upgradePlan`): infrastructure, with no actor, permission check or audit entry, like the migrations' own reads.
 */
export async function dataMigrationRecords(db: DbOrTx): Promise<DataMigrationRecord[]> {
  db = kernelData.db({ db })
  return db.select({ id: dataMigrationsTable.id, version: dataMigrationsTable.version, state: dataMigrationsTable.state }).from(dataMigrationsTable).orderBy(asc(dataMigrationsTable.id))
}

/**
 * The ids of a module's data migrations that ran (a batch done, or finished) since `since`: the work a version installed
 * then did on stored data, which an earlier version may not read (switching to a kept version). Infrastructure, as
 * `dataMigrationRecords`.
 */
export async function moduleDataMigrationsRunSince(db: DbOrTx, module: string, since: Date): Promise<string[]> {
  db = kernelData.db({ db })
  const rows = await db.select({ id: dataMigrationsTable.id }).from(dataMigrationsTable)
    .where(and(like(dataMigrationsTable.id, `${module}:%`), gte(dataMigrationsTable.updatedAt, since), or(gt(dataMigrationsTable.batches, 0), inArray(dataMigrationsTable.state, ['done', 'failed']))))
    .orderBy(asc(dataMigrationsTable.id))
  return rows.map(row => row.id)
}

// Uninstalling a module forgets its tasks' rows: installed again, its tasks run again. Its batches still queued are
// skipped, as their tasks are no longer registered.
registerModuleOwnedData({
  key: 'data-migrations',
  forget: kernelData.own(async (tx, module) => ({
    dataMigrations: (await tx.delete(dataMigrationsTable).where(like(dataMigrationsTable.id, `${dataMigrationId(module, '')}%`)).returning({ id: dataMigrationsTable.id })).length
  }))
})
