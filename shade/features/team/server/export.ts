import { asc, gt } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'

/*
 * The team in an instance's export (decision 0003 point 11.2), a page at a time. An allow-list: never a password hash,
 * session, passkey, two-factor secret or token (point 3), and a column added later is out until someone adds it here.
 * No permission check: the export checked `instance.export` and reads in its snapshot.
 */

const PAGE = 500

export interface ExportedTeamMember {
  id: string
  name: string
  email: string
  role: string
  /** An editor's custom role (decision 0006). */
  customRole: string | null
  active: boolean
  createdAt: string
  /** When they last signed in; null if never. */
  lastSeenAt: string | null
}

/** Every team member, by id. */
export async function* exportedTeamMembers(db: DbOrTx): AsyncGenerator<ExportedTeamMember> {
  let after: string | null = null
  for (;;) {
    const cursor: string | null = after
    const rows = await db.select({
      id: teamMembers.id,
      name: teamMembers.name,
      email: teamMembers.email,
      role: teamMembers.role,
      customRole: teamMembers.customRole,
      active: teamMembers.active,
      createdAt: teamMembers.createdAt,
      lastLoginAt: teamMembers.lastLoginAt
    }).from(teamMembers).where(cursor === null ? undefined : gt(teamMembers.id, cursor)).orderBy(asc(teamMembers.id)).limit(PAGE)
    for (const row of rows) {
      yield { id: row.id, name: row.name, email: row.email, role: row.role, customRole: row.customRole, active: row.active, createdAt: toIso(row.createdAt), lastSeenAt: toIsoOrNull(row.lastLoginAt) }
    }
    if (rows.length < PAGE) return
    after = rows.at(-1)!.id
  }
}
