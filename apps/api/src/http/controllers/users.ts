import { createApiToken, createUser, listApiTokens, listAudit, listAuditActions, listUsers, revokeApiToken, updateUser, resetTwoFactor, deleteUser, sendInvitation } from '@shadestack/core/services'
import { AuditQuery, CreateApiTokenInput, CreateUserInput, UpdateUserInput, UserListQuery } from '@shadestack/core/schema'
import type { Ctx } from '../env'
import { body, param, query } from '../input'

/** Editors, API tokens and the audit log (routes/api.ts: /api/users, /api/tokens, /api/audit). */
export const index = async (c: Ctx) => c.json(await listUsers(c.var.ctx, query(c, UserListQuery)))
export const store = async (c: Ctx) => c.json(await createUser(c.var.ctx, await body(c, CreateUserInput)), 201)
export const update = async (c: Ctx) => c.json(await updateUser(c.var.ctx, param(c, 'id'), await body(c, UpdateUserInput)))

export async function destroy(c: Ctx) {
  await deleteUser(c.var.ctx, param(c, 'id'))
  return c.json({ ok: true })
}

export const invite = async (c: Ctx) => c.json(await sendInvitation(c.var.ctx, param(c, 'id')))
export const resetTwoFactorFor = async (c: Ctx) => c.json(await resetTwoFactor(c.var.ctx, param(c, 'id')))

export const tokens = async (c: Ctx) => c.json(await listApiTokens(c.var.ctx))
/** Responds with `{ token, raw }`. The raw token is shown once and never retrievable again. */
export const storeToken = async (c: Ctx) => c.json(await createApiToken(c.var.ctx, await body(c, CreateApiTokenInput)), 201)

export async function revokeToken(c: Ctx) {
  await revokeApiToken(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

export const audit = async (c: Ctx) => c.json(await listAudit(c.var.ctx, query(c, AuditQuery)))
export const auditActions = async (c: Ctx) => c.json(await listAuditActions(c.var.ctx))
