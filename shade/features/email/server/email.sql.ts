import { index, integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'

/**
 * Every email sent or attempted (decision 0010), without its body: who, what, by whom, and whether it went out. An email
 * that waits to be tried again waits on the queue (`email.send`, decision 0026), never here.
 */
export const emailLog = pgTable('email_log', {
  id: id(),
  to: jsonb('to').$type<string[]>().notNull(),
  subject: text('subject').notNull(),
  /** What sent it: `forms`, `test`. */
  source: text('source').notNull(),
  /** `sent`, `failed` (given up), or `retrying` (on the queue, known issue 3.8). */
  status: text('status').notNull(),
  error: text('error'),
  attempts: integer('attempts').notNull().default(1),
  createdAt: createdAt()
}, t => [
  index('email_log_created_at_idx').on(t.createdAt)
])
