import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * The queue's outbox (decision 0010 point 19; plugin platform design §4.6): a job written in the transaction of the
 * change that asks for it, so a job exists exactly when its change committed. The worker's relay adds it to the queue
 * (Redis) and marks it sent; the job's row goes once it is done (delivered, or given up). One sent but not done after
 * an hour is added again: Redis lost it. The queue's jobs in flight are in Redis, never only here.
 */
export const queueOutbox = pgTable('queue_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  queue: text('queue').notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** When the relay last added it to the queue; null until it did. */
  sentAt: timestamp('sent_at', { withTimezone: true })
}, t => [
  index('queue_outbox_sent_at_idx').on(t.sentAt)
])
