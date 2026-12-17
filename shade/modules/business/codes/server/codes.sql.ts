import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, markSecret } from '../../../../kernel/db/columns.ts'
import { contacts } from '../../../../modules/contacts/contacts/server/index.ts'

/**
 * Codes and signed links (decision 0002 point 21.8): a secret bound to one purpose of one owner (a module, or `core`)
 * and one subject (what it opens: an appointment's id), expiring, used at most `max_uses` times. Only the secret's
 * SHA-256 is kept; the secret itself lives in the mail or on the paper it was given in.
 */
export const codes = pgTable('codes', {
  id: id(),
  /** The module that issued it, or `core`: one owner never redeems another's. */
  owner: text('owner').notNull(),
  /** What it is for, as its owner names it (`appointment-cancel`). */
  purpose: text('purpose').notNull(),
  /** What it opens, as its owner names it (an appointment's id). */
  subject: text('subject').notNull(),
  /** SHA-256 of the secret (a link's token, or a typed code as normalised). */
  hash: text('hash').notNull(),
  /**
   * The contact the link was sent to: following it proves the address, and the contact is confirmed (decision 0002
   * point 24.3). Gone with the contact.
   */
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  maxUses: integer('max_uses').notNull(),
  uses: integer('uses').notNull().default(0),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: createdAt()
}, t => [
  uniqueIndex('codes_owner_purpose_hash_idx').on(t.owner, t.purpose, t.hash),
  index('codes_owner_purpose_subject_idx').on(t.owner, t.purpose, t.subject),
  index('codes_expires_at_idx').on(t.expiresAt),
  index('codes_contact_id_idx').on(t.contactId)
])
markSecret(codes, ['hash'])
