import { index, jsonb, pgTable, text } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../platform/db/columns'

/** Every email sent or attempted (decision 0012), without its body: who, what, by whom, and whether it went out. */
export const emailLog = pgTable('email_log', {
  id: id(),
  to: jsonb('to').$type<string[]>().notNull(),
  subject: text('subject').notNull(),
  /** What sent it: `contact-form`, `test`. */
  source: text('source').notNull(),
  status: text('status').notNull(),
  error: text('error'),
  createdAt: createdAt()
}, t => [
  index('email_log_created_at_idx').on(t.createdAt)
])
