import {
  confirmUserAddress,
  deleteUser,
  getUserAccountSettings,
  giveUserRole,
  handleUserAuth,
  isUserAccountsOn,
  listUserRoleOptions,
  listUserMemberships,
  listUsers,
  resendUserConfirmation,
  sendUserPasswordLink,
  signOutUser,
  takeUserRole,
  updateUser,
  updateUserAccountSettings,
  USER_AUTH_PATH
} from '@shadestack/core/services'
import { ConfirmUserAddressInput, GiveUserRoleInput, UpdateUserInput, UserAccountSettings, UserListQuery } from '@shadestack/core/schema'
import * as z from 'zod'
import type { Ctx } from '../env'
import { body, param, query } from '../input'
import { forwardAuthHeaders } from '../middleware/auth'
import { applyRateLimit } from '../middleware/protection'

/** Switching user accounts on, the users, deleting one (routes/api.ts: /api/users; decision 0006). */
export const settings = async (c: Ctx) => c.json(await getUserAccountSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateUserAccountSettings(c.var.ctx, await body(c, UserAccountSettings)))
export const index = async (c: Ctx) => c.json(await listUsers(c.var.ctx, query(c, UserListQuery)))
// Helping a user: a typo in the name, the confirmation email again, a link to choose a password, signing out
// everywhere. Never confirming an address by hand (decision 0006).
export const update = async (c: Ctx) => c.json(await updateUser(c.var.ctx, param(c, 'id'), await body(c, UpdateUserInput)))

export async function resendConfirmation(c: Ctx) {
  const { runtime } = c.var
  // Better Auth signs the link; it leads back to the site's account page.
  await resendUserConfirmation(c.var.ctx, param(c, 'id'), async (email) => {
    await runtime.userAuth.api.sendVerificationEmail({ body: { email, callbackURL: `${await runtime.siteOrigin()}/account` } })
  })
  return c.body(null, 204)
}

export async function sendPasswordLink(c: Ctx) {
  const { runtime } = c.var
  // Better Auth's reset email; its link leads to the site's account page, and once used confirms the address.
  await sendUserPasswordLink(c.var.ctx, param(c, 'id'), async (email) => {
    await runtime.userAuth.api.requestPasswordReset({ body: { email, redirectTo: `${await runtime.siteOrigin()}/account` } })
  })
  return c.body(null, 204)
}

export const signOut = async (c: Ctx) => c.json(await signOutUser(c.var.ctx, param(c, 'id')))

// User roles (decision 0011): the roles plugins declare, a user's, giving and taking one. `users.roles`.
export const roleOptions = async (c: Ctx) => c.json(await listUserRoleOptions(c.var.ctx))
export const roles = async (c: Ctx) => c.json(await listUserMemberships(c.var.ctx, param(c, 'id')))
export const giveRole = async (c: Ctx) => c.json(await giveUserRole(c.var.ctx, param(c, 'id'), await body(c, GiveUserRoleInput)))
export const takeRole = async (c: Ctx) => c.json(await takeUserRole(c.var.ctx, param(c, 'id'), param(c, 'membership')))

export async function destroy(c: Ctx) {
  await deleteUser(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/**
 * User accounts (routes/visitor.ts; decision 0006): Better Auth's own endpoints, while an admin has switched them
 * on. Rate-limited here, in Postgres for every process, before Better Auth sees the request (decision 0006): each
 * action (sign-in, sign-up, reset …) 10 times a minute per IP (an IPv6 address by its /64), reading the session 120
 * times. On top, per account however many addresses ask (`ACCOUNT_LIMITS`): 20 sign-ins a quarter hour, 3 sign-up and
 * confirmation emails an hour, and 3 reset links an hour of their own. The action is read from the path as a router
 * would match it (repeated slashes as one, any case), so another spelling of `sign-in` never gets a budget of its own.
 * Better Auth's `verify-email` is never reached: confirming an address takes the password too (`confirm` below). Nor
 * is its `GET /reset-password/:token`: the reset email's link is the site's account page with the token in the
 * fragment (`resetLink`), and that redirect would put the token in the site's query string (decision 0006). For the
 * same reason a reset that carries its token in the query string, which Better Auth would accept, is refused.
 */
export async function auth(c: Ctx) {
  const { runtime } = c.var
  if (!await isUserAccountsOn(runtime.db)) return c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404)
  const segment = userAuthAction(c.req.path)
  const action = /^[a-z-]{1,40}$/.test(segment) ? segment : 'other'
  if (action === 'verify-email' || (action === 'reset-password' && c.req.method !== 'POST')) return c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404)
  if (action === 'reset-password' && new URL(c.req.url).searchParams.has('token')) {
    return c.json({ error: { code: 'VALIDATION', message: 'The reset token belongs in the request body' } }, 400)
  }
  const limited = await applyRateLimit(c, c.req.method === 'GET'
    ? { limit: 120, windowMs: 60_000, key: 'ip', name: 'visitor.auth.read' }
    : { limit: 10, windowMs: 60_000, key: 'ip', name: `visitor.auth.${action}`, audit: 'api' })
  if (limited) return limited
  const perAccount = c.req.method === 'POST' ? ACCOUNT_LIMITS[action] : undefined
  if (perAccount) {
    // Read from a copy: Better Auth reads the request itself.
    const email = AccountEmail.safeParse(await c.req.raw.clone().json().catch(() => null)).data?.email
    if (!email) return c.json({ error: { code: 'VALIDATION', message: 'Send an email address' } }, 422)
    const refused = await applyRateLimit(c, { key: { account: email }, audit: 'api', ...perAccount })
    if (refused) return refused
  }
  return handleUserAuth(runtime.userAuth, c.req.raw)
}

/**
 * Budgets per account (decision 0006), on top of the per-IP ones: guessing one user's password from many networks
 * (a /48 holds 65,536 /64s), and flooding one inbox. Higher than one person needs, so their own typos never lock them
 * out. Sign-up and the confirmation again share one email budget; a reset link has its own, so sign-up and resend
 * requests (which anyone can send for any address) never keep the owner from choosing a password.
 */
const ACCOUNT_LIMITS: Record<string, { name: string, limit: number, windowMs: number }> = {
  'sign-in': { name: 'visitor.auth.sign-in-account', limit: 20, windowMs: 15 * 60_000 },
  'sign-up': { name: 'visitor.auth.email-account', limit: 3, windowMs: 60 * 60_000 },
  'send-verification-email': { name: 'visitor.auth.email-account', limit: 3, windowMs: 60 * 60_000 },
  'request-password-reset': { name: 'visitor.auth.reset-account', limit: 3, windowMs: 60 * 60_000 }
}

/** The address a sign-in, sign-up or email request is for, as Better Auth reads it (it lowercases it too). */
const AccountEmail = z.object({ email: z.string().trim().toLowerCase().max(320).pipe(z.email()) })

/** The first segment after the user auth path, with repeated slashes taken as one and in lower case. */
export function userAuthAction(path: string): string {
  return path.slice(USER_AUTH_PATH.length).replace(/\/{2,}/g, '/').split('/')[1]?.toLowerCase() ?? ''
}

/**
 * Confirming an address (routes/visitor.ts: `POST /api/v1/visitor/account/confirm`; decision 0006): the token from the
 * email with the account's password, from the site's account page; signs in. 404 while accounts are off; 403 from
 * another site's page (signing a browser in to someone else's account); rate limited per IP in the route, and here
 * per link (10 a quarter hour, however many addresses ask).
 */
export async function confirm(c: Ctx) {
  const { runtime } = c.var
  if (!await isUserAccountsOn(runtime.db)) return c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404)
  const origin = c.req.header('origin')
  if ((origin && origin !== await runtime.siteOrigin().catch(() => null)) || c.req.header('sec-fetch-site') === 'cross-site') {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Requests from other sites are refused' } }, 403)
  }
  const input = await body(c, ConfirmUserAddressInput)
  // Per link too, however many addresses ask: guessing the password with one token stays slow.
  const limited = await applyRateLimit(c, { key: { account: `confirm:${input.token}` }, name: 'visitor.account.confirm-link', limit: 10, windowMs: 15 * 60_000, audit: 'api' })
  if (limited) return limited
  const result = await confirmUserAddress(runtime.userAuth, runtime.db, input, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  c.header('cache-control', 'no-store')
  return c.json({ ok: true as const })
}
