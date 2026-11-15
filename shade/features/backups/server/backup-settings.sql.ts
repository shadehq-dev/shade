import { sql } from 'drizzle-orm'
import { boolean, check, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'

/**
 * When backups run and how many are kept, as an admin saved them (decision 0003 points 9.1 and 9.4): one row, or none
 * while the environment's values hold. Was the `backups` row of `provider_settings` until migration 0063.
 */
export const backupSettings = pgTable('backup_settings', {
  /** Always true: the table holds one row. */
  id: boolean('id').primaryKey().default(true),
  /** A five-field cron expression, in the site's time zone. */
  cron: text('cron').notNull(),
  keepDaily: integer('keep_daily').notNull(),
  keepWeekly: integer('keep_weekly').notNull(),
  keepMonthly: integer('keep_monthly').notNull(),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
}, t => [check('backup_settings_one_row', sql`${t.id}`)])
