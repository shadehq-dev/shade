import { index, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import type { PersonalDataKind } from '../entities/define.ts'

/**
 * The personal-data index (RS5g, decision 0019's question 3: keyed hashes, never the values): one row per personal
 * field value — a keyed hash of the normalised value (HMAC-SHA256 with the instance secret, through the vault),
 * its kind, and the entity and id whose value it is — written in the write's own transaction from the fields
 * marked `personal`, for content and record entities alike. Privacy's look-up and erasure, and the export, ask
 * "which rows hold this value?" here instead of scanning every collection; the value itself stays only where it is
 * stored. `state` says whose copy holds the value: the working copy (`latest`) or the published version
 * (`published`); a record entity's rows are `latest`. The table is filled once by the `core:personal-data-index`
 * data migration, and rebuilt the same way when the instance secret is rotated (`rotate-secrets`).
 */

export const personalDataIndex = pgTable('personal_data_index', {
  /** The keyed hash of the normalised value (hex HMAC-SHA256): the look-up key. Never the value in clear. */
  hash: text('hash').notNull(),
  /** The kind of personal data the field holds: address, name, phone or free text. */
  kind: text('kind').$type<PersonalDataKind>().notNull(),
  /** The entity whose value it is: a collection's slug, or a record entity's `<module>.<name>`. */
  entity: text('entity').notNull(),
  /** The row's id, lowercase. */
  id: text('id').notNull(),
  /** Whose copy holds the value: the working copy or the published version (a record entity's rows are `latest`). */
  state: text('state').$type<'latest' | 'published'>().notNull(),
  /** The dotted field path holding the value (`seo.image`, `items.label`, `name`). */
  fieldPath: text('field_path').notNull()
}, t => [
  primaryKey({ columns: [t.entity, t.id, t.state, t.fieldPath, t.hash] }),
  index('personal_data_index_hash_idx').on(t.hash)
])
