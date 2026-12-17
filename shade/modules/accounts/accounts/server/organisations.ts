import { and, asc, count, desc, eq, ilike, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type { Paginated } from '../../../../kernel/common.ts'
import { type ServiceContext, inTransaction } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, parseInput, rateLimited, unauthorized } from '../../../../kernel/errors.ts'
import { toAccountId, toOrganisationId, type AccountId, type OrganisationId } from '../../../../kernel/identity/ids.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { hitRateLimit } from '../../../../kernel/protection/protection.ts'
import { likePattern, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import {
  ChangeMembershipInput,
  CreateOrganisationInput,
  InviteToOrganisationInput,
  OrganisationListQuery,
  OrganisationViewQuery,
  RenameOrganisationInput,
  TeamCreateOrganisationInput,
  type MyOrganisation,
  type MyOrganisationView,
  type Organisation,
  type OrganisationKept,
  type OrganisationRank,
  type OrganisationSummary,
  type OrganisationViewQuery as OrganisationView
} from '../shared/organisations.ts'
import { mayAccountsCreateOrganisations } from './accounts.ts'
import { accounts } from './accounts.sql.ts'
import { isConfirmed } from './auth-store.ts'
import { createInvite, sendInvite } from './organisation-invites.ts'
import { leave, ownersOf, removeOrganisations } from './organisation-members.ts'
import { keptByModules } from './organisation-tables.ts'
import { organisationInvites, organisationMembers, organisations } from './organisations.sql.ts'
import { db } from './data.ts'

/*
 * Organisations (decision 0009): accounts bundled together, kept by the accounts part. The team sees and manages every one
 * (`accounts.organisations.read`, `.manage`); on the site an account acts on the organisations it belongs to, as far as
 * its Membership goes (point 3):
 * - an owner does everything: invite, remove and change anyone's place, rename and delete;
 * - a manager invites and removes members, and nothing above that;
 * - a member belongs, and may leave.
 * An organisation with members always has an owner: the last owner can't leave or be removed, and when their account
 * goes the next in rank becomes owner in the same step (`organisation-members.ts`).
 */

/** Who acts: a team member through the admin, or a signed-in account on the site. */
export type OrganisationActor = { team: true } | { account: AccountId }

/** A signed-in account as the account API hands it over (`resolveAccountSession`). */
interface SignedInOrganisationAccount { id: string, email: string }

/** At most this many organisations an account starts in a day. */
const CREATE_LIMIT = { limit: 5, windowMs: 24 * 60 * 60 * 1000 }

const signedIn = (account: SignedInOrganisationAccount | null | undefined): AccountId => {
  const id = toAccountId(account?.id)
  if (!id) throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  return id
}

const organisationNotFound = () => notFound({ key: 'accounts.organisations.errors.notFound' }, 'Organisation not found')

/** The first page of members and invitations, when a view asks for none (RS5i). */
const DEFAULT_ORGANISATION_VIEW: OrganisationView = { membersPage: 1, membersPerPage: 100, invitesPage: 1, invitesPerPage: 100 }

/** The organisation, locked until the transaction ends so two changes of its members never cross. NOT_FOUND. */
async function lockOrganisation(tx: DbOrTx, id: string): Promise<typeof organisations.$inferSelect> {
  const key = toOrganisationId(id)
  const [row] = key ? await tx.select().from(organisations).where(eq(organisations.id, key)).for('update') : []
  if (!row) throw organisationNotFound()
  return row
}

/** The account's place in the organisation, or null. */
async function rankOf(db: DbOrTx, organisationId: OrganisationId, accountId: AccountId): Promise<OrganisationRank | null> {
  const [row] = await db.select({ rank: organisationMembers.rank }).from(organisationMembers)
    .where(and(eq(organisationMembers.organisationId, organisationId), eq(organisationMembers.accountId, accountId)))
  return row?.rank ?? null
}

/**
 * The acting account's place, for an organisation they must belong to: NOT_FOUND otherwise, so an account learns nothing
 * of organisations it is not in. The team has no place: null.
 */
async function placeOf(db: DbOrTx, organisationId: OrganisationId, by: OrganisationActor): Promise<OrganisationRank | null> {
  if ('team' in by) return null
  const rank = await rankOf(db, organisationId, by.account)
  if (!rank) throw organisationNotFound()
  return rank
}

const audit = (db: DbOrTx, ctx: ServiceContext, organisationId: OrganisationId, by: OrganisationActor, summary: string, meta: Record<string, unknown> = {}) =>
  recordAudit({ db: db }, ctx, { action: 'accounts.organisations', targetType: 'organisation', targetId: organisationId, summary, meta: { ...meta, by: 'team' in by ? 'team' : { account: by.account } } })

/**
 * One organisation as `by` sees it: emails and invitations only for the team, owners and managers. The members and
 * invitations come as the page `query` asks for (RS5i: the view no longer returns every member and invite), with their
 * totals, so a caller can page the rest.
 */
async function viewOf(db: DbOrTx, row: typeof organisations.$inferSelect, place: OrganisationRank | null, query: OrganisationViewQuery = DEFAULT_ORGANISATION_VIEW): Promise<Organisation> {
  const seesAll = place !== 'member'
  const members = await db.select({ accountId: organisationMembers.accountId, name: accounts.name, email: accounts.email, rank: organisationMembers.rank, since: organisationMembers.createdAt })
    .from(organisationMembers).innerJoin(accounts, eq(accounts.id, organisationMembers.accountId))
    .where(eq(organisationMembers.organisationId, row.id))
    .orderBy(sql`case ${organisationMembers.rank} when 'owner' then 0 when 'manager' then 1 else 2 end`, asc(organisationMembers.createdAt), asc(organisationMembers.id))
  const invites = seesAll
    ? await db.select().from(organisationInvites).where(eq(organisationInvites.organisationId, row.id)).orderBy(desc(organisationInvites.createdAt), asc(organisationInvites.id))
    : []
  const now = Date.now()
  const memberPage = pageOf({ page: query.membersPage, perPage: query.membersPerPage })
  const invitePage = pageOf({ page: query.invitesPage, perPage: query.invitesPerPage })
  const memberRows = members.slice(memberPage.offset, memberPage.offset + memberPage.limit)
  const inviteRows = invites.slice(invitePage.offset, invitePage.offset + invitePage.limit)
  return {
    id: row.id,
    name: row.name,
    createdAt: toIso(row.createdAt),
    members: memberRows.map(member => ({ accountId: member.accountId, name: member.name, email: seesAll ? member.email : null, rank: member.rank, since: toIso(member.since) })),
    membersTotal: members.length,
    invites: inviteRows.map(invite => ({ id: invite.id, email: invite.email, rank: invite.rank, expiresAt: toIso(invite.expiresAt), expired: invite.expiresAt.getTime() <= now, createdAt: toIso(invite.createdAt) })),
    invitesTotal: invites.length
  }
}

// ─── the team ───────────────────────────────────────────────────────────────────────────────────

/** Every organisation, by name, with how many members each has. Permission `accounts.organisations.read`. */
export async function listOrganisations(ctx: ServiceContext, query: OrganisationListQuery | Record<string, unknown>): Promise<Paginated<OrganisationSummary>> {
  assertCan(ctx.actor, 'accounts.organisations.read')
  const parsed = parseInput(OrganisationListQuery, query)
  const where = parsed.search ? ilike(organisations.name, likePattern(parsed.search)) : undefined
  const { limit, offset } = pageOf(parsed)
  const members = sql<number>`(select count(*)::int from ${organisationMembers} where ${organisationMembers.organisationId} = ${organisations.id})`
  const [rows, [total]] = await Promise.all([
    db(ctx).select({ id: organisations.id, name: organisations.name, createdAt: organisations.createdAt, members }).from(organisations).where(where)
      .orderBy(asc(organisations.name), asc(organisations.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(organisations).where(where)
  ])
  return { items: rows.map(row => ({ id: row.id, name: row.name, members: Number(row.members), createdAt: toIso(row.createdAt) })), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** One organisation with its members and invitations, paged (RS5i). Permission `accounts.organisations.read`. NOT_FOUND. */
export async function getOrganisation(ctx: ServiceContext, id: string, query?: z.input<typeof OrganisationViewQuery>): Promise<Organisation> {
  assertCan(ctx.actor, 'accounts.organisations.read')
  const key = toOrganisationId(id)
  const [row] = key ? await db(ctx).select().from(organisations).where(eq(organisations.id, key)) : []
  if (!row) throw organisationNotFound()
  return viewOf(db(ctx), row, null, parseInput(OrganisationViewQuery, query ?? {}))
}

/** The organisations an account belongs to, for its row on the Accounts screen. Permission `accounts.organisations.read`. */
export async function organisationsOfAccount(ctx: ServiceContext, accountId: string): Promise<MyOrganisation[]> {
  assertCan(ctx.actor, 'accounts.organisations.read')
  const key = toAccountId(accountId)
  return key ? membershipsOf(db(ctx), key) : []
}

/**
 * The team starts an organisation (decision 0009, decided ahead for M4: the team creates them) and names its first owner
 * by address: an account with that confirmed address becomes owner at once; otherwise the address is invited as owner.
 * Permission `accounts.organisations.manage`. Audited.
 */
export async function createOrganisation(ctx: ServiceContext, input: TeamCreateOrganisationInput): Promise<Organisation> {
  assertCan(ctx.actor, 'accounts.organisations.manage')
  const { name, owner } = parseInput(TeamCreateOrganisationInput, input)
  const by: OrganisationActor = { team: true }
  const { row, invite } = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.insert(organisations).values({ name }).returning()
    const [account] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, owner))
    let invite: Awaited<ReturnType<typeof createInvite>> | null = null
    if (account && await isConfirmed(tx, account.id)) {
      await tx.insert(organisationMembers).values({ organisationId: row!.id, accountId: account.id, rank: 'owner' })
    } else {
      invite = await createInvite(inTx, row!, { email: owner, rank: 'owner' }, by)
    }
    await audit(tx, ctx, row!.id, by, 'Started an organisation')
    return { row: row!, invite }
  })
  if (invite) await sendInvite(ctx, invite)
  return viewOf(db(ctx), row, null)
}

// ─── the site ───────────────────────────────────────────────────────────────────────────────────

async function membershipsOf(db: DbOrTx, accountId: AccountId): Promise<MyOrganisation[]> {
  const rows = await db.select({ id: organisations.id, name: organisations.name, rank: organisationMembers.rank, since: organisationMembers.createdAt })
    .from(organisationMembers).innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
    .where(eq(organisationMembers.accountId, accountId)).orderBy(asc(organisations.name), asc(organisations.id))
  return rows.map(row => ({ id: row.id, name: row.name, rank: row.rank, since: toIso(row.since) }))
}

/** The organisations the signed-in account belongs to, with their place in each. UNAUTHORIZED. */
export async function myOrganisations(ctx: ServiceContext, account: SignedInOrganisationAccount | null): Promise<MyOrganisation[]> {
  const by = signedIn(account)
  return membershipsOf(db(ctx), by)
}

/** One of the signed-in account's organisations, as their place lets them see it. UNAUTHORIZED; NOT_FOUND for any other. */
export async function myOrganisation(ctx: ServiceContext, account: SignedInOrganisationAccount | null, id: string): Promise<MyOrganisationView> {
  const by = signedIn(account)
  const key = toOrganisationId(id)
  const [row] = key ? await db(ctx).select().from(organisations).where(eq(organisations.id, key)) : []
  if (!row) throw organisationNotFound()
  const rank = await placeOf(db(ctx), row.id, { account: by })
  return { ...await viewOf(db(ctx), row, rank), rank: rank! }
}

/**
 * The signed-in account starts an organisation from the site and becomes its owner, where the team allows it (the
 * setting `createOrganisations`, off by default). At most 5 a day per account. UNAUTHORIZED; FORBIDDEN while the setting
 * is off; RATE_LIMITED. Audited.
 */
export async function createMyOrganisation(ctx: ServiceContext, account: SignedInOrganisationAccount | null, input: CreateOrganisationInput): Promise<MyOrganisationView> {
  const by = signedIn(account)
  const { name } = parseInput(CreateOrganisationInput, input)
  if (!await mayAccountsCreateOrganisations(db(ctx))) throw forbidden({ key: 'accounts.organisations.errors.teamCreates' }, 'Organisations are started by the team')
  const attempt = await hitRateLimit(ctx.counters, `organisations.create:${by}`, CREATE_LIMIT.limit, CREATE_LIMIT.windowMs)
  if (!attempt.allowed) throw rateLimited()
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.insert(organisations).values({ name }).returning()
    await tx.insert(organisationMembers).values({ organisationId: row!.id, accountId: by, rank: 'owner' })
    await audit(tx, ctx, row!.id, { account: by }, 'Started an organisation')
    return row!
  })
  return { ...await viewOf(db(ctx), row, 'owner'), rank: 'owner' }
}

// ─── both: one rule for the team and for accounts ───────────────────────────────────────────────

/** Who may rename and delete: the team and owners. FORBIDDEN otherwise. */
const ownerOnly = (place: OrganisationRank | null) => {
  if (place !== null && place !== 'owner') throw forbidden({ key: 'accounts.organisations.errors.ownersOnly' }, 'Only an owner may do this')
}

/** Renames an organisation: the team or an owner. FORBIDDEN, NOT_FOUND. Audited. */
export async function renameOrganisation(ctx: ServiceContext, by: OrganisationActor, id: string, input: RenameOrganisationInput): Promise<void> {
  if ('team' in by) assertCan(ctx.actor, 'accounts.organisations.manage')
  const { name } = parseInput(RenameOrganisationInput, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockOrganisation(tx, id)
    ownerOnly(await placeOf(tx, row.id, by))
    await tx.update(organisations).set({ name, updatedAt: new Date() }).where(eq(organisations.id, row.id))
    await audit(tx, ctx, row.id, by, 'Renamed an organisation')
  })
}

/**
 * Invites an address (decision 0009 point 24): the team or an owner for any place, a manager for `member` only. Replaces
 * an open invitation of the same address. The answer is the same whether the address has an account or not; CONFLICT
 * when it belongs already. At most 20 invitations a day per organisation and 10 an hour per inviter. FORBIDDEN,
 * NOT_FOUND, RATE_LIMITED. Audited, without the address.
 */
export async function inviteToOrganisation(ctx: ServiceContext, by: OrganisationActor, id: string, input: InviteToOrganisationInput): Promise<void> {
  if ('team' in by) assertCan(ctx.actor, 'accounts.organisations.manage')
  const wanted = parseInput(InviteToOrganisationInput, input)
  const invite = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockOrganisation(tx, id)
    const place = await placeOf(tx, row.id, by)
    if (place === 'member' || (place === 'manager' && wanted.rank !== 'member')) {
      throw forbidden({ key: 'accounts.organisations.errors.mayNotInvite' }, place === 'member' ? 'Only owners and managers invite' : 'A manager invites members only')
    }
    const [already] = await tx.select({ id: organisationMembers.id }).from(organisationMembers).innerJoin(accounts, eq(accounts.id, organisationMembers.accountId))
      .where(and(eq(organisationMembers.organisationId, row.id), eq(accounts.email, wanted.email)))
    if (already) throw conflict({ key: 'accounts.organisations.errors.alreadyMember' }, 'This address belongs to the organisation already')
    const perOrganisation = await hitRateLimit(ctx.counters, `organisations.invite:${row.id}`, 20, 24 * 60 * 60 * 1000)
    const perInviter = await hitRateLimit(ctx.counters, `organisations.invite-by:${'team' in by ? `team:${ctx.actor?.id ?? ''}` : by.account}`, 10, 60 * 60 * 1000)
    if (!perOrganisation.allowed || !perInviter.allowed) throw rateLimited()
    const invite = await createInvite(inTx, row, wanted, by)
    await audit(tx, ctx, row.id, by, `Invited someone as ${wanted.rank}`, { rank: wanted.rank })
    return invite
  })
  await sendInvite(ctx, invite)
}

/** Withdraws an invitation: the team or an owner, a manager only one for `member`. FORBIDDEN, NOT_FOUND. Audited. */
export async function withdrawInvite(ctx: ServiceContext, by: OrganisationActor, id: string, inviteId: string): Promise<void> {
  if ('team' in by) assertCan(ctx.actor, 'accounts.organisations.manage')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockOrganisation(tx, id)
    const place = await placeOf(tx, row.id, by)
    const [invite] = await tx.select().from(organisationInvites)
      .where(and(eq(organisationInvites.organisationId, row.id), sql`${organisationInvites.id}::text = ${inviteId}`))
    if (!invite) throw notFound({ key: 'accounts.organisations.errors.inviteNotFound' }, 'Invitation not found')
    if (place === 'member' || (place === 'manager' && invite.rank !== 'member')) throw forbidden({ key: 'accounts.organisations.errors.mayNotInvite' }, 'You may not withdraw this invitation')
    await tx.delete(organisationInvites).where(eq(organisationInvites.id, invite.id))
    await audit(tx, ctx, row.id, by, 'Withdrew an invitation')
  })
}

/**
 * Changes a member's place: the team or an owner. An organisation keeps an owner: the last one can't be given another
 * place (CONFLICT); they make someone else owner first. FORBIDDEN, NOT_FOUND. Audited.
 */
export async function changeMembership(ctx: ServiceContext, by: OrganisationActor, id: string, accountId: string, input: ChangeMembershipInput): Promise<void> {
  if ('team' in by) assertCan(ctx.actor, 'accounts.organisations.manage')
  const { rank } = parseInput(ChangeMembershipInput, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockOrganisation(tx, id)
    const place = await placeOf(tx, row.id, by)
    if (place !== null && place !== 'owner') throw forbidden({ key: 'accounts.organisations.errors.ownersOnly' }, 'Only an owner changes a Membership')
    const target = toAccountId(accountId)
    const current = target ? await rankOf(tx, row.id, target) : null
    if (!target || !current) throw notFound({ key: 'accounts.organisations.errors.memberNotFound' }, 'Member not found')
    if (current === rank) return
    if (current === 'owner' && await ownersOf(tx, row.id) === 1) throw conflict({ key: 'accounts.organisations.errors.lastOwner' }, 'An organisation keeps an owner: make someone else owner first')
    await tx.update(organisationMembers).set({ rank }).where(and(eq(organisationMembers.organisationId, row.id), eq(organisationMembers.accountId, target)))
    await audit(tx, ctx, row.id, by, `Changed a Membership from ${current} to ${rank}`, { account: target, from: current, to: rank })
  })
}

/**
 * Removes a member, or lets an account leave (`accountId` is their own): the team or an owner removes anyone, a manager
 * members only, and anyone may leave. The last owner can't leave or be removed (CONFLICT). FORBIDDEN, NOT_FOUND.
 * Audited. Leaving ends the roles the account had in the organisation (decision 0009 point 25).
 */
export async function removeMember(ctx: ServiceContext, by: OrganisationActor, id: string, accountId: string): Promise<void> {
  if ('team' in by) assertCan(ctx.actor, 'accounts.organisations.manage')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockOrganisation(tx, id)
    const place = await placeOf(tx, row.id, by)
    const target = toAccountId(accountId)
    const current = target ? await rankOf(tx, row.id, target) : null
    if (!target || !current) throw notFound({ key: 'accounts.organisations.errors.memberNotFound' }, 'Member not found')
    const own = 'account' in by && by.account === target
    if (!own && place !== null && !(place === 'owner' || (place === 'manager' && current === 'member'))) {
      throw forbidden({ key: 'accounts.organisations.errors.mayNotRemove' }, place === 'manager' ? 'A manager removes members only' : 'Only owners and managers remove members')
    }
    if (current === 'owner' && await ownersOf(tx, row.id) === 1) throw conflict({ key: 'accounts.organisations.errors.lastOwner' }, 'An organisation keeps an owner: make someone else owner first')
    await leave(tx, row.id, [target])
    await audit(tx, ctx, row.id, by, own ? 'Left an organisation' : 'Removed a member', { account: target, rank: current })
  })
}

/**
 * What deleting an organisation takes with it, by kind: its members and invitations, and what each module keeps for it.
 * The team and owners only.
 * FORBIDDEN, NOT_FOUND.
 */
export async function organisationKept(ctx: ServiceContext, by: OrganisationActor, id: string): Promise<OrganisationKept> {
  if ('team' in by) assertCan(ctx.actor, 'accounts.organisations.read')
  const key = toOrganisationId(id)
  const [row] = key ? await db(ctx).select({ id: organisations.id }).from(organisations).where(eq(organisations.id, key)) : []
  if (!row) throw organisationNotFound()
  ownerOnly(await placeOf(db(ctx), row.id, by))
  const [[members], [invites]] = await Promise.all([
    db(ctx).select({ value: count() }).from(organisationMembers).where(eq(organisationMembers.organisationId, row.id)),
    db(ctx).select({ value: count() }).from(organisationInvites).where(eq(organisationInvites.organisationId, row.id))
  ])
  return { kinds: [
    { key: 'members', label: 'accounts.organisations.kept.members', count: members?.value ?? 0 },
    { key: 'invites', label: 'accounts.organisations.kept.invites', count: invites?.value ?? 0 },
    // What modules keep for it (decision 0009 point 27): it goes with the organisation.
    ...await keptByModules(db(ctx), row.id)
  ] }
}

/**
 * Deletes an organisation for good, with its members and invitations (decision 0009 point 27): the team or an owner.
 * Not to the trash: what it owned is personal data. FORBIDDEN, NOT_FOUND. Audited with what went, without names.
 */
export async function deleteOrganisation(ctx: ServiceContext, by: OrganisationActor, id: string): Promise<void> {
  if ('team' in by) assertCan(ctx.actor, 'accounts.organisations.manage')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockOrganisation(tx, id)
    ownerOnly(await placeOf(tx, row.id, by))
    const [members] = await tx.select({ value: count() }).from(organisationMembers).where(eq(organisationMembers.organisationId, row.id))
    await removeOrganisations(tx, [row.id])
    await audit(tx, ctx, row.id, by, 'Deleted an organisation', { members: members?.value ?? 0 })
  })
}
