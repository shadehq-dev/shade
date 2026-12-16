import type { DbOrTx } from '../../kernel/db/index.ts'
import { MAIN_TENANT, scopedDb } from '../../kernel/data/scoped.ts'
import { accountLogins, accounts } from '../../modules/accounts/accounts/server/accounts.sql.ts'

/** An account a test makes straight in the database. */
export interface TestAccount {
  email: string
  name: string
  createdAt?: Date
  /** Whether the address is confirmed; true unless said otherwise. */
  confirmed?: boolean
}

/**
 * Makes accounts straight in the database, with Better Auth's copy of each (`account_logins`, where whether the address is
 * confirmed is kept), as signing up and confirming would leave them: their `accounts` rows.
 */
export async function insertAccounts(db: DbOrTx, rows: readonly TestAccount[]): Promise<(typeof accounts.$inferSelect)[]> {
  if (!rows.length) return []
  // As the accounts module, which owns both tables under row-level security, on the caller's transaction if it has one.
  db = scopedDb(db, { owner: 'accounts', tenant: MAIN_TENANT })
  const made = await db.insert(accounts).values(rows.map(({ email, name, createdAt }) => ({ email, name, ...(createdAt ? { createdAt } : {}) }))).returning()
  await db.insert(accountLogins).values(made.map((row, i) => ({ id: row.id, email: row.email, name: row.name, emailVerified: rows[i]!.confirmed ?? true })))
  return made
}
