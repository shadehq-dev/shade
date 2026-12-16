import { index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { teamMembers } from '../../../modules/team/team/server/index.ts'

/**
 * The entries in the trash (decision 0008 point 14): deleting an entry moves it here, and its rows, versions and
 * translations stay in its collection's tables until it is restored or deleted forever. A collection's tables are its
 * own (a module's in the module), so this is one table for all of them, without a foreign key to the entry, keyed as
 * reviews and releases key their items. Every read of the collections but the trash's own leaves these entries out.
 */
export const entryTrash = pgTable('entry_trash', {
  /** The collection's slug. */
  collection: text('collection').notNull(),
  /** The entry's id, lowercase. */
  entryId: text('entry_id').notNull(),
  /** Its title when it was deleted, for the Trash screen. */
  title: text('title').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull().defaultNow(),
  deletedBy: uuid('deleted_by').references(() => teamMembers.id, { onDelete: 'set null' })
}, t => [
  primaryKey({ columns: [t.collection, t.entryId] }),
  index('entry_trash_deleted_at_idx').on(t.deletedAt)
])
