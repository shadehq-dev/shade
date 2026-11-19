import { sql } from 'drizzle-orm'
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'

/**
 * Scheduled publishing (decision 0012): a page or entry published or unpublished at `run_at` by the core job, as the
 * editor who scheduled it. At most one pending publish and one pending unpublish per item.
 */
export const scheduledPublications = pgTable('scheduled_publications', {
  id: id(),
  /** `entry` (pages too) or `release`. */
  targetType: text('target_type').notNull(),
  /** The entry's collection; empty for a release. */
  collection: text('collection').notNull().default(''),
  targetId: text('target_id').notNull(),
  /** `publish` or `unpublish`. */
  action: text('action').notNull(),
  /** The version a publish puts live: the latest when it was scheduled (0012). Null: unpublish, a release, or older rows (the latest then). */
  versionId: text('version_id'),
  runAt: timestamp('run_at', { withTimezone: true }).notNull(),
  /**
   * `pending`, `running` (claimed by a run, at `claimed_at`: a run that crashed leaves it, and it is due again after
   * `RUNNING_GIVES_UP_MS`), `done`, `failed` or `canceled`.
   */
  status: text('status').notNull().default('pending'),
  createdBy: uuid('created_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  ranAt: timestamp('ran_at', { withTimezone: true }),
  error: text('error')
}, t => [
  uniqueIndex('scheduled_publications_pending_idx').on(t.targetType, t.collection, t.targetId, t.action).where(sql`${t.status} = 'pending'`),
  index('scheduled_publications_due_idx').on(t.runAt).where(sql`${t.status} = 'pending'`)
])
