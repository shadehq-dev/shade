import type { DbOrTx } from '../../kernel/db/index.ts'
import { userLogins, users } from '../../features/users/server/users.sql.ts'

/** A user a test makes straight in the database. */
export interface TestUser {
  email: string
  name: string
  createdAt?: Date
  /** Whether the address is confirmed; true unless said otherwise. */
  confirmed?: boolean
}

/**
 * Makes users straight in the database, with Better Auth's copy of each (`user_logins`, where whether the address is
 * confirmed is kept), as signing up and confirming would leave them: their `users` rows.
 */
export async function insertUsers(db: DbOrTx, rows: readonly TestUser[]): Promise<(typeof users.$inferSelect)[]> {
  if (!rows.length) return []
  const made = await db.insert(users).values(rows.map(({ email, name, createdAt }) => ({ email, name, ...(createdAt ? { createdAt } : {}) }))).returning()
  await db.insert(userLogins).values(made.map((row, i) => ({ id: row.id, email: row.email, name: row.name, emailVerified: rows[i]!.confirmed ?? true })))
  return made
}
