import { sql } from 'drizzle-orm'
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

/**
 * Review requests (decision 0037): a version of a page or entry submitted for review, and the reviewer's decision.
 * At most one pending request per item.
 */
export const reviewRequests = pgTable('review_requests', {
  id: id(),
  /** `pages`, or the collection's slug. */
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  versionId: uuid('version_id').notNull(),
  /** `pending`, `approved`, `sent-back`, `withdrawn` or `superseded`. */
  status: text('status').notNull().default('pending'),
  note: text('note'),
  /** The reviewer's comment (required to send back). */
  comment: text('comment'),
  submittedBy: uuid('submitted_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  decidedAt: timestamp('decided_at', { withTimezone: true })
}, t => [
  uniqueIndex('review_requests_pending_idx').on(t.collection, t.entryId).where(sql`${t.status} = 'pending'`),
  index('review_requests_entry_idx').on(t.collection, t.entryId)
])
