import { createRedirect, deleteRedirect, listRedirects } from '@shadestack/core/services'
import { CreateRedirectInput, RedirectListQuery } from '@shadestack/core/schema'
import type { Ctx } from '../env'
import { body, param, query } from '../input'

/** The site's redirects (routes/api.ts: /api/redirects; decision 0012). */
export const index = async (c: Ctx) => c.json(await listRedirects(c.var.ctx, query(c, RedirectListQuery)))
export const store = async (c: Ctx) => c.json(await createRedirect(c.var.ctx, await body(c, CreateRedirectInput)), 201)

export async function destroy(c: Ctx) {
  await deleteRedirect(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
