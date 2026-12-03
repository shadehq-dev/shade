import { pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * What the row-security step last wrote (`applyRowSecurity`): one row, a hash of the statements it generated and of the
 * policies and narrow views they left. A start whose step would write the same skips it, and takes no table's lock.
 */
export const rowSecurityApplied = pgTable('row_security_applied', {
  /** Always `policies`: the one row. */
  id: text('id').primaryKey(),
  hash: text('hash').notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow()
})
