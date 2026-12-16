import { index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { teamGroups } from '../../../modules/team/team/server/index.ts'

/**
 * The team groups each entry belongs to (decision 0010 point 19): its creator's when it was made, changed later by admins
 * only. A collection's tables are its own (a module's in the module), so this is one table for all of them, without a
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
