import { pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

/**
 * The translated fields that are out of date (decision 0005 point 7.1): the default language's text of the field
 * changed after the translation was last saved or marked as done. One row per entry, language and field; no row means
 * up to date. A collection's tables are its own (a plugin's in the plugin), so this is one table for all of them,
 * without a foreign key to the entry, keyed as the trash keys its entries.
 */
export const entryOutdatedTranslations = pgTable('entry_outdated_translations', {
  /** The collection's slug. */
  collection: text('collection').notNull(),
  /** The entry's id, lowercase. */
  entryId: text('entry_id').notNull(),
  /** The language whose text is out of date. */
  locale: text('locale').notNull(),
  /** The field, with repeater items by id so it follows the item when the list is reordered (`items.<id>.label`). */
  path: text('path').notNull()
}, t => [
  primaryKey({ columns: [t.collection, t.entryId, t.locale, t.path] })
])
