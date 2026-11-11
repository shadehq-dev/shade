import { bigint, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * What the worker counted (decision 0045 point 6): one row per limit counted from a snapshot (`period` empty), and one
 * per hour of API requests (`period` the hour, `2026-11-11T14`), added up per month. `alerted` keeps the last level an
 * alert was raised for, with its day, so a level alerts once a day (point 7).
 */
export const limitUsage = pgTable('limit_usage', {
  limit: text('limit').notNull(),
  period: text('period').notNull().default(''),
  used: bigint('used', { mode: 'number' }).notNull(),
  takenAt: timestamp('taken_at', { withTimezone: true }).notNull().defaultNow(),
  /** `<day>:<level>` of the last alert for this limit (`2026-11-11:80`). */
  alerted: text('alerted')
}, t => [
  primaryKey({ columns: [t.limit, t.period] })
])
