import { and, asc, eq, gt, gte, inArray, like, or } from 'drizzle-orm'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { DataMigrationRecord } from '../../../kernel/upgrades/data-migrations.ts'
import { conflict, notFound } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { announceJobs, cancelJob, markJobsRetried } from '../../queue/server/index.ts'
import type { DataMigrationState, DataMigrationView } from '../shared/index.ts'
import { dataMigrationsTable } from './data-migrations.sql.ts'
import { dataMigrationKey, dataMigrationQueue, queueBatch } from './tasks.ts'

/*
 * The background data migrations on Settings (decision 0004 point 6.1): each task's state, how far it got and its last error,
 * with Pause, Resume and Retry. Admins only (`features.manage`, as the features' switches beside it): a task's error may
 * name the data it was working on. Each change is audited.
 */

type Row = typeof dataMigrationsTable.$inferSelect

const viewOf = (row: Row): DataMigrationView => ({
  id: row.id,
  version: row.version,
  state: row.state as DataMigrationState,
  processed: row.processed,
  total: row.total,
  attempts: row.attempts,
  lastError: row.lastError,
  startedAt: toIsoOrNull(row.startedAt),
  finishedAt: toIsoOrNull(row.finishedAt)
})

/** Every task the instance has run or will run, by id. */
export async function listDataMigrations(ctx: ServiceContext): Promise<DataMigrationView[]> {
  assertCan(ctx.actor, 'features.manage')
  return (await ctx.db.select().from(dataMigrationsTable).orderBy(asc(dataMigrationsTable.id))).map(viewOf)
}

/**
 * Every task's id, version and state, for the upgrade's checks (a plugin's `contractAfter` when it is installed or
 * starts; `upgradePlan`): infrastructure, with no actor, permission check or audit entry, like the migrations' own reads.
 */
export async function dataMigrationRecords(db: DbOrTx): Promise<DataMigrationRecord[]> {
  return db.select({ id: dataMigrationsTable.id, version: dataMigrationsTable.version, state: dataMigrationsTable.state }).from(dataMigrationsTable).orderBy(asc(dataMigrationsTable.id))
}

/**
 * The ids of a plugin's data migrations that ran (a batch done, or finished) since `since`: the work a version installed
 * then did on stored data, which an earlier version may not read (batch UP2, switching to a kept version). Infrastructure,
 * as `dataMigrationRecords`.
 */
export async function pluginDataMigrationsRunSince(db: DbOrTx, plugin: string, since: Date): Promise<string[]> {
  const rows = await db.select({ id: dataMigrationsTable.id }).from(dataMigrationsTable)
    .where(and(like(dataMigrationsTable.id, `${plugin}:%`), gte(dataMigrationsTable.updatedAt, since), or(gt(dataMigrationsTable.batches, 0), inArray(dataMigrationsTable.state, ['done', 'failed']))))
    .orderBy(asc(dataMigrationsTable.id))
  return rows.map(row => row.id)
}

/**
 * Changes a task in `from` to what `change` gives, in a transaction with its row locked (a batch running now ends first),
 * audited as `data-migrations.<verb>`; refused (CONFLICT) in any other state.
 */
async function changeTask(ctx: ServiceContext, id: string, verb: 'pause' | 'resume' | 'retry', from: readonly DataMigrationState[], change: (row: Row) => Partial<Row>, after: (tx: ServiceContext, row: Row) => Promise<void>): Promise<DataMigrationView> {
  assertCan(ctx.actor, 'features.manage')
  const view = await inTransaction(ctx, async (tx) => {
    const [row] = await tx.db.select().from(dataMigrationsTable).where(eq(dataMigrationsTable.id, id)).for('update')
    if (!row) throw notFound({ key: 'dataMigrations.errors.notFound' }, `There is no background task "${id}"`)
    if (!from.includes(row.state as DataMigrationState)) throw conflict({ key: `dataMigrations.errors.${verb}` }, `The task can't be ${verb === 'pause' ? 'paused' : verb === 'resume' ? 'resumed' : 'retried'} while it is ${row.state}`)
    const [changed] = await tx.db.update(dataMigrationsTable).set({ ...change(row), updatedAt: new Date() }).where(eq(dataMigrationsTable.id, id)).returning()
    await after(tx, changed!)
    await recordAudit(tx.db, ctx, { action: `data-migrations.${verb}`, targetType: 'data-migration', targetId: id, summary: `${verb === 'pause' ? 'Paused' : verb === 'resume' ? 'Resumed' : 'Retried'} the background task ${id}`, meta: { version: row.version, batches: row.batches } })
    return viewOf(changed!)
  })
  if (verb !== 'pause') announceJobs(ctx)
  return view
}

/** Where a task goes on: `pending` before its first batch, `running` after. */
const goingOn = (row: Row): DataMigrationState => (row.batches ? 'running' : 'pending')

/** Pauses a pending or running task: its waiting batch is taken back, and a batch running now ends first. */
export function pauseDataMigration(ctx: ServiceContext, id: string): Promise<DataMigrationView> {
  return changeTask(ctx, id, 'pause', ['pending', 'running'], () => ({ state: 'paused' }), async (tx, row) => {
    await cancelJob(tx.db, dataMigrationQueue, dataMigrationKey(row.id))
  })
}

/** Resumes a paused task from where it stopped. */
export function resumeDataMigration(ctx: ServiceContext, id: string): Promise<DataMigrationView> {
  return changeTask(ctx, id, 'resume', ['paused'], row => ({ state: goingOn(row) }), async (tx, row) => {
    await queueBatch(tx.db, { id: row.id, version: row.version, batches: row.batches })
  })
}

/** Tries a failed task's batch again, from where it stopped, with its tries counted from the start. */
export function retryDataMigration(ctx: ServiceContext, id: string): Promise<DataMigrationView> {
  return changeTask(ctx, id, 'retry', ['failed'], row => ({ state: goingOn(row), attempts: 0, lastError: null, finishedAt: null }), async (tx, row) => {
    // Dealt with: the batch that gave up no longer counts against the feature's health.
    await markJobsRetried(tx.db, dataMigrationQueue, dataMigrationKey(row.id))
    await queueBatch(tx.db, { id: row.id, version: row.version, batches: row.batches })
  })
}
