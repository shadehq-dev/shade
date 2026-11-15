import { sql } from 'drizzle-orm'
import { boolean, check, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'

/**
 * The alert rules an admin switched (decision 0019 point 7): one row per rule ever switched; a rule without one is on.
 * Was the `alerts` row of `provider_settings` until migration 0063.
 */
export const securityAlertRules = pgTable('security_alert_rules', {
  rule: text('rule').primaryKey(),
  enabled: boolean('enabled').notNull(),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})

/**
 * When the alerts job last looked, so every event is seen once (one row, or none before the first check), and the
 * rules that failed, each with where it must look again from (review F3). Was the `alerts-checked` row of
 * `provider_settings` until migration 0063.
 */
export const securityAlertChecks = pgTable('security_alert_checks', {
  /** Always true: the table holds one row. */
  id: boolean('id').primaryKey().default(true),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  /** Rule → an ISO time to look again from. */
  behind: jsonb('behind').$type<Record<string, string>>().notNull().default({})
}, t => [check('security_alert_checks_one_row', sql`${t.id}`)])
