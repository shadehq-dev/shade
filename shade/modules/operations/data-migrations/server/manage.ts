import { inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { conflict, notFound } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { toIsoOrNull } from '../../../../kernel/service-helpers.ts'
import { announceJobs, cancelJob, markJobsRetried } from '../../../../kernel/queue/queue.ts'
import type { DataMigrationState, DataMigrationView } from '../shared/index.ts'
import { dataMigrationKey, dataMigrationQueue, dataMigrationRows, lockDataMigration, queueBatch, updateDataMigration, type DataMigrationChange, type DataMigrationRow } from '../../../../kernel/upgrades/data-migration-runner.ts'
import { db } from './data.ts'

/*
 * The background data migrations on Settings (decision 0004 point 6.1): each task's state, how far it got and its last error,
 * with Pause, Resume and Retry. Admins only (`modules.manage`, as the features' switches beside it): a task's error may
 * name the data it was working on. Each change is audited.
 */

type Row = DataMigrationRow

const viewOf = (row: Row): DataMigrationView => ({
  id: row.id,
  version: row.version,
  state: row.state,
  processed: row.processed,
  total: row.total,
  attempts: row.attempts,
  lastError: row.lastError,
  startedAt: toIsoOrNull(row.startedAt),
  finishedAt: toIsoOrNull(row.finishedAt)
})

/** Every task the instance has run or will run, by id. */
export async function listDataMigrations(ctx: ServiceContext): Promise<DataMigrationView[]> {
  assertCan(ctx.actor, 'modules.manage')
  return (await dataMigrationRows(db(ctx))).map(viewOf)
}

/**
 * Changes a task in `from` to what `change` gives, in a transaction with its row locked (a batch running now ends first),
 * audited as `data-migrations.<verb>`; refused (CONFLICT) in any other state.
 */
async function changeTask(ctx: ServiceContext, id: string, verb: 'pause' | 'resume' | 'retry', from: readonly DataMigrationState[], change: (row: Row) => DataMigrationChange, after: (tx: ServiceContext, row: Row) => Promise<void>): Promise<DataMigrationView> {
  assertCan(ctx.actor, 'modules.manage')
  const view = await inTransaction(ctx, async (tx) => {
    const row = await lockDataMigration(db(tx), id)
    if (!row) throw notFound({ key: 'dataMigrations.errors.notFound' }, `There is no background task "${id}"`)
    if (!from.includes(row.state)) throw conflict({ key: `dataMigrations.errors.${verb}` }, `The task can't be ${verb === 'pause' ? 'paused' : verb === 'resume' ? 'resumed' : 'retried'} while it is ${row.state}`)
    const changed = await updateDataMigration(db(tx), id, change(row))
    await after(tx, changed)
    await recordAudit(tx, ctx, { action: `data-migrations.${verb}`, targetType: 'data-migration', targetId: id, summary: `${verb === 'pause' ? 'Paused' : verb === 'resume' ? 'Resumed' : 'Retried'} the background task ${id}`, meta: { version: row.version, batches: row.batches } })
    return viewOf(changed)
  })
  if (verb !== 'pause') announceJobs(ctx)
  return view
}

/** Where a task goes on: `pending` before its first batch, `running` after. */
const goingOn = (row: Row): DataMigrationState => (row.batches ? 'running' : 'pending')

/** Pauses a pending or running task: its waiting batch is taken back, and a batch running now ends first. */
export function pauseDataMigration(ctx: ServiceContext, id: string): Promise<DataMigrationView> {
  return changeTask(ctx, id, 'pause', ['pending', 'running'], () => ({ state: 'paused' }), async (tx, row) => {
    await cancelJob(db(tx), dataMigrationQueue, dataMigrationKey(row.id))
  })
}

/** Resumes a paused task from where it stopped. */
export function resumeDataMigration(ctx: ServiceContext, id: string): Promise<DataMigrationView> {
  return changeTask(ctx, id, 'resume', ['paused'], row => ({ state: goingOn(row) }), async (tx, row) => {
    await queueBatch(db(tx), { id: row.id, version: row.version, batches: row.batches })
  })
}

/** Tries a failed task's batch again, from where it stopped, with its tries counted from the start. */
export function retryDataMigration(ctx: ServiceContext, id: string): Promise<DataMigrationView> {
  return changeTask(ctx, id, 'retry', ['failed'], row => ({ state: goingOn(row), attempts: 0, lastError: null, finishedAt: null }), async (tx, row) => {
    // Dealt with: the batch that gave up no longer counts against the feature's health.
    await markJobsRetried(db(tx), dataMigrationQueue, dataMigrationKey(row.id))
    await queueBatch(db(tx), { id: row.id, version: row.version, batches: row.batches })
  })
}
