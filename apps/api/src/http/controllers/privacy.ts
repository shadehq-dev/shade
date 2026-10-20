import { erasePersonalData, exportOwnPersonalData, findPersonalData, isVisitorAccountsOn } from '@shadestack/core/services'
import { PersonQuery } from '@shadestack/core/schema'
import { baseContext } from '../context'
import type { Ctx } from '../env'
import { body } from '../input'

/**
 * One person's data, by email address (routes/api.ts: /api/privacy; decision 0019). POST for both, so the address
 * travels in the body and never ends up in a URL or a server log.
 */
export const find = async (c: Ctx) => c.json(await findPersonalData(c.var.ctx, await body(c, PersonQuery)))
export const erase = async (c: Ctx) => c.json(await erasePersonalData(c.var.ctx, await body(c, PersonQuery)))

/** A signed-in visitor's own data, to download from the account page (routes/visitor.ts; GDPR articles 15 and 20). */
export async function ownData(c: Ctx) {
  const { runtime } = c.var
  if (!await isVisitorAccountsOn(runtime.db)) return c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404)
  const session = await runtime.visitorAuth.api.getSession({ headers: c.req.raw.headers })
  const data = await exportOwnPersonalData(baseContext(runtime, 'api'), session?.user ?? null)
  c.header('cache-control', 'no-store')
  return c.json(data)
}
