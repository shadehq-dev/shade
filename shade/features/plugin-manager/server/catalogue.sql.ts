import { sql } from 'drizzle-orm'
import { check, pgTable, smallint, timestamp, uuid } from 'drizzle-orm/pg-core'
import { teamMembers } from '../../team/server/index.ts'

/**
 * The first-run plugin step, once an admin went through it or skipped it (decision 0007 point 10): one row, and the
 * step doesn't ask again. No row: it asks while the catalogue has packages and no plugin is installed.
 */
export const pluginSetup = pgTable('plugin_setup', {
  id: smallint('id').primaryKey().default(1),
  finishedBy: uuid('finished_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  finishedAt: timestamp('finished_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  check('plugin_setup_singleton', sql`${t.id} = 1`)
])
