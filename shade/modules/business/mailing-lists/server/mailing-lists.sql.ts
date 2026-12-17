import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { id, markSecret } from '../../../../kernel/db/columns.ts'
import { contacts } from '../../../../modules/contacts/contacts/server/index.ts'

/**
 * Who agreed to receive a module's list, and the proof (decision 0013 point 24): one row per module, list and contact
 * (decision 0002 point 21.12: the person is a contact, whose address the contacts part keeps). `pending` until the person
 * follows the link in the confirmation mail (double opt-in), then `confirmed`; `unsubscribed` by the person (one click
 * or a link), `bounced` or `complained` when the address was blocked. Only `confirmed` rows get bulk mail. The proof is
 * what the person was shown (`consentText`) and when they asked and confirmed; no IP address and no user agent.
 */
export const mailingListSubscriptions = pgTable('mailing_list_subscriptions', {
  id: id(),
  module: text('module').notNull(),
  list: text('list').notNull(),
  /** The person: their contact stays while a subscription refers to it (erasure removes the subscriptions first). */
  contactId: uuid('contact_id').notNull().references(() => contacts.id, { onDelete: 'restrict' }),
  /** `pending`, `confirmed`, `unsubscribed`, `bounced` or `complained`. */
  status: text('status').notNull(),
  /** The consent text as the person saw it when they signed up. */
  consentText: text('consent_text').notNull(),
  /** Where they signed up (a form's path), as the module names it. */
  source: text('source'),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  /** SHA-256 of the confirmation token; the token itself lives only in the mail. Cleared once used. */
  confirmTokenHash: text('confirm_token_hash'),
  confirmExpiresAt: timestamp('confirm_expires_at', { withTimezone: true }),
  /** When the last confirmation mail went out: one an hour at most per row. */
  confirmSentAt: timestamp('confirm_sent_at', { withTimezone: true }),
  /** Random, unguessable, in every mail's unsubscribe link; opens exactly this row. */
  unsubscribeToken: text('unsubscribe_token').notNull(),
  unsubscribedAt: timestamp('unsubscribed_at', { withTimezone: true }),
  /** `one-click`, `link`, `bounce` or `complaint`. */
  endedBy: text('ended_by')
}, t => [
  uniqueIndex('mailing_list_subscriptions_list_contact_idx').on(t.module, t.list, t.contactId),
  uniqueIndex('mailing_list_subscriptions_unsubscribe_token_idx').on(t.unsubscribeToken),
  index('mailing_list_subscriptions_confirm_token_idx').on(t.confirmTokenHash),
  index('mailing_list_subscriptions_contact_idx').on(t.contactId)
])
markSecret(mailingListSubscriptions, ['confirmTokenHash', 'unsubscribeToken'])
