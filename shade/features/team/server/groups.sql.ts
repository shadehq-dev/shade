import { index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'

/**
 * Team groups (decision 0006 point 17): named sets of team members an admin makes on the Team screen. A member may be in
 * several. An entry belongs to its creator's groups when it is made, and a custom role may limit what its members change
 * to the entries of their groups.
 */
export const teamGroups = pgTable('team_groups', {
  id: id(),
  name: text('name').notNull().unique(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/** Who is in which group. A member or group that goes takes its rows with it. */
export const teamGroupMembers = pgTable('team_group_members', {
  groupId: uuid('group_id').notNull().references(() => teamGroups.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' })
}, t => [
  primaryKey({ columns: [t.groupId, t.memberId] }),
  index('team_group_members_member_id_idx').on(t.memberId)
])
