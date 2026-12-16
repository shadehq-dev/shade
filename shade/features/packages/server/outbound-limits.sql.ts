import { check, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../modules/team/team/server/index.ts'

/**
 * An admin's tighter limit on a module's calls out (decision 0011 point 13): calls a minute to each host, at most the
 * default. No row: the module's own declared limit, or the default.
 */
export const moduleOutboundLimits = pgTable('module_outbound_limits', {
  module: text('module').primaryKey(),
  callsPerMinute: integer('calls_per_minute').notNull(),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
}, t => [
  check('module_outbound_limits_calls_check', sql`${t.callsPerMinute} >= 1 AND ${t.callsPerMinute} <= 120`)
])
