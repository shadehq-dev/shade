import { index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { createdAt } from '../db/columns'

/**
 * Fixed-window request counters, shared by every API process (the public role may run several). `key` is
 * `<limit name>:<hashed client>`; old windows are deleted as new ones start.
 */
export const rateLimits = pgTable('rate_limits', {
  key: text('key').notNull(),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  count: integer('count').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.key, t.windowStart] }),
  index('rate_limits_window_start_idx').on(t.windowStart)
])

/**
 * Responses of unsafe requests sent with an `Idempotency-Key`, so a retry gets the first answer instead of running
 * twice (checkout, payments). Kept for a day.
 */
export const idempotencyKeys = pgTable('idempotency_keys', {
  key: text('key').notNull(),
  /** `<METHOD> <path>`: the same key may be used on different routes. */
  route: text('route').notNull(),
  /** SHA-256 of the request body, to catch a key reused with a different request. */
  requestHash: text('request_hash').notNull(),
  /** `processing` until the response is stored, then `done`. */
  status: text('status').notNull(),
  responseStatus: integer('response_status'),
  responseBody: text('response_body'),
  createdAt: createdAt()
}, t => [
  primaryKey({ columns: [t.key, t.route] }),
  index('idempotency_keys_created_at_idx').on(t.createdAt)
])
