import type { GivenConsent } from '../../consent/shared/consent'
import { boolean, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../platform/db/columns'

/**
 * What visitors sent through a form (decision 0012). The labels are kept with the values, so a submission still
 * reads right after the form changed or was deleted.
 */
export const formSubmissions = pgTable('form_submissions', {
  id: id(),
  formId: uuid('form_id').notNull(),
  /** `[{ label, value }]`, in the form's order at the time. */
  answers: jsonb('answers').$type<{ id: string, label: string, value: string }[]>().notNull(),
  /** The page the form was on, if known. */
  pageId: uuid('page_id'),
  /** Keyed hash of the visitor's IP (never the IP itself). */
  ipHash: text('ip_hash'),
  /** Consent the visitor gave (the checkbox's text and when), if asked (known issue 2.8). */
  consent: jsonb('consent').$type<GivenConsent>(),
  /** Opened in the admin (the inbox's read/unread; decision 0025). */
  read: boolean('read').notNull().default(false),
  createdAt: createdAt()
}, t => [
  index('form_submissions_form_created_idx').on(t.formId, t.createdAt)
])
