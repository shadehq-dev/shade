import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { hashPassword } from './crypto.ts'
import { authAccounts, authSessions } from './team.sql.ts'

/** A user's password sign-in: Better Auth's `credential` account. */
export const credential = (userId: string) => and(eq(authAccounts.userId, userId), eq(authAccounts.providerId, 'credential'))

/**
 * Sets a user's password without asking for the current one (an admin's "Set password", an emailed link): stores
 * the hash as Better Auth's credential and ends every session of the user. Callers check who may do this.
 */
export async function setPasswordOf(tx: DbOrTx, userId: string, newPassword: string): Promise<void> {
  const passwordHash = await hashPassword(newPassword)
  const updated = await tx.update(authAccounts).set({ password: passwordHash, updatedAt: new Date() }).where(credential(userId)).returning({ id: authAccounts.id })
  if (!updated.length) await tx.insert(authAccounts).values({ accountId: userId, providerId: 'credential', userId, password: passwordHash })
  await tx.delete(authSessions).where(eq(authSessions.userId, userId))
}
