import { index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { teamGroups } from '../../team/server/index.ts'

/**
 * The team groups each entry belongs to (decision 0006 point 17): its creator's when it was made, changed later by admins
 * only. A collection's tables are its own (a plugin's in the plugin), so this is one table for all of them, without a
 * foreign key to the entry, keyed as the trash keys its entries. A group that is deleted leaves every entry.
 */
export const entryGroups = pgTable('entry_groups', {
  /** The collection's slug. */
  collection: text('collection').notNull(),
  /** The entry's id, lowercase. */
  entryId: text('entry_id').notNull(),
  groupId: uuid('group_id').notNull().references(() => teamGroups.id, { onDelete: 'cascade' })
}, t => [
  primaryKey({ columns: [t.collection, t.entryId, t.groupId] }),
  index('entry_groups_group_id_idx').on(t.groupId)
])
