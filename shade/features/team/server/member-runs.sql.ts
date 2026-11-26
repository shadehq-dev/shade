import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'

/**
 * Work a team member started in a trusted plugin's session route, which the plugin finishes later on its own jobs as
 * that member (decision 0010 point 11): the row is the proof that the member started it there. The plugin keeps the
 * id and ends the run when the work is done; a member who is deleted takes their runs with them.
 */
export const teamMemberRuns = pgTable('team_member_runs', {
  id: id(),
  /** The plugin whose session route started it: only that plugin acts with it. */
  plugin: text('plugin').notNull(),
  memberId: uuid('member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  createdAt: createdAt()
}, t => [index('team_member_runs_member_id_idx').on(t.memberId)])
