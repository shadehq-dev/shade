import { disconnectOAuth, finishOAuth, listOAuthAccounts, startOAuth, teamSessionId } from '@shadestack/core/services'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

/*
 * Modules' OAuth2 connections (routes/api.ts: /api/packages/oauth; decision 0002 point 9.9, batch C2): an admin
 * starts one (the provider's address to go to), the provider sends the browser back to the callback, and an admin
 * lists or disconnects accounts. Session only, never a token: the connection is bound to the session that started it.
 */

const StartBody = z.object({ account: z.string().optional(), returnTo: z.string().optional() })
const Callback = z.object({ state: z.string().optional(), code: z.string().optional(), error: z.string().optional() })

const sessionOf = async (c: Ctx) => teamSessionId(await c.var.runtime.auth, c.req.raw.headers)

export const index = async (c: Ctx) => c.json(await listOAuthAccounts(c.var.ctx, param(c, 'plugin')))

/** The provider's authorization address: the admin's browser goes there. */
export async function start(c: Ctx) {
  const input = await body(c, StartBody)
  return c.json(await startOAuth(c.var.ctx, await sessionOf(c), { plugin: param(c, 'plugin'), provider: param(c, 'provider'), ...input }))
}

/** Where the provider sends the browser back; on to the admin page the connection started from. */
export async function callback(c: Ctx) {
  const done = await finishOAuth(c.var.ctx, await sessionOf(c), query(c, Callback))
  return c.redirect(`${done.returnTo}${done.returnTo.includes('?') ? '&' : '?'}oauth=connected`, 302)
}

export async function disconnect(c: Ctx) {
  await disconnectOAuth(c.var.ctx, param(c, 'plugin'), param(c, 'provider'), param(c, 'account'))
  return c.body(null, 204)
}
