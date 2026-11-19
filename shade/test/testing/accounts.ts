import type { DbOrTx } from '../../kernel/db/index.ts'
import { accountLogins, accounts } from '../../features/accounts/server/accounts.sql.ts'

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
  const made = await db.insert(accounts).values(rows.map(({ email, name, createdAt }) => ({ email, name, ...(createdAt ? { createdAt } : {}) }))).returning()
  await db.insert(accountLogins).values(made.map((row, i) => ({ id: row.id, email: row.email, name: row.name, emailVerified: rows[i]!.confirmed ?? true })))
  return made
}
