import { and, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { hashPassword } from '../../../kernel/passwords.ts'
import { teamCredentials, teamLinks, teamPasskeys, teamSessions, teamTwoFactors, teamLogins, teamVerifications } from './team.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * Better Auth's tables for the team, as SHADE's own code reads and writes them (decision 0009): auth.ts lets Better Auth
 * keep them itself, and everything else in the team part comes here, so replacing Better Auth touches the two files and
 * one migration. A test holds the team part to it (core's auth.test.ts).
 */

/** A member's password sign-in: Better Auth's `credential` account. */
const credential = (memberId: string) => and(eq(teamCredentials.memberId, memberId), eq(teamCredentials.providerId, 'credential'))

/**
 * Better Auth's copy of a member (`team_logins`), made or brought in step with their row: the address and name it signs
 * in by. Made when the member is created (an identity provider finds an invited member by it, decision 0009 point 10)
 * or gets a password.
 */
export async function keepTeamLogin(tx: DbOrTx, memberId: string): Promise<void> {
  const [member] = await tx.select({ email: teamMembers.email, name: teamMembers.name }).from(teamMembers).where(eq(teamMembers.id, memberId))
  if (!member) return
  await tx.insert(teamLogins).values({ id: memberId, email: member.email, name: member.name })
    .onConflictDoUpdate({ target: teamLogins.id, set: { email: member.email, name: member.name, updatedAt: new Date() } })
}

/**
 * Brings Better Auth's copy of a member in step after their address or name changed (an admin's edit, a confirmed email
 * change, their own profile); `confirmed` when the new address was proved by its link. A member without a copy (an AI
 * account) gets none here.
 */
export async function followTeamMember(tx: DbOrTx, memberId: string, options: { confirmed?: boolean } = {}): Promise<void> {
  const [member] = await tx.select({ email: teamMembers.email, name: teamMembers.name }).from(teamMembers).where(eq(teamMembers.id, memberId))
  if (!member) return
  await tx.update(teamLogins)
    .set({ email: member.email, name: member.name, ...(options.confirmed ? { emailVerified: true } : {}), updatedAt: new Date() })
    .where(eq(teamLogins.id, memberId))
}

/** Stores a password hash as the member's credential (made or replaced), with Better Auth's copy of them. */
export async function storePasswordHash(tx: DbOrTx, memberId: string, passwordHash: string): Promise<void> {
  await keepTeamLogin(tx, memberId)
  const updated = await tx.update(teamCredentials).set({ password: passwordHash, updatedAt: new Date() }).where(credential(memberId)).returning({ id: teamCredentials.id })
  if (!updated.length) await tx.insert(teamCredentials).values({ providerAccountId: memberId, providerId: 'credential', memberId, password: passwordHash })
}

/**
 * Sets a member's password without asking for the current one (an admin's "Set password", an emailed link): stores
 * the hash as Better Auth's credential and ends every session of the member. Callers check who may do this.
 */
export async function setPasswordOf(tx: DbOrTx, memberId: string, newPassword: string): Promise<void> {
  await storePasswordHash(tx, memberId, await hashPassword(newPassword))
  await endTeamSessions(tx, [memberId])
}

/** The member's password hash, or null when they have none (an AI account, an invitation not used yet). */
export async function passwordHashOf(db: DbOrTx, memberId: string): Promise<string | null> {
  const [account] = await db.select({ password: teamCredentials.password }).from(teamCredentials).where(credential(memberId))
  return account?.password ?? null
}

/**
 * Removes the member's links to identity providers' accounts (decision 0009 point 10): once their address changed or
 * they became an AI account, the provider's account must be linked again, by the address they have now.
 */
export async function removeProviderLinks(tx: DbOrTx, memberId: string): Promise<void> {
  await tx.delete(teamCredentials).where(and(eq(teamCredentials.memberId, memberId), ne(teamCredentials.providerId, 'credential')))
}

/** Takes a member's password away (made an AI account): they can no longer sign in with one. */
export async function removePassword(tx: DbOrTx, memberId: string): Promise<void> {
  await tx.delete(teamCredentials).where(credential(memberId))
}

/** Ends every session of these members. */
export async function endTeamSessions(tx: DbOrTx, memberIds: readonly string[]): Promise<void> {
  if (memberIds.length) await tx.delete(teamSessions).where(inArray(teamSessions.memberId, [...memberIds]))
}

/** Removes a member's two-factor (secret and backup codes): they sign in with their password next time. */
export async function removeTwoFactor(tx: DbOrTx, memberId: string): Promise<void> {
  await tx.update(teamLogins).set({ twoFactorEnabled: false, updatedAt: new Date() }).where(eq(teamLogins.id, memberId))
  await tx.delete(teamTwoFactors).where(eq(teamTwoFactors.memberId, memberId))
}

/** Which of these members have two-factor on (confirmed in an app). */
export async function withTwoFactor(db: DbOrTx, memberIds: readonly string[]): Promise<Set<string>> {
  if (!memberIds.length) return new Set()
  const rows = await db.select({ id: teamLogins.id }).from(teamLogins).where(and(inArray(teamLogins.id, [...memberIds]), eq(teamLogins.twoFactorEnabled, true)))
  return new Set(rows.map(row => row.id))
}

/** The second factors a team member has set up: two-factor confirmed in an app, and passkeys. */
export async function secondFactorsOf(ctx: DataContext, memberId: string): Promise<{ twoFactor: boolean, passkey: boolean }> {
  const twoFactorOn = (await withTwoFactor(db(ctx), [memberId])).has(memberId)
  const [app] = await db(ctx).select({ id: teamTwoFactors.id }).from(teamTwoFactors).where(and(eq(teamTwoFactors.memberId, memberId), eq(teamTwoFactors.verified, true))).limit(1)
  const [key] = await db(ctx).select({ id: teamPasskeys.id }).from(teamPasskeys).where(eq(teamPasskeys.memberId, memberId)).limit(1)
  return { twoFactor: twoFactorOn && !!app, passkey: !!key }
}

/** Deletes expired sessions and Better Auth's expired one-time values: how many. */
export async function purgeExpiredSignIns(db: DbOrTx, before: Date): Promise<number> {
  const sessions = await db.delete(teamSessions).where(lt(teamSessions.expiresAt, before)).returning({ id: teamSessions.id })
  const codes = await db.delete(teamVerifications).where(lt(teamVerifications.expiresAt, before)).returning({ id: teamVerifications.id })
  return sessions.length + codes.length
}

/** A two-factor row's encrypted values (secret and backup codes), as `twoFactorValuesToReseal` reads them. */
interface TwoFactorValues {
  id: string
  secret: string
  backupCodes: string
}

/** Up to `limit` two-factor rows after `after` (by id) whose values do not start with `prefix` (the current key's). */
export async function twoFactorValuesToReseal(db: DbOrTx, prefix: string, after: string, limit: number): Promise<TwoFactorValues[]> {
  const like = `${prefix}%`
  return db.select({ id: teamTwoFactors.id, secret: teamTwoFactors.secret, backupCodes: teamTwoFactors.backupCodes }).from(teamTwoFactors)
    .where(and(after ? gt(teamTwoFactors.id, after) : undefined, or(sql`${teamTwoFactors.secret} not like ${like}`, sql`${teamTwoFactors.backupCodes} not like ${like}`)))
    .orderBy(teamTwoFactors.id).limit(limit)
}

/** How many two-factor rows have a value that does not start with `prefix` (the current key's). */
export async function countTwoFactorValuesToReseal(db: DbOrTx, prefix: string): Promise<number> {
  const like = `${prefix}%`
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(teamTwoFactors)
    .where(sql`not (${teamTwoFactors.secret} like ${like} and ${teamTwoFactors.backupCodes} like ${like})`)
  return row?.count ?? 0
}

/** Replaces a two-factor row's values, only while they are still `read`'s: true when it did. */
export async function replaceTwoFactorValues(db: DbOrTx, read: TwoFactorValues, next: { secret: string, backupCodes: string }): Promise<boolean> {
  const updated = await db.update(teamTwoFactors).set(next)
    .where(and(eq(teamTwoFactors.id, read.id), eq(teamTwoFactors.secret, read.secret), eq(teamTwoFactors.backupCodes, read.backupCodes)))
    .returning({ id: teamTwoFactors.id })
  return updated.length > 0
}

/**
 * A member's first sign-in through an identity provider accepts their invitation (decision 0009 point 10): the provider
 * proved the address, so a member without a password has no use for the link sent to it any more. A member with a
 * password keeps a reset link they asked for. Here, beside the Better Auth tables, so `auth.ts` needs nothing of the
 * link services (and their email).
 */
export async function acceptInvitationBySignIn(db: DbOrTx, memberId: string): Promise<void> {
  if (await passwordHashOf(db, memberId) !== null) return
  await db.delete(teamLinks).where(and(eq(teamLinks.kind, 'password'), eq(teamLinks.memberId, memberId)))
}
