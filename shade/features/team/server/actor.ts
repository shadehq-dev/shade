import { eq } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import type { Actor } from '../shared/auth.ts'

type TeamMemberRow = typeof teamMembers.$inferSelect

/** The actor a team member acts as: their role, and their custom role when they are an editor (decision 0006). */
export const actorOf = (teamMember: Pick<TeamMemberRow, 'id' | 'role' | 'name'> & { customRole?: string | null }): Actor =>
  ({ id: teamMember.id, role: teamMember.role, name: teamMember.name, ...(teamMember.role === 'editor' && teamMember.customRole ? { customRole: teamMember.customRole } : {}) })

/**
 * The actor a team member acts as now, only reading (`readOnly`), or null when they are gone, switched off or an AI
 * team member: for what a member made earlier and others open later (core's preview links, C14), whose every read checks
 * their rights as they are at that moment.
 */
export async function readingActorOf(db: DbOrTx, id: string): Promise<Actor | null> {
  const [row] = await db.select({ id: teamMembers.id, role: teamMembers.role, name: teamMembers.name, active: teamMembers.active, customRole: teamMembers.customRole })
    .from(teamMembers).where(eq(teamMembers.id, id))
  if (!row || !row.active || row.role === 'ai') return null
  return { ...actorOf(row), readOnly: true }
}
