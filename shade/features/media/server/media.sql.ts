import type { FocalPoint, MediaVariant } from '../shared/media.ts'
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../modules/team/team/server/index.ts'

export const media = pgTable('media', {
  id: id(),
  /** Original filename, sanitised. Display only. */
  filename: text('filename').notNull(),
  /** Key of the original in the storage driver. */
  storageKey: text('storage_key').notNull().unique(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  alt: text('alt').notNull().default(''),
  focal: jsonb('focal').$type<FocalPoint>(),
  variants: jsonb('variants').$type<MediaVariant[]>().notNull().default([]),
  createdBy: uuid('created_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  /** When it went to the trash (decision 0008 point 14); null while it is in the library. */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: uuid('deleted_by').references(() => teamMembers.id, { onDelete: 'set null' })
}, t => [
  index('media_created_at_idx').on(t.createdAt),
  index('media_mime_idx').on(t.mime),
  index('media_deleted_at_idx').on(t.deletedAt)
])

/** Alt text in the site's other languages (decision 0008); the default language is `media.alt`. */
export const mediaLocales = pgTable('media_locales', {
  id: id(),
  parentId: uuid('parent_id').notNull().references(() => media.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  alt: text('alt').notNull()
}, t => [
  uniqueIndex('media_locales_parent_locale_unique').on(t.parentId, t.locale)
])

/**
 * Storage files of deleted media whose delete failed (storage unreachable): retried by the `media.orphans` job until
 * they are gone, so no file is left behind for good.
 */
export const mediaOrphans = pgTable('media_orphans', {
  storageKey: text('storage_key').primaryKey(),
  attempts: integer('attempts').notNull().default(1),
  createdAt: createdAt()
})
