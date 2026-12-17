import { registerCoreSchedule } from '../../../../kernel/schedules/registry.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { and, desc, eq, isNotNull, lt, max, sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { notFound } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import type { ProcessStatus, ProcessStatusChange } from '../../../../kernel/processes/supervisor.ts'
import { scrub } from '../../../errors/errors/server/index.ts'
import type { ProcessStatusView } from '../shared/processes.ts'
import { moduleProcessStatus } from './process-status.sql.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * Modules' processes as each worker runs them (`module_process_status`, decision 0013 point 12; module platform design
 * §4.4, §5 item 5): written by the worker's supervisor at every change (`onStatus`), listed on the Modules page, and
 * restarted by an admin. A Restart is asked for in Postgres, then announced on the `packages` channel: every worker
 * re-reads the requests at once (or at its next re-read, if the message is lost) and restarts the processes it has.
 */

export type { ProcessStatusView }

/** How long the last error and the note may be, as stored. */
const PROCESS_ERROR_MAX = 500
const PROCESS_NOTE_MAX = 200
/** A worker touches its rows this often while it runs; rows not touched for `PROCESS_SEEN_MS` are of a worker that is gone. */
export const PROCESS_STATUS_TOUCH_MS = 60_000
const PROCESS_SEEN_MS = 3 * 60_000
/** Rows of workers not seen for a day are deleted (`PROCESS_STATUS_PURGE_SCHEDULE`). */
const PROCESS_STATUS_KEEP_MS = 86_400_000

const toIso = (value: Date | null) => value?.toISOString() ?? null
const fromEpoch = (value: number | null) => (value === null ? null : new Date(value))

/**
 * Writes one status change (upsert per module, process and holder), the error scrubbed (no addresses, tokens or keys)
 * and cut to 500 characters. The supervisor's `onStatus`, on the worker, with the system's database.
 */
export async function recordProcessStatus(ctx: DataContext, change: ProcessStatusChange): Promise<void> {
  const values = {
    mode: change.mode,
    status: change.status,
    restarts: change.restarts,
    lastError: change.lastError === null ? null : scrub(change.lastError, PROCESS_ERROR_MAX),
    lastErrorAt: fromEpoch(change.lastErrorAt),
    startedAt: fromEpoch(change.startedAt),
    note: change.note === null ? null : scrub(change.note, PROCESS_NOTE_MAX),
    connections: change.connections.map(connection => ({ ...connection, lastError: connection.lastError === null ? null : scrub(connection.lastError, PROCESS_NOTE_MAX) })),
    updatedAt: new Date(change.at)
  }
  await db(ctx).insert(moduleProcessStatus).values({ module: change.plugin, process: change.process, holder: change.holder, ...values })
    .onConflictDoUpdate({ target: [moduleProcessStatus.module, moduleProcessStatus.process, moduleProcessStatus.holder], set: values })
}

/** Marks this worker's rows as seen (every minute while it runs), so they outlive the purge and show as current. */
export async function touchProcessStatus(ctx: DataContext, holder: string, now = new Date()): Promise<void> {
  await db(ctx).update(moduleProcessStatus).set({ updatedAt: now }).where(eq(moduleProcessStatus.holder, holder))
}

/** Deletes the rows of workers not seen for a day; returns how many. */
export async function purgeProcessStatus(db: DbOrTx, now = new Date()): Promise<number> {
  const deleted = await db.delete(moduleProcessStatus)
    .where(lt(moduleProcessStatus.updatedAt, new Date(now.getTime() - PROCESS_STATUS_KEEP_MS)))
    .returning({ plugin: moduleProcessStatus.module })
  return deleted.length
}

/** The purge of gone workers' rows, every hour on the worker container role, with core's other schedules. */
export const PROCESS_STATUS_PURGE_SCHEDULE = {
  name: 'processes.purge-status',
  intervalMs: 60 * 60 * 1000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await purgeProcessStatus(db(ctx))
  }
}

/**
 * Every module's processes on every worker, or one module's (`packages.read`): by module and process, the current
 * workers first. `seen` is false for the rows of a worker that stopped touching them (stopped or gone).
 */
export async function listProcessStatus(ctx: ServiceContext, plugin?: string, now = new Date()): Promise<ProcessStatusView[]> {
  assertCan(ctx.actor, 'packages.read')
  const rows = await db(ctx).select().from(moduleProcessStatus)
    .where(plugin === undefined ? undefined : eq(moduleProcessStatus.module, plugin))
    .orderBy(moduleProcessStatus.module, moduleProcessStatus.process, desc(moduleProcessStatus.updatedAt), moduleProcessStatus.holder)
  return rows.map(row => ({
    plugin: row.module,
    process: row.process,
    holder: row.holder,
    mode: row.mode as ProcessStatusView['mode'],
    status: row.status as ProcessStatus,
    restarts: row.restarts,
    lastError: row.lastError,
    lastErrorAt: toIso(row.lastErrorAt),
    startedAt: toIso(row.startedAt),
    note: row.note,
    connections: row.connections,
    updatedAt: row.updatedAt.toISOString(),
    seen: now.getTime() - row.updatedAt.getTime() < PROCESS_SEEN_MS
  }))
}

/**
 * An admin's Restart of a process (`packages.manage`), on every worker that has it: a failed one starts again with its
 * restarts at 0, a running one is stopped gracefully and started again. Asked for in Postgres (`restart_requested_at`),
 * audited `packages.process-restart`, then announced on the `packages` channel, which makes every worker re-read the
 * requests. NOT_FOUND when no worker has (or had) the process.
 */
export async function requestProcessRestart(ctx: ServiceContext, plugin: string, process: string): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const asked = await tx.update(moduleProcessStatus).set({ restartRequestedAt: sql`now()` })
      .where(and(eq(moduleProcessStatus.module, plugin), eq(moduleProcessStatus.process, process)))
      .returning({ holder: moduleProcessStatus.holder })
    if (!asked.length) throw notFound({ key: 'packages.errors.processNotFound' }, 'Process not found')
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.process-restart',
      targetType: 'package',
      targetId: plugin,
      summary: `Restarted the ${process} process of the ${plugin} module`,
      meta: { process, workers: asked.length }
    })
  })
  // The workers follow it at once; their 60-second re-read catches a lost message.
  announce(ctx, 'packages', 'process-restart')
}

/**
 * The latest Restart asked for each process (`<module>:<process>` → epoch milliseconds), for the workers: a worker
 * restarts a process it runs when the value grows past what it saw.
 */
export async function processRestartRequests(ctx: DataContext): Promise<Map<string, number>> {
  const rows = await db(ctx).select({ plugin: moduleProcessStatus.module, process: moduleProcessStatus.process, at: max(moduleProcessStatus.restartRequestedAt) })
    .from(moduleProcessStatus)
    .where(isNotNull(moduleProcessStatus.restartRequestedAt))
    .groupBy(moduleProcessStatus.module, moduleProcessStatus.process)
  return new Map(rows.flatMap(row => (row.at ? [[`${row.plugin}:${row.process}`, new Date(row.at).getTime()] as const] : [])))
}

/**
 * A module's processes for its measured health (decision 0013 point 19), from the workers that are current: the hook
 * the health pull request (module platform design §7.1 item 14) builds `ModuleHealth.measured.processes` from. A
 * process counts as unhealthy while it is `failed` or in `backoff` on a current worker.
 */
export async function processHealthOf(db: DbOrTx, plugin: string, now = new Date()): Promise<{ process: string, status: ProcessStatus, restarts: number, healthy: boolean }[]> {
  const rows = await db.select().from(moduleProcessStatus).where(eq(moduleProcessStatus.module, plugin)).orderBy(moduleProcessStatus.process, desc(moduleProcessStatus.updatedAt))
  return rows
    .filter(row => now.getTime() - row.updatedAt.getTime() < PROCESS_SEEN_MS)
    .map(row => ({ process: row.process, status: row.status as ProcessStatus, restarts: row.restarts, healthy: row.status !== 'failed' && row.status !== 'backoff' }))
}

// The worker runs it with core's other schedules (`coreSchedules`).
registerCoreSchedule(PROCESS_STATUS_PURGE_SCHEDULE)
