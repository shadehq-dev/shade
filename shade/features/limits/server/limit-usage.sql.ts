import { bigint, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * What the worker counted (decision 0004 point 15.6): one row per limit counted from a snapshot (`period` empty), and one
 * per hour of API requests (`period` the hour, `2026-11-11T14`), added up per month. `alerted` keeps the levels
 * alerts were raised for on the last day of alerts, so a level alerts once a day (point 7).
 */
export const limitUsage = pgTable('limit_usage', {
  limit: text('limit').notNull(),
  period: text('period').notNull().default(''),
  used: bigint('used', { mode: 'number' }).notNull(),
  takenAt: timestamp('taken_at', { withTimezone: true }).notNull().defaultNow(),
  /** `<day>:<levels>`: the levels alerted for this limit on its last day of alerts (`2026-11-11:80,100`). */
  alerted: text('alerted')
}, t => [
  primaryKey({ columns: [t.limit, t.period] })
])
