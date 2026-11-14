import { and, eq, inArray, lt } from 'drizzle-orm'
import { afterCommit, asPlugin, inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { createRegistry } from '../../../kernel/registry.ts'
import { QueueHandBack } from '../../../kernel/queue/consumer.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { announceJobs, defineQueue, enqueue } from '../../queue/server/index.ts'
import type { DataTaskState } from '../shared/index.ts'
import { dataTasks } from './data-tasks.sql.ts'

/*
 * Background data tasks (decision 0002 point 6.1): work on stored data that a release or a trusted plugin needs done
 * once, such as filling a column an expanding migration added, done on the worker a batch at a time so it never needs
 * maintenance mode.
 *
 * - A task is registered in code: core's with `registerDataTask` (id `core:<name>`), a trusted plugin's through its
 *   manifest part `dataTasks` (id `<plugin>:<name>`, `manifest.ts`). Each has a `version` and a `run` that does one batch.
 * - The worker queues each task whose id it has not seen, or whose version is higher than the one stored, when it starts
 *   (after the migrations, `queueDataTasks`). A higher version starts the task again from the beginning.
 * - Each batch is one job of the queue `data-tasks.run`, and runs in one transaction with the task's row, locked: what
 *   the batch writes and the cursor it reached are kept together or not at all, so a worker that dies mid-batch loses
 *   only that batch, and the job's next try (or the relay's resend) starts it again from the last cursor. The row lock
 *   keeps one batch of a task at a time across containers: a copy of the job that finds it locked tries again later,
 *   and one for a batch already done is skipped (`batches`).
 * - The next batch is queued in the same transaction, `pauseMs` later (1 second by default, then sent at the relay's
 *   next round, within 5 seconds), so a task never takes the worker from real work for long.
 * - A batch cut off by a stop (decision 0002 point 15.3) rolls back and its job goes back to the queue, its try not
 *   counted. A batch that fails is tried again with backoff; past its tries the task is `failed` with its last error,
 *   until an admin retries it (`manage.ts`).
 */

/** What one batch did: where it ended, whether the task is done, how many rows it did and, if it knows, how many there are. */
export interface DataTaskBatch {
  /** Where the next batch starts: any JSON value; ignored once `done`. */
  cursor: unknown
  done: boolean
  processed: number
  total?: number
}

/** A batch's input: where the last batch ended (null for the first) and a signal that aborts when the worker stops. */
export interface DataTaskInput {
  cursor: unknown
  signal: AbortSignal
}

/** A background data task: core's (`registerDataTask`) or a trusted plugin's (manifest part `dataTasks`). */
export interface DataTask {
  /** A whole number from 1. A higher one runs the task again from the beginning. */
  version: number
  /** One batch, in a transaction (`ctx.db`) with the task's row; throws to be tried again. */
  run: (ctx: ServiceContext, input: DataTaskInput) => Promise<DataTaskBatch>
  /** The wait before the next batch, 0–60000 ms; 1000 by default. */
  pauseMs?: number
}

/** The wait between batches when a task names none. */
export const DATA_TASK_PAUSE_MS = 1_000
/** The tries of a batch after the first, before the task is `failed`. */
export const DATA_TASK_RETRIES = 4

/** A queued batch: the task, the version it is for and the batches done before it. */
export interface DataTaskJob {
  id: string
  version: number
  batches: number
}

interface Registered {
  plugin: string | null
  task: DataTask
}

const tasks = createRegistry<Registered>('data task', 'refuse')

/** The task's id for core's own (`core:<name>`) or a plugin's (`<plugin>:<name>`). */
export const dataTaskId = (owner: string | null, name: string) => `${owner ?? 'core'}:${name}`

/** Registers one of core's tasks (at import, beside the migration it follows). */
export function registerDataTask(name: string, task: DataTask): void {
  tasks.register(dataTaskId(null, name), { plugin: null, task })
}

/** Registers a plugin's task (`manifest.ts`). */
export function registerPluginDataTask(plugin: string, name: string, task: DataTask): void {
  tasks.register(dataTaskId(plugin, name), { plugin, task })
}

/** Forgets a task: the plugins' when the catalog loads again, a test's own. */
export function unregisterDataTask(id: string): void {
  tasks.unregister(id)
}

/** The ids of the tasks registered in this process. */
export const dataTaskIds = (): string[] => tasks.names()

/** One job per task waiting at a time: a new version's first batch replaces what waits of the old one. */
export const dataTaskKey = (id: string) => `task:${id}`

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

/** The states in which a task's batches run. */
const RUNNING: readonly DataTaskState[] = ['pending', 'running']

/** A batch's answer, checked: a task is the plugin's code, so a wrong answer fails the batch with what is wrong. */
function checkBatch(id: string, batch: unknown): DataTaskBatch {
  const value = batch as Partial<DataTaskBatch> | null
  const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
  if (!value || typeof value !== 'object' || typeof value.done !== 'boolean' || !count(value.processed) || (value.total !== undefined && !count(value.total))) {
    throw new Error(`The task ${id} answered a batch without { cursor, done, processed, total? } (whole numbers from 0)`)
  }
  if (!value.done && value.cursor === undefined) throw new Error(`The task ${id} answered a batch that is not done without a cursor`)
  return value as DataTaskBatch
}

/**
 * How long a batch this container leaves to another waits before it is claimed again: its row is locked (another
 * container runs a batch of it now), or this container's image has an older version of the task (a rolling update).
 * Given back to the queue (`QueueHandBack`), its try not counted, as often as it takes, so a long rolling update never
 * ends with the task failed.
 */
export const DATA_TASK_HAND_BACK_MS = 15_000

const handBack = (message: string) => new QueueHandBack(DATA_TASK_HAND_BACK_MS, message)

/**
 * Runs the batch `job` stands for, as the queue's handler does (try `attempt`). Skipped when the task is gone from
 * this process, is at another version, is not pending or running (paused, failed, done) or already did that batch.
 */
export async function runDataTaskBatch(ctx: ServiceContext, job: DataTaskJob, signal: AbortSignal, attempt = 1): Promise<void> {
  const entry = tasks.get(job.id)
  // Gone (its plugin was uninstalled), or a newer version is registered here, which the next start queues.
  if (!entry || entry.task.version > job.version) return
  if (entry.task.version < job.version) throw handBack(`This container has version ${entry.task.version} of the task ${job.id}, not ${job.version}; tried again later`)
  // A plugin's task waits while the plugin is off, without using up its tries, and goes on once it is switched on.
  if (entry.plugin && !isPluginOn(entry.plugin)) throw handBack(`The plugin ${entry.plugin} is off; its task ${job.id} waits`)
  const runCtx = entry.plugin ? asPlugin(ctx, entry.plugin) : ctx
  try {
    await inTransaction(runCtx, async (tx) => {
      const [row] = await tx.db.select().from(dataTasks).where(eq(dataTasks.id, job.id)).for('update', { skipLocked: true })
      if (!row) {
        const [locked] = await tx.db.select({ id: dataTasks.id }).from(dataTasks).where(eq(dataTasks.id, job.id))
        if (locked) throw handBack(`The task ${job.id} runs a batch elsewhere; tried again later`)
        return
      }
      if (row.version !== job.version || row.batches !== job.batches || !RUNNING.includes(row.state as DataTaskState)) return
      const batch = checkBatch(job.id, await entry.task.run(tx, { cursor: row.cursor ?? null, signal }))
      // Stopped meanwhile: rolled back, whatever the batch did, and its job goes back to the queue.
      signal.throwIfAborted()
      const now = new Date()
      await tx.db.update(dataTasks).set({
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
      }).where(eq(dataTasks.id, job.id))
      if (!batch.done) {
        const runAt = new Date(now.getTime() + (entry.task.pauseMs ?? DATA_TASK_PAUSE_MS))
        await enqueue(tx.db, dataTaskQueue, { ...job, batches: row.batches + 1 }, { key: dataTaskKey(job.id), runAt })
        await afterCommit(tx, () => announceJobs(ctx))
      }
    })
  } catch (error) {
    // A stop or the try's time limit is the queue's to count, and a batch left to another container no failure of the task.
    if (!(error instanceof QueueHandBack) && !signal.aborted) {
      await ctx.db.update(dataTasks).set({ attempts: attempt, lastError: errorText(error), updatedAt: new Date() })
        .where(and(eq(dataTasks.id, job.id), eq(dataTasks.version, job.version), eq(dataTasks.batches, job.batches), inArray(dataTasks.state, RUNNING)))
    }
    throw error
  }
}

/** A batch past its tries: the task is `failed` with the last error, until an admin retries it. */
async function failDataTask(db: DbOrTx, job: DataTaskJob, error: unknown): Promise<void> {
  const now = new Date()
  await db.update(dataTasks).set({ state: 'failed', attempts: DATA_TASK_RETRIES + 1, lastError: errorText(error), finishedAt: now, updatedAt: now })
    .where(and(eq(dataTasks.id, job.id), eq(dataTasks.version, job.version), eq(dataTasks.batches, job.batches), inArray(dataTasks.state, RUNNING)))
}

/**
 * The batches' queue. One at a time per worker, so tasks share the worker with real work; its jobs count toward the
 * feature's health (decision 0004 point 20.6), so a failed task shows on the Plugins page.
 */
export const dataTaskQueue = defineQueue<DataTaskJob>({
  name: 'data-tasks.run',
  feature: 'data-tasks',
  concurrency: 1,
  retries: DATA_TASK_RETRIES,
  backoffMs: 30_000,
  timeoutMs: 55_000,
  handle: (ctx, job, { signal, attempt }) => runDataTaskBatch(ctx, job, signal, attempt),
  giveUp: (ctx, job, error) => failDataTask(ctx.db, job, error)
})

/** Queues a task's batch `batches` in `tx`, under its key. */
export async function queueBatch(tx: DbOrTx, job: DataTaskJob): Promise<void> {
  await enqueue(tx, dataTaskQueue, job, { key: dataTaskKey(job.id) })
}

/**
 * Queues every registered task the database has not seen, or has at a lower version (which starts again from the
 * beginning), as the system, once the migrations are in: the worker at start. Two workers starting at once queue each
 * once (the row's upsert). The ids it queued.
 */
export async function queueDataTasks(ctx: ServiceContext): Promise<string[]> {
  const queued: string[] = []
  for (const [id, { task }] of tasks.entries()) {
    const now = new Date()
    const started = await inTransaction(ctx, async (tx) => {
      const [row] = await tx.db.insert(dataTasks).values({ id, version: task.version, state: 'pending', updatedAt: now })
        .onConflictDoUpdate({
          target: dataTasks.id,
          set: { version: task.version, state: 'pending', cursor: null, batches: 0, processed: 0, total: null, attempts: 0, lastError: null, startedAt: null, finishedAt: null, updatedAt: now },
          setWhere: lt(dataTasks.version, task.version)
        })
        .returning({ id: dataTasks.id })
      if (row) await queueBatch(tx.db, { id, version: task.version, batches: 0 })
      return !!row
    })
    if (started) queued.push(id)
  }
  if (queued.length) announceJobs(ctx)
  return queued
}
