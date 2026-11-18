import { erasePersonalData, exportOwnPersonalData, findPersonalData, isUserAccountsOn, notFound, resolveUserSession } from '@shadestack/core/services'
import { PersonQuery } from '@shadestack/core/schema'
import { baseContext } from '../context.ts'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/**
 * One person's data, by email address (routes/api.ts: /api/privacy; decision 0018). POST for both, so the address
 * travels in the body and never ends up in a URL or a server log.
 */
export const find = async (c: Ctx) => c.json(await findPersonalData(c.var.ctx, await body(c, PersonQuery)))
export const erase = async (c: Ctx) => c.json(await erasePersonalData(c.var.ctx, await body(c, PersonQuery)))

/** A user's own data, to download from the account page (routes/user.ts; GDPR articles 15 and 20). */
export async function ownData(c: Ctx) {
  const { runtime } = c.var
  if (!await isUserAccountsOn(runtime.db)) throw notFound()
  const session = await resolveUserSession(await runtime.userAuth, c.req.raw.headers)
  const data = await exportOwnPersonalData(baseContext(runtime, 'api'), session.user)
  c.header('cache-control', 'no-store')
  return c.json(data)
}
