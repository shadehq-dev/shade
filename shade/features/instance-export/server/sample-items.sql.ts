import { pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core'

import { id } from '../../../kernel/db/columns.ts'

/**
 * The sample content's rows (batch RS6f): every row a flavour's signed sample file imported, listed here as its module,
 * its table and its row's id, so "Remove sample content" deletes exactly those — and nothing the owner made meanwhile.
 * Written only by a sample import, in its transaction; removed only when the row itself was deleted (through the
 * module's own service), so the list never names a row that is gone.
 */

export const sampleItems = pgTable('sample_items', {
  id: id(),
  /** The flavour whose sample file imported the row. */
  flavour: text('flavour').notNull(),
  /** The module that owns the row: a collection's module, `media`, or an entity's module. */
  module: text('module').notNull(),
  /** The row's table, as its part declares it (a collection's table name, `media`, an entity's main table). */
  table: text('table').notNull(),
  /** The row's id. */
  rowId: text('row_id').notNull(),
  /** When the sample import wrote the row. */
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  unique('sample_items_module_table_row_unique').on(t.module, t.table, t.rowId)
])
