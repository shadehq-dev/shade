import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'

/**
 * Releases (decision 0012): pages and entries published (or unpublished) together, in one transaction. A release is
 * `open` until it is published; `error` keeps why the last attempt failed.
 */
export const releases = pgTable('releases', {
  id: id(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  /** `open` or `published`. */
  status: text('status').notNull().default('open'),
  error: text('error'),
  createdBy: uuid('created_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  publishedBy: uuid('published_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  publishedAt: timestamp('published_at', { withTimezone: true })
}, t => [index('releases_status_idx').on(t.status, t.createdAt)])

/** What a release publishes or unpublishes: a page (`collection` = `pages`) or an entry. Once per release. */
export const releaseEntries = pgTable('release_entries', {
  id: id(),
  releaseId: uuid('release_id').notNull().references(() => releases.id, { onDelete: 'cascade' }),
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  /** `publish` or `unpublish`. */
  action: text('action').notNull().default('publish'),
  /** The version a publish puts live: the latest when it was added (0012). Null: unpublish, or older rows (the latest then). */
  versionId: text('version_id'),
  addedBy: uuid('added_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  uniqueIndex('release_entries_item_idx').on(t.releaseId, t.collection, t.entryId),
  index('release_entries_entry_idx').on(t.collection, t.entryId)
])
