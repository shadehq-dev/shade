import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'

/**
 * Every email sent or attempted (decision 0010), without its body: who, what, by whom, and whether it went out. An email
 * that waits to be tried again waits on the queue (`email.send`, decision 0003 point 8), never here.
 */
export const emailLog = pgTable('email_log', {
  id: id(),
  to: jsonb('to').$type<string[]>().notNull(),
  subject: text('subject').notNull(),
  /** What sent it: `forms`, `test`. */
  source: text('source').notNull(),
  /**
   * `sent`, `failed` (given up), `retrying` (on the queue, known issue 3.8), `suppressed` (not sent: every address was
   * blocked; `error` names them), or `bounced` and `complained` (sent, then a confirmed event, decision 0010 point 29).
   */
  status: text('status').notNull(),
  error: text('error'),
  attempts: integer('attempts').notNull().default(1),
  /** The provider's id of the message (Brevo's `messageId`), so a later bounce or complaint finds its entry. */
  providerMessageId: text('provider_message_id'),
  /** `transactional` (part of serving someone) or `bulk` (a list's mail, decision 0010 point 31): bulk never counts toward the day's limit. */
  kind: text('kind').notNull().default('transactional'),
  createdAt: createdAt()
}, t => [
  index('email_log_created_at_idx').on(t.createdAt),
  index('email_log_provider_message_id_idx').on(t.providerMessageId)
])

/**
 * Addresses SHADE does not send to (decision 0010 point 29): a hard bounce, a complaint or an admin's block until an admin lifts
 * it (or, for a bounce, a mail with a link to it is delivered); soft bounces only after three in seven days, for seven
 * days. One row per address, lower case. No message text and no provider diagnostic beyond a short scrubbed code.
 */
export const emailSuppressions = pgTable('email_suppressions', {
  id: id(),
  address: text('address').notNull(),
  /** `hard`, `soft`, `complaint` or `manual`. */
  reason: text('reason').notNull(),
  /** `brevo`, `smtp` or `admin`. */
  source: text('source').notNull(),
  /** A short code (`550`), never the provider's whole answer. */
  code: text('code'),
  /** Soft bounces in the current seven days. */
  softCount: integer('soft_count').notNull().default(0),
  /** Until when a soft bounce suppresses it; null for the other reasons (until lifted). */
  until: timestamp('until', { withTimezone: true }),
  firstAt: timestamp('first_at', { withTimezone: true }).notNull().defaultNow(),
  lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  uniqueIndex('email_suppressions_address_idx').on(t.address),
  index('email_suppressions_last_at_idx').on(t.lastAt)
])

/**
 * The wording of core's emails an admin edited (decision 0010 point 30): one row per email (`template`, an id of
 * `EMAIL_TEMPLATES`) and language, only for the edited ones; without a row the default goes. Plain text.
 */
export const emailTemplates = pgTable('email_templates', {
  template: text('template').notNull(),
  language: text('language').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, t => [primaryKey({ columns: [t.template, t.language] })])

/**
 * An erased person's objection to a plugin's list mail (GDPR Art. 21(3), decision 0010 point 31.6): when someone who
 * had unsubscribed or complained is erased, only a keyed hash of their normalised address stays (HMAC-SHA256, the key
 * sealed in the vault, `objections.ts`), so no list mails them again unless they confirm a new sign-up themselves.
 * No readable address, list or plugin is kept.
 */
export const emailObjections = pgTable('email_objections', {
  addressHash: text('address_hash').primaryKey(),
  since: timestamp('since', { withTimezone: true }).notNull().defaultNow()
})
