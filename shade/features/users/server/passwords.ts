import { and, eq } from 'drizzle-orm'
import { tables, type DbOrTx } from '../../../platform/db'
import { hashPassword } from './crypto'

/** A user's password sign-in: Better Auth's `credential` account. */
export const credential = (userId: string) => and(eq(tables.authAccounts.userId, userId), eq(tables.authAccounts.providerId, 'credential'))

/**
 * Sets a user's password without asking for the current one (an admin's "Set password", an emailed link): stores
 * the hash as Better Auth's credential and ends every session of the user. Callers check who may do this.
 */
export async function setPasswordOf(tx: DbOrTx, userId: string, newPassword: string): Promise<void> {
  const passwordHash = await hashPassword(newPassword)
  const updated = await tx.update(tables.authAccounts).set({ password: passwordHash, updatedAt: new Date() }).where(credential(userId)).returning({ id: tables.authAccounts.id })
  if (!updated.length) await tx.insert(tables.authAccounts).values({ accountId: userId, providerId: 'credential', userId, password: passwordHash })
  await tx.delete(tables.authSessions).where(eq(tables.authSessions.userId, userId))
}
