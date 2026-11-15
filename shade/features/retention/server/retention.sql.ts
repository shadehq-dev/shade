import { sql } from 'drizzle-orm'
import { check, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'

/**
 * The periods admins set under Retention (decision 0018), in whole days by kind; a kind without a row uses its default.
 * Was the `retention` row of `provider_settings` until migration 0063.
 */
export const retentionPeriods = pgTable('retention_periods', {
  kind: text('kind').primaryKey(),
  days: integer('days').notNull(),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
}, t => [check('retention_periods_days_positive', sql`${t.days} >= 1`)])
