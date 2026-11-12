import type { GivenConsent } from '../../consent/shared/index.ts'
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'
import { forms } from '../../entries/server/index.ts'

/**
 * What visitors sent through a form (decision 0010). The labels are kept with the values, so a submission still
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
  /** Opened in the admin (the inbox's read/unread; decision 0010). */
  read: boolean('read').notNull().default(false),
  createdAt: createdAt()
}, t => [
  index('form_submissions_form_created_idx').on(t.formId, t.createdAt)
])

/**
 * The plugins an admin connected to a form (decision 0010): each receives the form's submissions
 * (`forms.onSubmission`). Connecting is the consent per form; it goes with the form.
 */
export const formPluginConnections = pgTable('form_plugin_connections', {
  formId: uuid('form_id').notNull().references(() => forms.id, { onDelete: 'cascade' }),
  plugin: text('plugin').notNull(),
  connectedAt: timestamp('connected_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.formId, t.plugin] })
])

/**
 * What each connected plugin was sent of a submission: delivered, or failed (its error is in the error log). Goes
 * with the submission, so erasing or purging a submission leaves nothing of it here.
 */
export const formSubmissionDeliveries = pgTable('form_submission_deliveries', {
  submissionId: uuid('submission_id').notNull().references(() => formSubmissions.id, { onDelete: 'cascade' }),
  plugin: text('plugin').notNull(),
  /**
   * `queued` (its job waits for a try: the first, or the next after a failed one), `sending` (claimed: the handler
   * runs, so nothing sends it again meanwhile), `delivered` or `failed` (its tries ran out). A `sending` long past the
   * handler's timeout was cut off: a queued try is given again by the queue, and the screen shows it as failed so it
   * can be sent again (a Send again has no job behind it).
   */
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(1),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.submissionId, t.plugin] })
])
