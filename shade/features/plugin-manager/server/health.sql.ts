import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * The last answer of each plugin's own health check (decision 0010 point 23): `ok`, a note, and when it answered. No
 * answer within the time limit is stored as not ok. What SHADE measures itself is not stored here: it is read from
 * where it happens (process status, dead letters, the error log). Scaffold (plugin platform, Phase 3): nothing reads
 * or writes it yet.
 */
export const pluginHealthChecks = pgTable('plugin_health_checks', {
  plugin: text('plugin').primaryKey(),
  ok: boolean('ok').notNull(),
  note: text('note'),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow()
})
