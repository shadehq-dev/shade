import { sql } from 'drizzle-orm'
import { check, customType, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

/** Postgres' `tsvector`: what a search is matched against. */
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' })

/** One field's text in a document: what a result's highlights are made from. */
export interface SearchPart {
  /** The field's path, without the position of a repeater's item (`items.title`). */
  field: string
  weight: 'A' | 'B' | 'C' | 'D'
  text: string
}

/**
 * The search index (decision 0008 point 12.1): one row per entry per language per kind, `published` (what the content API
 * searches: public fields only) or `working` (the latest version, drafts included, for the admin's lists). Derived data:
 * emptied and built again from the entries at any time (`rebuildCollection`). `entry_id` is text: a singleton's id is 1.
 */
export const searchDocuments = pgTable('search_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  language: text('language').notNull(),
  kind: text('kind').notNull(),
  /** The version the text is of; null for a collection without drafts. */
  versionId: text('version_id'),
  title: text('title').notNull().default(''),
  slug: text('slug'),
  /** The text by field, best weight first. */
  parts: jsonb('parts').$type<SearchPart[]>().notNull(),
  vector: tsvector('vector').notNull(),
  /** What the row was built under (the collection's fields, the languages): a change builds the collection again. */
  fingerprint: text('fingerprint').notNull(),
  /** When the entry was published (`published`) or last saved (`working`): newer comes first on a tie. */
  entryAt: timestamp('entry_at', { withTimezone: true }).notNull(),
  indexedAt: timestamp('indexed_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  uniqueIndex('search_documents_entry_idx').on(t.collection, t.entryId, t.language, t.kind),
  index('search_documents_vector_idx').using('gin', t.vector),
  check('search_documents_kind_check', sql`${t.kind} in ('published', 'working')`)
])
