import { createApiToken, getPinnedPages, setPinnedPages, createTeamMember, describeTeamOidc, listApiTokens, listTokenRequests, listAudit, listAuditActions, listAutomationActions, listGivableRoles, listTeamMembers, revokeApiToken, updateTeamMember, resetTwoFactor, deleteTeamMember, sendInvitation } from '@shadestack/core/services'
import { AuditQuery, SetPinnedPagesInput, CreateApiTokenInput, CreateTeamMemberInput, UpdateTeamMemberInput, TeamListQuery } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

/** The team, API tokens and the audit log (routes/api.ts: /api/team, /api/tokens, /api/audit). */
export const index = async (c: Ctx) => c.json(await listTeamMembers(c.var.ctx, query(c, TeamListQuery)))
/** The custom roles the caller may give on the Team screen (module roles: a module role's holder only those it manages). */
/** The identity providers set in the environment, read-only (decision 0009 point 10). */
export const signInProviders = async (c: Ctx) => c.json(describeTeamOidc(c.var.ctx, c.var.runtime.config.oidc, (await c.var.runtime.auth).address))
export const givableRoles = async (c: Ctx) => c.json(await listGivableRoles(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createTeamMember(c.var.ctx, await body(c, CreateTeamMemberInput)), 201)
export const update = async (c: Ctx) => c.json(await updateTeamMember(c.var.ctx, param(c, 'id'), await body(c, UpdateTeamMemberInput)))

export async function destroy(c: Ctx) {
  await deleteTeamMember(c.var.ctx, param(c, 'id'))
  return c.json({ ok: true })
}

export const invite = async (c: Ctx) => c.json(await sendInvitation(c.var.ctx, param(c, 'id')))
export const resetTwoFactorFor = async (c: Ctx) => c.json(await resetTwoFactor(c.var.ctx, param(c, 'id')))

export const tokens = async (c: Ctx) => c.json(await listApiTokens(c.var.ctx))
/** A token's recent calls, newest first, a page at a time, of one status class or all (decision 0010 point 14). */
export const tokenRequests = async (c: Ctx) => c.json(await listTokenRequests(c.var.ctx, param(c, 'id'), c.req.query()))
/** The actions the caller may give an automation token (decision 0010 point 14). */
export const automationActions = async (c: Ctx) => c.json(await listAutomationActions(c.var.ctx))
/** Responds with `{ token, raw }`. The raw token is shown once and never retrievable again. */
export const storeToken = async (c: Ctx) => c.json(await createApiToken(c.var.ctx, await body(c, CreateApiTokenInput)), 201)

export async function revokeToken(c: Ctx) {
  await revokeApiToken(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

export const audit = async (c: Ctx) => c.json(await listAudit(c.var.ctx, query(c, AuditQuery)))
export const auditActions = async (c: Ctx) => c.json(await listAuditActions(c.var.ctx))

/** The signed-in team member's pinned admin pages (routes/api.ts: /api/me/pinned-pages). */
export const pinnedPages = async (c: Ctx) => c.json(await getPinnedPages(c.var.ctx))
export const savePinnedPages = async (c: Ctx) => c.json(await setPinnedPages(c.var.ctx, await body(c, SetPinnedPagesInput)))
