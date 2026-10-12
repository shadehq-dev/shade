import { index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import type { EmailMessage } from '../shared/email'
import { createdAt, id } from '../../../platform/db/columns'

/** Every email sent or attempted (decision 0012), without its body: who, what, by whom, and whether it went out. */
export const emailLog = pgTable('email_log', {
  id: id(),
  to: jsonb('to').$type<string[]>().notNull(),
  subject: text('subject').notNull(),
  /** What sent it: `contact-form`, `test`. */
  source: text('source').notNull(),
  /** `sent`, `failed` (given up), or `retrying` (known issue 3.8). */
  status: text('status').notNull(),
  error: text('error'),
  /** The message while it waits for another attempt; cleared once it is sent or given up (it holds personal data). */
  message: jsonb('message').$type<EmailMessage>(),
  attempts: integer('attempts').notNull().default(1),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
  createdAt: createdAt()
}, t => [
  index('email_log_created_at_idx').on(t.createdAt),
  index('email_log_retry_idx').on(t.status, t.nextAttemptAt)
])
