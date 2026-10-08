import type { FocalPoint, MediaVariant } from '../shared/media'
import { index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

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
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt()
}, t => [
  index('media_created_at_idx').on(t.createdAt),
  index('media_mime_idx').on(t.mime)
])
