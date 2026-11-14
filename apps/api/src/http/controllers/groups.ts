import { createTeamGroup, deleteTeamGroup, listTeamGroups, updateTeamGroup } from '@shadestack/core/services'
import { CreateTeamGroupInput, UpdateTeamGroupInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/** Team groups (routes/api.ts: /api/team/groups; decision 0006 point 17). Admins only. */
export const index = async (c: Ctx) => c.json(await listTeamGroups(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createTeamGroup(c.var.ctx, await body(c, CreateTeamGroupInput)), 201)
export const update = async (c: Ctx) => c.json(await updateTeamGroup(c.var.ctx, param(c, 'id'), await body(c, UpdateTeamGroupInput)))

export async function destroy(c: Ctx) {
  await deleteTeamGroup(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
