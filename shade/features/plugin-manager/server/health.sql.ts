import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * The last answer of each plugin's own health check (decision 0013 point 19): `ok`, how it ended, a note, and when.
 * Written by the worker's round of checks every 5 minutes. What SHADE measures itself is not stored here: it is read
 * from where it happens (process status, the schedules' last runs, the error log).
 */
export const pluginHealthChecks = pgTable('plugin_health_checks', {
  plugin: text('plugin').primaryKey(),
  ok: boolean('ok').notNull(),
  /** `answered`, `timeout` (no answer within 10 seconds) or `failed` (the check threw, or answered something else). */
  outcome: text('outcome').notNull().default('answered'),
  /** The plugin's own note when it answered; the error, scrubbed, when it failed. */
  note: text('note'),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow()
})
