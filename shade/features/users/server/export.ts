import { asc, gt, inArray, max } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { userMemberships, users, userSessions } from './users.sql.ts'

/*
 * Users in an instance's export (decision 0003 point 11.2), a page at a time. An allow-list: never a password hash,
 * session, account link or verification (point 3), and a column added later is out until someone adds it here. No
 * permission check: the export checked `instance.export` and reads in its snapshot.
 */

const PAGE = 500

export interface ExportedUser {
  id: string
  name: string
  email: string
  emailVerified: boolean
  /** Their user roles (decision 0011): `<plugin>:<role>`, with the scope's table and row for a scoped one. */
  roles: { role: string, scopeTable: string | null, scope: string | null }[]
  createdAt: string
  /** The last activity of a session that is still kept (sessions go when they expire); null without one. */
  lastSeenAt: string | null
}

/** Every user, by id. */
export async function* exportedUsers(db: DbOrTx): AsyncGenerator<ExportedUser> {
  let after: string | null = null
  for (;;) {
    const cursor: string | null = after
    const rows = await db.select({ id: users.id, name: users.name, email: users.email, emailVerified: users.emailVerified, createdAt: users.createdAt })
      .from(users).where(cursor === null ? undefined : gt(users.id, cursor)).orderBy(asc(users.id)).limit(PAGE)
    const ids = rows.map(row => row.id)
    const [memberships, seen] = ids.length
      ? await Promise.all([
          db.select({ userId: userMemberships.userId, role: userMemberships.role, scopeTable: userMemberships.scopeTable, scope: userMemberships.scope })
            .from(userMemberships).where(inArray(userMemberships.userId, ids)).orderBy(asc(userMemberships.role), asc(userMemberships.id)),
          db.select({ userId: userSessions.userId, at: max(userSessions.updatedAt) }).from(userSessions).where(inArray(userSessions.userId, ids)).groupBy(userSessions.userId)
        ])
      : [[], []]
    const lastSeen = new Map(seen.map(row => [row.userId, row.at]))
    for (const row of rows) {
      yield {
        id: row.id,
        name: row.name,
        email: row.email,
        emailVerified: row.emailVerified,
        roles: memberships.filter(membership => membership.userId === row.id).map(({ role, scopeTable, scope }) => ({ role, scopeTable, scope })),
        createdAt: toIso(row.createdAt),
        lastSeenAt: toIsoOrNull(lastSeen.get(row.id) ?? null)
      }
    }
    if (rows.length < PAGE) return
    after = rows.at(-1)!.id
  }
}
