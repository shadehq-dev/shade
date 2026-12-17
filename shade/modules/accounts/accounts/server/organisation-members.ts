import { and, asc, count, eq, inArray, sql } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { toAccountId, type AccountId, type OrganisationId } from '../../../../kernel/identity/ids.ts'
import { organisationMembers, organisations } from './organisations.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Leaving organisations (decision 0009 point 23): what ends with a membership, and the rule that an organisation with
 * members always has an owner, also when the last owner's account is deleted or erased.
 */

/** The organisations `accountId` belongs to, by name, with its place in each (the SDK's `organisationsOf`). */
export async function organisationsOfMember(ctx: DataContext, accountId: string): Promise<{ id: string, name: string, rank: 'owner' | 'manager' | 'member' }[]> {
  return db(ctx).select({ id: organisations.id, name: organisations.name, rank: organisationMembers.rank }).from(organisationMembers)
    .innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
    .where(eq(organisationMembers.accountId, accountId)).orderBy(organisations.name)
}

/** How many owners the organisation has. */
export async function ownersOf(db: DbOrTx, organisationId: OrganisationId): Promise<number> {
  const [row] = await db.select({ value: count() }).from(organisationMembers)
    .where(and(eq(organisationMembers.organisationId, organisationId), eq(organisationMembers.rank, 'owner')))
  return row?.value ?? 0
}

/** What else goes when accounts leave an organisation (decision 0009 point 25: the roles scoped to it). */
type LeaveListener = (db: DbOrTx, organisationId: OrganisationId, accountIds: readonly string[]) => Promise<void>
const leaveListeners: LeaveListener[] = []
export function onOrganisationLeave(listener: LeaveListener): void {
  if (!leaveListeners.includes(listener)) leaveListeners.push(listener)
}

/** Ends the memberships of `accountIds` in one organisation, and what came with them. */
export async function leave(tx: DbOrTx, organisationId: OrganisationId, accountIds: readonly string[]): Promise<void> {
  await tx.delete(organisationMembers).where(and(eq(organisationMembers.organisationId, organisationId), inArray(organisationMembers.accountId, [...accountIds])))
  for (const listener of leaveListeners) await listener(tx, organisationId, accountIds)
}

/**
 * Deletes organisations with everything that refers to them: every member leaves first (so what came with a membership
 * ends, the roles held there), then the invitations and modules' rows go with it (on delete cascade).
 */
export async function removeOrganisations(tx: DbOrTx, ids: readonly OrganisationId[]): Promise<number> {
  if (!ids.length) return 0
  for (const id of ids) {
    const members = await tx.select({ accountId: organisationMembers.accountId }).from(organisationMembers).where(eq(organisationMembers.organisationId, id))
    if (members.length) await leave(tx, id, members.map(member => member.accountId))
  }
  return (await tx.delete(organisations).where(inArray(organisations.id, [...ids])).returning({ id: organisations.id })).length
}

/**
 * Accounts are going (deleted or erased): their memberships end, and every organisation they leave without an owner gets
 * the next in rank as owner in the same step, the longest-standing manager, else the longest-standing member (decision
 * 0009 point 23.5); one left with nobody is deleted with what it owns. Runs before the accounts are deleted
 * (`registerAccountData`). Returns how many memberships went.
 */
export async function leaveAllOrganisations(tx: DbOrTx, accountIds: readonly string[]): Promise<number> {
  const ids = accountIds.map(id => toAccountId(id)).filter((id): id is AccountId => !!id)
  if (!ids.length) return 0
  const held = await tx.select({ organisationId: organisationMembers.organisationId }).from(organisationMembers).where(inArray(organisationMembers.accountId, ids))
  const affected = [...new Set(held.map(row => row.organisationId))].sort()
  for (const organisationId of affected) {
    // In a fixed order, each locked, so two accounts going at once never leave one without an owner.
    await tx.select({ id: organisations.id }).from(organisations).where(eq(organisations.id, organisationId)).for('update')
    await leave(tx, organisationId, ids)
    if (await ownersOf(tx, organisationId) > 0) continue
    const [next] = await tx.select({ id: organisationMembers.id, rank: organisationMembers.rank }).from(organisationMembers)
      .where(eq(organisationMembers.organisationId, organisationId))
      .orderBy(sql`case ${organisationMembers.rank} when 'manager' then 0 else 1 end`, asc(organisationMembers.createdAt), asc(organisationMembers.id)).limit(1)
    if (next) {
      await tx.update(organisationMembers).set({ rank: 'owner' }).where(eq(organisationMembers.id, next.id))
      await recordAudit({ db: tx }, { actor: null, via: 'api' }, { action: 'accounts.organisations', targetType: 'organisation', targetId: organisationId, summary: `The last owner's account went: the longest-standing ${next.rank} became owner`, meta: { from: next.rank, to: 'owner' } })
    } else {
      await removeOrganisations(tx, [organisationId])
      await recordAudit({ db: tx }, { actor: null, via: 'api' }, { action: 'accounts.organisations', targetType: 'organisation', targetId: organisationId, summary: 'The last member\'s account went: the organisation was deleted' })
    }
  }
  return held.length
}
