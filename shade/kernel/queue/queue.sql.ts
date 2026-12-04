import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

/**
 * The queue's jobs (decision 0013 point 15, decision 0007 point 8; module platform design §4.6): a job written in the
 * transaction of the change that asks for it, so a job exists exactly when its change committed. It waits here until
 * its `run_at`; then the worker's relay adds it to the queue (Redis) and marks it sent. One sent but not done after an
 * hour is added again: Redis lost it. The queue's jobs in flight are in Redis, never only here. A job done (or given
 * up) is kept, without its data, for its retention period (7 days by default), then purged.
 */
export const queueOutbox = pgTable('queue_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  queue: text('queue').notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** Not before then (decision 0007 point 8): it waits here until then, Redis holds only what is due. */
  runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
  /** The id of the request that asked for it (decision 0018 point 11.1): the job runs, logs and fails under it. Null when none did. */
  causedBy: text('caused_by'),
  /** The `traceparent` of the span that asked for it (decision 0018 point 11.3): the job's span links to it. Null when no exporter was set. */
  traceParent: text('trace_parent'),
  /** One waiting job per key in its queue (decision 0007 point 8): the same key again replaces it (a moved reminder). */
  key: text('key'),
  /** When the relay last added it to the queue; null until it did. */
  sentAt: timestamp('sent_at', { withTimezone: true }),
  /** When it was done or given up; null while it waits or runs. */
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /** How it ended: `done`, `gave-up`, `replaced`, `retried` (gave up, then an admin tried its work again), or `cancelled` (taken back by an operator, `cancelQueuedJob`). */
  outcome: text('outcome'),
  /** The tries it took, and the last error of one that gave up. */
  attempts: integer('attempts'),
  error: text('error'),
  /**
   * The event this job delivers to one subscriber (decision 0014 point 4): the job is that subscriber's delivery record,
   * kept after it finished (its data is cleared), so an event's deliveries can be listed and one resent. Null for any
   * other job.
   */
  eventId: uuid('event_id')
}, t => [
  index('queue_outbox_due_idx').on(t.runAt).where(sql`${t.finishedAt} is null`),
  uniqueIndex('queue_outbox_queue_key_idx').on(t.queue, t.key).where(sql`${t.finishedAt} is null and ${t.key} is not null`),
  index('queue_outbox_finished_at_idx').on(t.finishedAt),
  index('queue_outbox_event_id_idx').on(t.eventId).where(sql`${t.eventId} is not null`),
  // A finished job says how it ended (`done`, `gave-up` or `replaced`): state machines audit, S2.
  check('queue_outbox_finished_outcome_check', sql`${t.finishedAt} is null or ${t.outcome} is not null`)
])
