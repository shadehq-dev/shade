import type { ServiceContext } from '../../../../kernel/context.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { readBackupStatus, readKeptSecretsCopy, savedBackupStaleAfterMs } from '../../../backups/backups/server/index.ts'
import { emailsToday } from '../../../email/email/server/index.ts'
import { lastWorkerHeartbeat, WORKER_MISSING_AFTER_MS } from '../../../errors/errors/server/index.ts'
import { usageForMetrics } from '../../limits/server/index.ts'
import { failedJobsByQueue, queueBacklog, queueNames } from '../../../../kernel/queue/queue.ts'
import type { QueueStatus, SystemStatus } from '../shared/status.ts'
import { db } from './data.ts'

/*
 * The System status page's collector (decision 0018 point 11.8): one read of how the instance is doing, from the parts
 * that own each number. It writes nothing. The fleet view's status endpoint is to read the same collector.
 */

/** The window the failed jobs are counted in: the queue's default retention. */
const FAILED_WINDOW_MS = 7 * 86_400_000

export interface SystemStatusOptions {
  /** True on the `all` container role, which runs background work in this process. */
  here: boolean
  /** Whether the instance has a backup target (`SHADE_BACKUP_URL`). */
  backups: boolean
  /**
   * The secrets the owner keeps a copy of (decision 0004 point 17): which of APP_SECRET and SHADE_BACKUP_KEY SHADE
   * generated on the first start, and the hash of both that a confirmation is tied to (null: unknown in this container).
   */
  keptSecrets?: { generated: readonly string[], fingerprint: string | null }
}

/** How the instance is doing now. Permission: `errors.read` (admins), as the worker's details and the backups' status. */
export async function getSystemStatus(ctx: ServiceContext, options: SystemStatusOptions, now = new Date()): Promise<SystemStatus> {
  assertCan(ctx.actor, 'errors.read')
  if (!ctx.cache) throw new Error('getSystemStatus needs the cache port on the context')
  const failedSince = new Date(now.getTime() - FAILED_WINDOW_MS)
  const [heartbeat, backlog, failed, usage, backups, staleAfterMs, emails, copy] = await Promise.all([
    lastWorkerHeartbeat(ctx.cache),
    queueBacklog(db(ctx), now),
    failedJobsByQueue(db(ctx), failedSince),
    usageForMetrics(ctx, now),
    readBackupStatus(ctx, options.backups),
    savedBackupStaleAfterMs(ctx, now),
    emailsToday(ctx, now),
    readKeptSecretsCopy(ctx, options.keptSecrets?.fingerprint ?? null)
  ])

  const queues = new Map<string, QueueStatus>()
  const queue = (name: string) => queues.get(name) ?? queues.set(name, { queue: name, waiting: 0, oldestDueAt: null, failed: 0 }).get(name)!
  for (const name of queueNames()) queue(name)
  for (const row of backlog) Object.assign(queue(row.queue), { waiting: row.waiting, oldestDueAt: row.oldestDueAt.toISOString() })
  for (const row of failed) queue(row.queue).failed = row.failed

  const limit = (name: 'database' | 'storage') => {
    const found = usage.find(item => item.limit === name)
    return { bytes: found?.used ?? 0, maxBytes: found?.max ?? null }
  }
  const lastGood = backups.lastGoodBackupAt ? new Date(backups.lastGoodBackupAt).getTime() : null
  return {
    at: now.toISOString(),
    worker: {
      running: options.here || (heartbeat !== null && now.getTime() - heartbeat.at < WORKER_MISSING_AFTER_MS),
      lastSeenAt: heartbeat ? new Date(heartbeat.at).toISOString() : null,
      worker: heartbeat?.worker ?? null
    },
    failedSince: failedSince.toISOString(),
    queues: [...queues.values()].sort((a, b) => a.queue.localeCompare(b.queue)),
    database: limit('database'),
    storage: limit('storage'),
    backups: {
      enabled: backups.enabled,
      keptCopy: { generated: [...options.keptSecrets?.generated ?? []], ...copy },
      last: backups.lastBackup,
      lastGoodAt: backups.lastGoodBackupAt,
      stale: backups.enabled && (lastGood === null || now.getTime() - lastGood > staleAfterMs)
    },
    emails: { since: emails.since.toISOString(), sent: emails.sent, bounced: emails.bounced }
  }
}
