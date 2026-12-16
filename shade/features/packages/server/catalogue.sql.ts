import { sql } from 'drizzle-orm'
import { check, pgTable, smallint, timestamp, uuid } from 'drizzle-orm/pg-core'
import { teamMembers } from '../../../modules/team/team/server/index.ts'

/**
 * The first-run module step, once an admin went through it or skipped it (decision 0011 point 10): one row, and the
 * step doesn't ask again. No row: it asks while the catalogue has packages and no module is installed.
 */
export const moduleSetup = pgTable('module_setup', {
  id: smallint('id').primaryKey().default(1),
  finishedBy: uuid('finished_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  finishedAt: timestamp('finished_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  check('module_setup_singleton', sql`${t.id} = 1`)
])
