import { createCustomRole, deleteCustomRole, listAssignableActions, listCustomRoles, updateCustomRole } from '@shadecms/shade/core'
import { CreateCustomRoleInput, UpdateCustomRoleInput } from '@shadecms/shade/schema'
import type { Ctx } from '../env'
import { body, param } from '../input'

/** Custom roles (routes/api.ts: /api/roles; decision 0036). Admins only. */
export const index = async (c: Ctx) => c.json(await listCustomRoles(c.var.ctx))
export const actions = async (c: Ctx) => c.json(await listAssignableActions(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createCustomRole(c.var.ctx, await body(c, CreateCustomRoleInput)), 201)
export const update = async (c: Ctx) => c.json(await updateCustomRole(c.var.ctx, param(c, 'key'), await body(c, UpdateCustomRoleInput)))

export async function destroy(c: Ctx) {
  await deleteCustomRole(c.var.ctx, param(c, 'key'))
  return c.body(null, 204)
}
