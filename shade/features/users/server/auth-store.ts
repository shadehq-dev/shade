import { and, count, eq, gt, inArray, lt, max } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { userLogins, users, userSessions, userVerifications } from './users.sql.ts'

/*
 * Better Auth's tables for users, as SHADE's own code reads and writes them (decision 0006): auth.ts lets Better Auth
 * keep them itself, and everything else in the users part comes here, so replacing Better Auth touches the two files
 * and one migration. A test holds the users part to it (core's team auth.test.ts).
 */

/** Which of these accounts have confirmed their address (users sign in only once they have). */
export async function confirmedAmong(db: DbOrTx, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const rows = await db.select({ id: userLogins.id }).from(userLogins).where(and(inArray(userLogins.id, [...ids]), eq(userLogins.emailVerified, true)))
  return new Set(rows.map(row => row.id))
}

/** Whether this account has confirmed its address. */
export async function isConfirmed(db: DbOrTx, id: string): Promise<boolean> {
  return (await confirmedAmong(db, [id])).has(id)
}

/** Brings Better Auth's copy of an account in step after an admin corrected its name. */
export async function followUser(tx: DbOrTx, id: string): Promise<void> {
  const [user] = await tx.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, id))
  if (user) await tx.update(userLogins).set({ email: user.email, name: user.name, updatedAt: new Date() }).where(eq(userLogins.id, id))
}

/** Sessions that have not expired, per account. */
export async function activeSessionCounts(db: DbOrTx, ids: readonly string[], now = new Date()): Promise<Map<string, number>> {
  if (!ids.length) return new Map()
  const rows = await db.select({ id: userSessions.userId, value: count() }).from(userSessions)
    .where(and(inArray(userSessions.userId, [...ids]), gt(userSessions.expiresAt, now)))
    .groupBy(userSessions.userId)
  return new Map(rows.map(row => [row.id, row.value]))
}

/** The last activity of each account's sessions that are still kept (sessions go when they expire). */
export async function lastSeenOf(db: DbOrTx, ids: readonly string[]): Promise<Map<string, Date | null>> {
  if (!ids.length) return new Map()
  const rows = await db.select({ id: userSessions.userId, at: max(userSessions.updatedAt) }).from(userSessions).where(inArray(userSessions.userId, [...ids])).groupBy(userSessions.userId)
  return new Map(rows.map(row => [row.id, row.at]))
}

/** Ends every session of an account: how many. */
export async function endUserSessions(tx: DbOrTx, id: string): Promise<number> {
  return (await tx.delete(userSessions).where(eq(userSessions.userId, id)).returning({ id: userSessions.id })).length
}

/** Deletes expired sessions and Better Auth's expired one-time values: how many. */
export async function purgeExpiredUserSignIns(db: DbOrTx, before: Date): Promise<number> {
  const sessions = await db.delete(userSessions).where(lt(userSessions.expiresAt, before)).returning({ id: userSessions.id })
  const codes = await db.delete(userVerifications).where(lt(userVerifications.expiresAt, before)).returning({ id: userVerifications.id })
  return sessions.length + codes.length
}
