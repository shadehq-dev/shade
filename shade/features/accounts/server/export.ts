import { asc, gt, inArray } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { accountRoles, accounts } from './accounts.sql.ts'
import { confirmedAmong, lastSeenOf } from './auth-store.ts'

/*
 * Accounts in an instance's export (decision 0007 point 11.2), a page at a time. An allow-list: never a password hash,
 * session, account link or verification (point 3), and a column added later is out until someone adds it here. No
 * permission check: the export checked `instance.export` and reads in its snapshot.
 */

const PAGE = 500

export interface ExportedAccount {
  id: string
  name: string
  email: string
  emailVerified: boolean
  /** Their account roles (decision 0009): `<plugin>:<role>`, with the scope's table and row for a scoped one. */
  roles: { role: string, scopeTable: string | null, scope: string | null }[]
  createdAt: string
  /** The last activity of a session that is still kept (sessions go when they expire); null without one. */
  lastSeenAt: string | null
}

/** Every account, by id. */
export async function* exportedAccounts(db: DbOrTx): AsyncGenerator<ExportedAccount> {
  let after: string | null = null
  for (;;) {
    const cursor: string | null = after
    const rows = await db.select({ id: accounts.id, name: accounts.name, email: accounts.email, createdAt: accounts.createdAt })
      .from(accounts).where(cursor === null ? undefined : gt(accounts.id, cursor)).orderBy(asc(accounts.id)).limit(PAGE)
    const ids = rows.map(row => row.id)
    const [memberships, lastSeen, confirmed] = await Promise.all([
      ids.length
        ? db.select({ accountId: accountRoles.accountId, role: accountRoles.role, scopeTable: accountRoles.scopeTable, scope: accountRoles.scope })
            .from(accountRoles).where(inArray(accountRoles.accountId, ids)).orderBy(asc(accountRoles.role), asc(accountRoles.id))
        : [],
      lastSeenOf(db, ids),
      confirmedAmong(db, ids)
    ])
    for (const row of rows) {
      yield {
        id: row.id,
        name: row.name,
        email: row.email,
        emailVerified: confirmed.has(row.id),
        roles: memberships.filter(membership => membership.accountId === row.id).map(({ role, scopeTable, scope }) => ({ role, scopeTable, scope })),
        createdAt: toIso(row.createdAt),
        lastSeenAt: toIsoOrNull(lastSeen.get(row.id) ?? null)
      }
    }
    if (rows.length < PAGE) return
    after = rows.at(-1)!.id
  }
}
