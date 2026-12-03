import { count, eq } from 'drizzle-orm'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { registerUsageCount } from '../../limits/server/index.ts'
import { own } from './data.ts'

/** What counts toward the team members limit (decision 0004 point 15): active team members only; API tokens are not members. */
registerUsageCount('team-members', 'team', own(async (db) => {
  const [row] = await db.select({ value: count() }).from(teamMembers).where(eq(teamMembers.active, true))
  return row?.value ?? 0
}))
