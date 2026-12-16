import {
  changeMembership,
  changeOrganisationRole,
  createMyOrganisation,
  createOrganisation,
  deleteOrganisation,
  getOrganisation,
  inviteToOrganisation,
  isAccountsOn,
  listOrganisations,
  myOrganisation,
  myOrganisations,
  notFound,
  organisationKept,
  organisationRoles,
  organisationsOfAccount,
  removeMember,
  renameOrganisation,
  resolveAccountSession,
  withdrawInvite,
  unauthorized,
  type OrganisationActor,
  type ServiceContext
} from '@shadestack/core/services'
import { ChangeMembershipInput, ChangeOrganisationRoleInput, CreateOrganisationInput, InviteToOrganisationInput, OrganisationListQuery, OrganisationViewQuery, RenameOrganisationInput, TeamCreateOrganisationInput, toAccountId } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { baseContext } from '../context.ts'
import { body, param, query } from '../input.ts'

/*
 * Organisations (decision 0009). The team's: /api/organisations on the admin (routes/api.ts), with the session only.
 * An account's: /api/v1/account/organisations on the account API (routes/account.ts), for the signed-in account, which
 * acts as far as its Membership in each goes.
 */

const TEAM: OrganisationActor = { team: true }

export const index = async (c: Ctx) => c.json(await listOrganisations(c.var.ctx, query(c, OrganisationListQuery)))
export const show = async (c: Ctx) => c.json(await getOrganisation(c.var.ctx, param(c, 'id'), query(c, OrganisationViewQuery)))
export const ofAccount = async (c: Ctx) => c.json(await organisationsOfAccount(c.var.ctx, param(c, 'id')))
export const create = async (c: Ctx) => c.json(await createOrganisation(c.var.ctx, await body(c, TeamCreateOrganisationInput)), 201)
export const kept = async (c: Ctx) => c.json(await organisationKept(c.var.ctx, TEAM, param(c, 'id')))

export async function rename(c: Ctx) {
  await renameOrganisation(c.var.ctx, TEAM, param(c, 'id'), await body(c, RenameOrganisationInput))
  return c.json(await getOrganisation(c.var.ctx, param(c, 'id')))
}
export async function invite(c: Ctx) {
  await inviteToOrganisation(c.var.ctx, TEAM, param(c, 'id'), await body(c, InviteToOrganisationInput))
  return c.json(await getOrganisation(c.var.ctx, param(c, 'id')))
}
export async function withdraw(c: Ctx) {
  await withdrawInvite(c.var.ctx, TEAM, param(c, 'id'), param(c, 'invite'))
  return c.json(await getOrganisation(c.var.ctx, param(c, 'id')))
}
export async function changeMember(c: Ctx) {
  await changeMembership(c.var.ctx, TEAM, param(c, 'id'), param(c, 'account'), await body(c, ChangeMembershipInput))
  return c.json(await getOrganisation(c.var.ctx, param(c, 'id')))
}
export async function removeMemberOf(c: Ctx) {
  await removeMember(c.var.ctx, TEAM, param(c, 'id'), param(c, 'account'))
  return c.json(await getOrganisation(c.var.ctx, param(c, 'id')))
}
export async function destroy(c: Ctx) {
  await deleteOrganisation(c.var.ctx, TEAM, param(c, 'id'))
  return c.body(null, 204)
}

// ─── the signed-in account (the account API) ────────────────────────────────────────────────────

/** The signed-in account and the context it acts in; NOT_FOUND while accounts are off, as the other account routes. */
async function signedIn(c: Ctx) {
  const { runtime } = c.var
  if (!await isAccountsOn(runtime)) throw notFound()
  const session = await resolveAccountSession(await runtime.accountAuth, c.req.raw.headers)
  c.header('cache-control', 'no-store')
  return { ctx: baseContext(runtime, 'api'), account: session.account }
}

/** The signed-in account as an organisation's actor: UNAUTHORIZED without one. */
async function member(c: Ctx) {
  const { ctx, account } = await signedIn(c)
  const id = toAccountId(account?.id)
  if (!account || !id) throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  return { ctx, account, by: { account: id } satisfies OrganisationActor }
}

export async function mine(c: Ctx) {
  const { ctx, account } = await signedIn(c)
  return c.json(await myOrganisations(ctx, account))
}
export async function mineOne(c: Ctx) {
  const { ctx, account } = await signedIn(c)
  return c.json(await myOrganisation(ctx, account, param(c, 'id')))
}
export async function createMine(c: Ctx) {
  const { ctx, account } = await signedIn(c)
  return c.json(await createMyOrganisation(ctx, account, await body(c, CreateOrganisationInput)), 201)
}
export async function keptMine(c: Ctx) {
  const { ctx, by } = await member(c)
  return c.json(await organisationKept(ctx, by, param(c, 'id')))
}

/** Runs one change as the signed-in account, then answers the organisation as they see it now (`answer`), or nothing. */
async function asMember(c: Ctx, change: (ctx: ServiceContext, by: OrganisationActor) => Promise<void>, answer = true) {
  const { ctx, account, by } = await member(c)
  await change(ctx, by)
  if (!answer) return c.body(null, 204)
  return c.json(await myOrganisation(ctx, account, param(c, 'id')))
}

export async function renameMine(c: Ctx) {
  const input = await body(c, RenameOrganisationInput)
  return asMember(c, (ctx, by) => renameOrganisation(ctx, by, param(c, 'id'), input))
}
export async function inviteMine(c: Ctx) {
  const input = await body(c, InviteToOrganisationInput)
  return asMember(c, (ctx, by) => inviteToOrganisation(ctx, by, param(c, 'id'), input))
}
export const withdrawMine = async (c: Ctx) => asMember(c, (ctx, by) => withdrawInvite(ctx, by, param(c, 'id'), param(c, 'invite')))
export async function changeMemberMine(c: Ctx) {
  const input = await body(c, ChangeMembershipInput)
  return asMember(c, (ctx, by) => changeMembership(ctx, by, param(c, 'id'), param(c, 'account'), input))
}
/** Removing a member, or leaving (their own id): leaving answers nothing, they no longer see it. */
export async function removeMemberMine(c: Ctx) {
  const { ctx, account, by } = await member(c)
  await removeMember(ctx, by, param(c, 'id'), param(c, 'account'))
  if (toAccountId(param(c, 'account')) === by.account) return c.body(null, 204)
  return c.json(await myOrganisation(ctx, account, param(c, 'id')))
}
export const deleteMine = async (c: Ctx) => asMember(c, (ctx, by) => deleteOrganisation(ctx, by, param(c, 'id')), false)

/** The roles per organisation an owner or manager may give there, and who has them (decision 0009 point 25). */
export async function rolesMine(c: Ctx) {
  const { ctx, by } = await member(c)
  return c.json(await organisationRoles(ctx, by.account, param(c, 'id')))
}
export async function changeRoleMine(c: Ctx) {
  const input = await body(c, ChangeOrganisationRoleInput)
  const { ctx, by } = await member(c)
  await changeOrganisationRole(ctx, by.account, param(c, 'id'), input)
  return c.json(await organisationRoles(ctx, by.account, param(c, 'id')))
}
