import { createFrontend, deleteFrontend, listFrontends, updateFrontend } from '@shadestack/core/services'
import { FrontendInput } from '@shadestack/core/schema'
import type { Ctx } from '../env'
import { body, param } from '../input'

/** Frontends besides SHADE's own site (routes/api.ts: /api/frontends; decision 0041). */
export const index = async (c: Ctx) => c.json(await listFrontends(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createFrontend(c.var.ctx, await body(c, FrontendInput)), 201)
export const update = async (c: Ctx) => c.json(await updateFrontend(c.var.ctx, param(c, 'id'), await body(c, FrontendInput)))
export async function destroy(c: Ctx) {
  await deleteFrontend(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
