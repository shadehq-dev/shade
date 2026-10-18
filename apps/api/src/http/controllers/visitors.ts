import {
  deleteVisitor,
  getVisitorAccountSettings,
  isVisitorAccountsOn,
  listVisitors,
  resendVisitorConfirmation,
  signOutVisitor,
  updateVisitor,
  updateVisitorAccountSettings,
  VISITOR_AUTH_PATH
} from '@shadecms/shade/core'
import { UpdateVisitorInput, VisitorAccountSettings, VisitorListQuery } from '@shadecms/shade/schema'
import type { Ctx } from '../env'
import { body, param, query } from '../input'
import { applyRateLimit } from '../middleware/protection'

/** Switching visitor accounts on, the visitors, deleting one (routes/api.ts: /api/visitors; decision 0016). */
export const settings = async (c: Ctx) => c.json(await getVisitorAccountSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateVisitorAccountSettings(c.var.ctx, await body(c, VisitorAccountSettings)))
export const index = async (c: Ctx) => c.json(await listVisitors(c.var.ctx, query(c, VisitorListQuery)))
// Helping a visitor: a typo in the name, confirming by hand, the confirmation email again, signing out everywhere.
export const update = async (c: Ctx) => c.json(await updateVisitor(c.var.ctx, param(c, 'id'), await body(c, UpdateVisitorInput)))

export async function resendConfirmation(c: Ctx) {
  const { runtime } = c.var
  // Better Auth signs the link; it leads back to the site's account page.
  await resendVisitorConfirmation(c.var.ctx, param(c, 'id'), async (email) => {
    await runtime.visitorAuth.api.sendVerificationEmail({ body: { email, callbackURL: `${await runtime.siteOrigin()}/account` } })
  })
  return c.body(null, 204)
}

export const signOut = async (c: Ctx) => c.json(await signOutVisitor(c.var.ctx, param(c, 'id')))

export async function destroy(c: Ctx) {
  await deleteVisitor(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/**
 * Visitor accounts (routes/visitor.ts; decision 0016): Better Auth's own endpoints, while an admin has switched them
 * on. Rate-limited here, in Postgres for every process, before Better Auth sees the request (decision 0069): each
 * action (sign-in, sign-up, reset …) 10 times a minute per IP (an IPv6 address by its /64), reading the session 120
 * times. The action is read from the path as a router would match it (repeated slashes as one, any case), so another
 * spelling of `sign-in` never gets a budget of its own.
 */
export async function auth(c: Ctx) {
  const { runtime } = c.var
  if (!await isVisitorAccountsOn(runtime.db)) return c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404)
  const segment = visitorAuthAction(c.req.path)
  const action = /^[a-z-]{1,40}$/.test(segment) ? segment : 'other'
  const limited = await applyRateLimit(c, c.req.method === 'GET'
    ? { limit: 120, windowMs: 60_000, key: 'ip', name: 'visitor.auth.read' }
    : { limit: 10, windowMs: 60_000, key: 'ip', name: `visitor.auth.${action}`, audit: 'api' })
  if (limited) return limited
  return runtime.visitorAuth.handler(c.req.raw)
}

/** The first segment after the visitor auth path, with repeated slashes taken as one and in lower case. */
export function visitorAuthAction(path: string): string {
  return path.slice(VISITOR_AUTH_PATH.length).replace(/\/{2,}/g, '/').split('/')[1]?.toLowerCase() ?? ''
}
