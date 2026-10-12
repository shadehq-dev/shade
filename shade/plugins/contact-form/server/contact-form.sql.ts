import type { GivenConsent } from '../../../features/consent/shared/consent'
import { tables } from '../../../platform/db'
import { boolean, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/** Table names are prefixed with the plugin name (snake_case). */
export const contactFormSubmissions = pgTable('contact_form_submissions', {
  id: uuid('id').primaryKey().defaultRandom(),
  pageId: uuid('page_id'),
  formBlockId: text('form_block_id'),
  name: text('name').notNull(),
  email: text('email').notNull(),
  message: text('message').notNull(),
  read: boolean('read').notNull().default(false),
  readBy: uuid('read_by').references(() => tables.users.id, { onDelete: 'set null' }),
  /** Hashed (not raw) IP for rate limiting and abuse review. */
  ipHash: text('ip_hash'),
  /** Consent the visitor gave (the checkbox's text and when), if asked (known issue 2.8). */
  consent: jsonb('consent').$type<GivenConsent>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  index('contact_form_submissions_created_at_idx').on(t.createdAt),
  index('contact_form_submissions_read_idx').on(t.read)
])
