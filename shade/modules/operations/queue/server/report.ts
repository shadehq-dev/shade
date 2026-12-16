import type { ServiceContext } from '../../../../kernel/context.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { readOutbox } from '../../../../kernel/queue/outbox.ts'
import { db } from './data.ts'

/** One queue's jobs: those not finished, and those that finished since the report's start. */
export interface QueueCounts {
  queue: string
  /** Not sent to the queue yet: not due, or due and waiting for the relay. */
  waiting: number
  /** Sent to the queue and not finished: running, or waiting for a worker. */
  inFlight: number
  /** Gave up since the start. */
  failed: number
  /** Done since the start. */
  finished: number
  /** Taken back since the start (`cancelQueuedJob`). */
  cancelled: number
}

/**
 * A job not finished, never its data: waiting (`sentAt` null; until `runAt`, or due and waiting for the relay) or in
 * flight since `sentAt`. Its `id` is what `cancelQueuedJob` takes.
 */
export interface PendingJob {
  id: string
  queue: string
  createdAt: string
  runAt: string
  sentAt: string | null
}

/**
 * A job that gave up, as the outbox keeps it: never its data (cleared when it finished, as it may hold a person's
 * details). `runAgain`: it delivers an event, which can be sent again (`resendFailedEventDelivery`); any other job's
 * work cannot be repeated without its data.
 */
export interface FailedJob {
  id: string
  queue: string
  attempts: number
  error: string | null
  failedAt: string
  runAgain: boolean
}

export interface QueueReport {
  since: string
  queues: QueueCounts[]
  pending: PendingJob[]
  failed: FailedJob[]
}

/**
 * The queue's jobs per queue since `since` (decision 0013 point 15), the newest `limit` not finished and the newest
 * `limit` that gave up, for the console's `queue` command: an admin's, as the System status page's queues are. Bounded
 * by the outbox's retention (7 days by default).
 */
export async function readQueueReport(ctx: ServiceContext, options: { since: Date, limit: number }): Promise<QueueReport> {
  assertCan(ctx.actor, 'errors.read')
  const { counts, pending, failed } = await readOutbox(db(ctx), options)
  return {
    since: options.since.toISOString(),
    queues: counts,
    pending: pending.map(job => ({ id: job.id, queue: job.queue, createdAt: job.createdAt.toISOString(), runAt: job.runAt.toISOString(), sentAt: job.sentAt?.toISOString() ?? null })),
    failed: failed.map(job => ({ id: job.id, queue: job.queue, attempts: job.attempts ?? 0, error: job.error, failedAt: job.finishedAt!.toISOString(), runAgain: job.eventId !== null }))
  }
}
