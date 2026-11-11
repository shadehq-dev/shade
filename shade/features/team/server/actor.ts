import type { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import type { Actor } from '../shared/auth.ts'

type TeamMemberRow = typeof teamMembers.$inferSelect

/** The actor a user acts as: their role, and their custom role when they are an editor (decision 0006). */
export const actorOf = (user: Pick<TeamMemberRow, 'id' | 'role' | 'name'> & { customRole?: string | null }): Actor =>
  ({ id: user.id, role: user.role, name: user.name, ...(user.role === 'editor' && user.customRole ? { customRole: user.customRole } : {}) })
