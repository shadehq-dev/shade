import { and, count, eq, gt, inArray, lt, max } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { accountLogins, accounts, accountSessions, accountVerifications } from './accounts.sql.ts'

/*
 * Better Auth's tables for accounts, as SHADE's own code reads and writes them (decision 0010): auth.ts lets Better Auth
 * keep them itself, and everything else in the accounts part comes here, so replacing Better Auth touches the two files
 * and one migration. A test holds the accounts part to it (core's team auth.test.ts).
 */

/** Which of these accounts have confirmed their address (accounts sign in only once they have). */
export async function confirmedAmong(db: DbOrTx, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const rows = await db.select({ id: accountLogins.id }).from(accountLogins).where(and(inArray(accountLogins.id, [...ids]), eq(accountLogins.emailVerified, true)))
  return new Set(rows.map(row => row.id))
}

/** Whether this account has confirmed its address. */
export async function isConfirmed(db: DbOrTx, id: string): Promise<boolean> {
  return (await confirmedAmong(db, [id])).has(id)
}

/** Brings Better Auth's copy of an account in step after an admin corrected its name. */
export async function followAccount(tx: DbOrTx, id: string): Promise<void> {
  const [account] = await tx.select({ email: accounts.email, name: accounts.name }).from(accounts).where(eq(accounts.id, id))
  if (account) await tx.update(accountLogins).set({ email: account.email, name: account.name, updatedAt: new Date() }).where(eq(accountLogins.id, id))
}

/** Sessions that have not expired, per account. */
export async function activeSessionCounts(db: DbOrTx, ids: readonly string[], now = new Date()): Promise<Map<string, number>> {
  if (!ids.length) return new Map()
  const rows = await db.select({ id: accountSessions.accountId, value: count() }).from(accountSessions)
    .where(and(inArray(accountSessions.accountId, [...ids]), gt(accountSessions.expiresAt, now)))
    .groupBy(accountSessions.accountId)
  return new Map(rows.map(row => [row.id, row.value]))
}

/** The last activity of each account's sessions that are still kept (sessions go when they expire). */
export async function lastSeenOf(db: DbOrTx, ids: readonly string[]): Promise<Map<string, Date | null>> {
  if (!ids.length) return new Map()
  const rows = await db.select({ id: accountSessions.accountId, at: max(accountSessions.updatedAt) }).from(accountSessions).where(inArray(accountSessions.accountId, [...ids])).groupBy(accountSessions.accountId)
  return new Map(rows.map(row => [row.id, row.at]))
}

/** Ends every session of an account: how many. */
export async function endAccountSessions(tx: DbOrTx, id: string): Promise<number> {
  return (await tx.delete(accountSessions).where(eq(accountSessions.accountId, id)).returning({ id: accountSessions.id })).length
}

/** Deletes expired sessions and Better Auth's expired one-time values: how many. */
export async function purgeExpiredAccountSignIns(db: DbOrTx, before: Date): Promise<number> {
  const sessions = await db.delete(accountSessions).where(lt(accountSessions.expiresAt, before)).returning({ id: accountSessions.id })
  const codes = await db.delete(accountVerifications).where(lt(accountVerifications.expiresAt, before)).returning({ id: accountVerifications.id })
  return sessions.length + codes.length
}
