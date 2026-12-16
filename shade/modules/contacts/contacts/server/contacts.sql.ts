import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../../kernel/db/columns.ts'
import { accounts } from '../../../../modules/accounts/accounts/server/index.ts'

/*
 * Contacts (decision 0002 point 24): one row per email address a module met, with or without an account. A contact
 * holds the address, when it was confirmed, the language last used and the account it belongs to; what a module
 * knows about the person stays in the module's own tables, which refer to it (`contactReference`).
 */
export const contacts = pgTable('contacts', {
  id: id(),
  /**
   * Normalised: trimmed, in small letters. Unique: one contact per address. A contact may later also be found by a
   * confirmed phone number (0002 point 24.7, notify's notification methods); that is a second column then, not a second contact.
   */
  email: text('email').notNull().unique(),
  /** When the person proved the address (a confirmation link, or signing in); null until then. */
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  /** The language the person last used with a module (`nl`, `en-GB`), for what is sent to them. */
  language: text('language'),
  /**
   * The user account this contact belongs to, linked only by a confirmed address (0002 point 24.3). The contact stays
   * when the account goes: it is the person before and beside any account.
   */
  accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  index('contacts_account_id_idx').on(t.accountId),
  index('contacts_created_at_idx').on(t.createdAt)
])
