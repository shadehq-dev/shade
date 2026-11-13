import { count, eq } from 'drizzle-orm'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { registerUsageCount } from '../../limits/server/index.ts'

/** What counts toward the team members limit (decision 0002 point 17): active team members only; API tokens are not members. */
registerUsageCount('team-members', 'team', async (db) => {
  const [row] = await db.select({ value: count() }).from(teamMembers).where(eq(teamMembers.active, true))
  return row?.value ?? 0
})
