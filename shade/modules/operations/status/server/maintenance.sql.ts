import { sql } from 'drizzle-orm'
import { boolean, check, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../../kernel/db/columns.ts'
import { teamMembers } from '../../../team/team/server/index.ts'

/**
 * Maintenance mode (decision 0004 point 14): one row (id = 1). A missing row means off. Every container follows it on the
 * `maintenance` channel and re-reads it every 5 seconds.
 */
export const maintenance = pgTable('maintenance', {
  id: integer('id').primaryKey().default(1),
  on: boolean('on').notNull().default(false),
  /** The admin's message: plain text, at most 200 characters. */
  message: text('message'),
  /** When it was switched on; null while it is off. */
  since: timestamp('since', { withTimezone: true }),
  /** Who switched it on, by name as the audit log names them (`system: restore` for the console); null while it is off. */
  byName: text('by_name'),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
}, t => [
  check('maintenance_singleton', sql`${t.id} = 1`),
  check('maintenance_message_length', sql`char_length(${t.message}) <= 200`)
])
