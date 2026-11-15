import { asc, eq } from 'drizzle-orm'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { DataMigrationRecord } from '../../../kernel/upgrades/data-migrations.ts'
import { conflict, notFound } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { announceJobs, cancelJob, markJobsRetried } from '../../queue/server/index.ts'
import type { DataTaskState, DataTaskView } from '../shared/index.ts'
import { dataTasks } from './data-tasks.sql.ts'
import { dataTaskKey, dataTaskQueue, queueBatch } from './tasks.ts'

/*
 * The background data tasks on Settings (decision 0002 point 6.1): each task's state, how far it got and its last error,
 * with Pause, Resume and Retry. Admins only (`features.manage`, as the features' switches beside it): a task's error may
 * name the data it was working on. Each change is audited.
 */

type Row = typeof dataTasks.$inferSelect

const viewOf = (row: Row): DataTaskView => ({
  id: row.id,
  version: row.version,
  state: row.state as DataTaskState,
  processed: row.processed,
  total: row.total,
  attempts: row.attempts,
  lastError: row.lastError,
  startedAt: toIsoOrNull(row.startedAt),
  finishedAt: toIsoOrNull(row.finishedAt)
})

/** Every task the instance has run or will run, by id. */
export async function listDataTasks(ctx: ServiceContext): Promise<DataTaskView[]> {
  assertCan(ctx.actor, 'features.manage')
  return (await ctx.db.select().from(dataTasks).orderBy(asc(dataTasks.id))).map(viewOf)
}

/**
 * Every task's id, version and state, for the upgrade's checks (a plugin's `contractAfter` when it is installed or
 * starts; `upgradePlan`): infrastructure, with no actor, permission check or audit entry, like the migrations' own reads.
 */
export async function dataTaskRecords(db: DbOrTx): Promise<DataMigrationRecord[]> {
  return db.select({ id: dataTasks.id, version: dataTasks.version, state: dataTasks.state }).from(dataTasks).orderBy(asc(dataTasks.id))
}

/**
 * Changes a task in `from` to what `change` gives, in a transaction with its row locked (a batch running now ends first),
 * audited as `data-tasks.<verb>`; refused (CONFLICT) in any other state.
 */
async function changeTask(ctx: ServiceContext, id: string, verb: 'pause' | 'resume' | 'retry', from: readonly DataTaskState[], change: (row: Row) => Partial<Row>, after: (tx: ServiceContext, row: Row) => Promise<void>): Promise<DataTaskView> {
  assertCan(ctx.actor, 'features.manage')
  const view = await inTransaction(ctx, async (tx) => {
    const [row] = await tx.db.select().from(dataTasks).where(eq(dataTasks.id, id)).for('update')
    if (!row) throw notFound({ key: 'dataTasks.errors.notFound' }, `There is no background task "${id}"`)
    if (!from.includes(row.state as DataTaskState)) throw conflict({ key: `dataTasks.errors.${verb}` }, `The task can't be ${verb === 'pause' ? 'paused' : verb === 'resume' ? 'resumed' : 'retried'} while it is ${row.state}`)
    const [changed] = await tx.db.update(dataTasks).set({ ...change(row), updatedAt: new Date() }).where(eq(dataTasks.id, id)).returning()
    await after(tx, changed!)
    await recordAudit(tx.db, ctx, { action: `data-tasks.${verb}`, targetType: 'data-task', targetId: id, summary: `${verb === 'pause' ? 'Paused' : verb === 'resume' ? 'Resumed' : 'Retried'} the background task ${id}`, meta: { version: row.version, batches: row.batches } })
    return viewOf(changed!)
  })
  if (verb !== 'pause') announceJobs(ctx)
  return view
}

/** Where a task goes on: `pending` before its first batch, `running` after. */
const goingOn = (row: Row): DataTaskState => (row.batches ? 'running' : 'pending')

/** Pauses a pending or running task: its waiting batch is taken back, and a batch running now ends first. */
export function pauseDataTask(ctx: ServiceContext, id: string): Promise<DataTaskView> {
  return changeTask(ctx, id, 'pause', ['pending', 'running'], () => ({ state: 'paused' }), async (tx, row) => {
    await cancelJob(tx.db, dataTaskQueue, dataTaskKey(row.id))
  })
}

/** Resumes a paused task from where it stopped. */
export function resumeDataTask(ctx: ServiceContext, id: string): Promise<DataTaskView> {
  return changeTask(ctx, id, 'resume', ['paused'], row => ({ state: goingOn(row) }), async (tx, row) => {
    await queueBatch(tx.db, { id: row.id, version: row.version, batches: row.batches })
  })
}

/** Tries a failed task's batch again, from where it stopped, with its tries counted from the start. */
export function retryDataTask(ctx: ServiceContext, id: string): Promise<DataTaskView> {
  return changeTask(ctx, id, 'retry', ['failed'], row => ({ state: goingOn(row), attempts: 0, lastError: null, finishedAt: null }), async (tx, row) => {
    // Dealt with: the batch that gave up no longer counts against the feature's health.
    await markJobsRetried(tx.db, dataTaskQueue, dataTaskKey(row.id))
    await queueBatch(tx.db, { id: row.id, version: row.version, batches: row.batches })
  })
}
