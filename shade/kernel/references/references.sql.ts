import { index, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

/**
 * The references index (RS5f, amending decision 0008 point 9): one row per reference a stored value holds —
 * (from entity, from id, field path, to entity, to id) — written in the write's own transaction from the fields that
 * refer (relation, link, image and file, rich text, a json field's entry links and media), for content and record
 * entities alike. "Who uses this?" is then a lookup here instead of a scan of every collection. `state` says whose
 * copy holds the reference: the working copy (`latest`) or the published version (`published`). The table is filled
 * once by the `core:references-index` data migration; a weekly check compares it with a scan on a sample.
 */
export const references = pgTable('references', {
  /** The entity whose value refers: a collection's slug or a record entity's name. */
  fromEntity: text('from_entity').notNull(),
  /** The referring row's id, lowercase. */
  fromId: text('from_id').notNull(),
  /** The dotted field path holding the reference (`seo.image`, `items.link`, `content`). */
  fieldPath: text('field_path').notNull(),
  /** The entity referred to: a collection's slug, a record entity's name, or the media target. */
  toEntity: text('to_entity').notNull(),
  /** The referred row's id, lowercase. */
  toId: text('to_id').notNull(),
  /** Whose copy holds the reference: the working copy or the published version. */
  state: text('state').$type<'latest' | 'published'>().notNull()
}, t => [
  primaryKey({ columns: [t.fromEntity, t.fromId, t.fieldPath, t.toEntity, t.toId, t.state] }),
  index('references_to_idx').on(t.toEntity, t.toId, t.state),
  index('references_from_idx').on(t.fromEntity, t.fromId)
])
