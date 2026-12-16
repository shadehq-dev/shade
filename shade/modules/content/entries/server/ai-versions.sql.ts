import { pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt } from '../../../../kernel/db/columns.ts'

/**
 * The versions an AI account wrote, recorded when they are saved (decision editorial:0001 point 10): what counts as an AI change
 * stays what it was when written, whatever role its author has later. A collection's versions table is its own (a
 * module's in the module), so this is one table for all of them, without a foreign key; a row whose version is gone
 * is removed with the old versions (`kept-data.ts`).
 */
export const entryAiVersions = pgTable('entry_ai_versions', {
  /** The collection's slug. */
  collection: text('collection').notNull(),
  versionId: uuid('version_id').notNull(),
  createdAt: createdAt()
}, t => [primaryKey({ columns: [t.collection, t.versionId] })])
