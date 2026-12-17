import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id } from '../../../../kernel/db/columns.ts'
import { contacts } from '../../../../modules/contacts/contacts/server/index.ts'

/*
 * Terms acceptances (decision 0002 point 21.11): the proof that a person accepted a text a module offered (a shop's
 * terms at checkout, a booking's consent to how details are used): the text as accepted, its version, whom, what it was
 * for and when, and which right of withdrawal the sale had. Written once, never changed.
 */
export const termsAcceptances = pgTable('terms_acceptances', {
  id: id(),
  /** The module that offered the terms. */
  owner: text('owner').notNull(),
  /** Which of its terms (`checkout`, `booking`). */
  terms: text('terms').notNull(),
  /** The first 16 hex of the text's SHA-256: one version per text. */
  version: text('version').notNull(),
  text: text('text').notNull(),
  /** Who accepted: their contact stays while the proof does (on delete restrict). */
  contactId: uuid('contact_id').notNull().references(() => contacts.id, { onDelete: 'restrict' }),
  /** What it was accepted for, in the owner's words: `order` and its id. */
  subjectType: text('subject_type').notNull(),
  subjectId: text('subject_id').notNull(),
  /** The kind of sale, for the right of withdrawal (`goods`, `dated-leisure`, `none`). */
  withdrawal: text('withdrawal').notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull()
}, t => [
  index('terms_acceptances_contact_idx').on(t.contactId),
  index('terms_acceptances_subject_idx').on(t.owner, t.subjectType, t.subjectId),
  index('terms_acceptances_accepted_idx').on(t.acceptedAt)
])
