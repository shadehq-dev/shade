import {
  confirmUserAddress,
  deleteOwnUserAccount,
  deleteUser,
  forbidden,
  notFound,
  getUserAccountSettings,
  giveUserRole,
  isUserAccountsOn,
  listUserRoleOptions,
  listUserMemberships,
  listUsers,
  readUserSession,
  requestUserPasswordReset,
  resendUserConfirmation,
  resetUserPassword,
  sendUserConfirmation,
  sendUserPasswordLink,
  signInUser,
  signOutUser,
  signOutUserSession,
  signUpUser,
  takeUserRole,
  updateUser,
  updateUserAccountSettings
} from '@shadestack/core/services'
import { LIMITS } from '../limits.ts'
import { ConfirmUserAddressInput, GiveUserRoleInput, UpdateUserInput, UserAccountSettings, UserListQuery, UserNewPasswordInput, UserPasswordInput, UserPasswordResetInput, UserSignInInput, UserSignUpInput, type UserSessionView } from '@shadestack/core/schema'
import { fromElsewhere, siteRule } from '../middleware/origin.ts'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'
import { forwardAuthHeaders } from '../middleware/auth.ts'
import { applyRateLimit } from '../middleware/protection.ts'

/** Switching user accounts on, the users, deleting one (routes/api.ts: /api/users; decision 0006). */
export const settings = async (c: Ctx) => c.json(await getUserAccountSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateUserAccountSettings(c.var.ctx, await body(c, UserAccountSettings)))
export const index = async (c: Ctx) => c.json(await listUsers(c.var.ctx, query(c, UserListQuery)))
// Helping a user: a typo in the name, the confirmation email again, a link to choose a password, signing out
// everywhere. Never confirming an address by hand (decision 0006).
export const update = async (c: Ctx) => c.json(await updateUser(c.var.ctx, param(c, 'id'), await body(c, UpdateUserInput)))

export async function resendConfirmation(c: Ctx) {
  const { runtime } = c.var
  // The link leads back to the site's account page.
  await resendUserConfirmation(c.var.ctx, param(c, 'id'), async (email) => {
    await sendUserConfirmation(await runtime.userAuth, email, await runtime.siteOrigin())
  })
  return c.body(null, 204)
}

export async function sendPasswordLink(c: Ctx) {
  const { runtime } = c.var
  // The reset email; its link leads to the site's account page, and once used confirms the address.
  await sendUserPasswordLink(c.var.ctx, param(c, 'id'), async (email) => {
    await requestUserPasswordReset(await runtime.userAuth, { email }, await runtime.siteOrigin())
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
 * Users signing up, in and out (routes/user.ts; decision 0006): SHADE's own routes on a fixed list, each calling the
 * users part's sign-in (`signInUser` …), which answers with SHADE's errors. 404 while accounts are off; 403 from another
 * site's page (`siteRule`, in the route). Rate-limited here, in Redis for every container, before anything is read
 * (decision 0006): each action 10 times a minute per IP (an IPv6 address by its /64), reading the session 120 times.
 * On top, per account however many addresses ask (`ACCOUNT_LIMITS`): 20 sign-ins a quarter hour, 3 sign-up emails an
 * hour, and 3 reset links an hour of their own.
 */
async function userAuthStep(c: Ctx, action: UserAuthAction): Promise<void> {
  if (!await isUserAccountsOn(c.var.runtime.db)) throw notFound()
  await applyRateLimit(c, action === 'session' ? LIMITS.userAuthRead : { ...LIMITS.userAuthWrite, name: `user.auth.${action}` })
}

/** The user API's sign-in actions, as their rate limits name them (`user.auth.<action>`). */
type UserAuthAction = 'session' | 'sign-in' | 'sign-up' | 'sign-out' | 'password-reset' | 'password-reset-confirm' | 'delete'

/**
 * Budgets per account (decision 0006), on top of the per-IP ones: guessing one user's password from many networks
 * (a /48 holds 65,536 /64s), and flooding one inbox. Higher than one person needs, so their own typos never lock them
 * out. A reset link has a budget of its own, so sign-up requests (which anyone can send for any address) never keep
 * the owner from choosing a password.
 */
const ACCOUNT_LIMITS = {
  'sign-in': LIMITS.userSignInAccount,
  'sign-up': LIMITS.userEmailAccount,
  'password-reset': LIMITS.userResetAccount
} as const

/** The per-account budget of `action` for `email` (already lowercase). */
const perAccount = (c: Ctx, action: keyof typeof ACCOUNT_LIMITS, email: string) =>
  applyRateLimit(c, { key: { account: email }, audit: 'api', ...ACCOUNT_LIMITS[action] })

/** Who is signed in (`GET /api/v1/user/session`): a confirmed account's name and address, or `{ user: null }`. */
export async function session(c: Ctx) {
  await userAuthStep(c, 'session')
  const result = await readUserSession(await c.var.runtime.userAuth, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  c.header('cache-control', 'no-store')
  return c.json({ user: result.user ? { name: result.user.name, email: result.user.email } : null } satisfies UserSessionView)
}

/** Signs in (`POST /api/v1/user/sign-in`): answers who, with the session cookie. */
export async function signIn(c: Ctx) {
  await userAuthStep(c, 'sign-in')
  const input = await body(c, UserSignInInput)
  await perAccount(c, 'sign-in', input.email)
  const result = await signInUser(await c.var.runtime.userAuth, input, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  c.header('cache-control', 'no-store')
  return c.json({ user: { name: result.user.name, email: result.user.email } } satisfies UserSessionView)
}

/** Signs up (`POST /api/v1/user/sign-up`): the same answer whether the address has an account or not. */
export async function signUp(c: Ctx) {
  const { runtime } = c.var
  await userAuthStep(c, 'sign-up')
  const input = await body(c, UserSignUpInput)
  await perAccount(c, 'sign-up', input.email)
  await signUpUser(await runtime.userAuth, input, c.req.raw.headers, await runtime.siteOrigin())
  return c.json({ ok: true as const })
}

/** Signs out (`POST /api/v1/user/sign-out`); without a session nothing happens. */
export async function signOutOwn(c: Ctx) {
  await userAuthStep(c, 'sign-out')
  const result = await signOutUserSession(await c.var.runtime.userAuth, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  return c.json({ ok: true as const })
}

/** Asks for a link to choose a password (`POST /api/v1/user/password-reset`): the same answer for any address. */
export async function passwordReset(c: Ctx) {
  const { runtime } = c.var
  await userAuthStep(c, 'password-reset')
  const input = await body(c, UserPasswordResetInput)
  await perAccount(c, 'password-reset', input.email)
  await requestUserPasswordReset(await runtime.userAuth, input, await runtime.siteOrigin())
  return c.json({ ok: true as const })
}

/** Chooses a new password with the reset email's token (`POST /api/v1/user/password-reset/confirm`). */
export async function confirmPasswordReset(c: Ctx) {
  await userAuthStep(c, 'password-reset-confirm')
  await resetUserPassword(await c.var.runtime.userAuth, await body(c, UserNewPasswordInput))
  return c.json({ ok: true as const })
}

/** Deletes the signed-in user's own account, with the password (`POST /api/v1/user/account/delete`). */
export async function deleteOwn(c: Ctx) {
  await userAuthStep(c, 'delete')
  const result = await deleteOwnUserAccount(await c.var.runtime.userAuth, await body(c, UserPasswordInput), c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  return c.json({ ok: true as const })
}

/**
 * Confirming an address (routes/user.ts: `POST /api/v1/user/account/confirm`; decision 0006): the token from the
 * email with the account's password, from the site's account page; signs in. 404 while accounts are off; 403 from
 * another site's page (signing a browser in to someone else's account); rate limited per IP in the route, and here
 * per link (10 a quarter hour, however many addresses ask).
 */
export async function confirm(c: Ctx) {
  const { runtime } = c.var
  if (!await isUserAccountsOn(runtime.db)) throw notFound()
  // The site's rule, as the user routes: from the site's own page, never another site's (`siteRule`).
  if (fromElsewhere(c, await siteRule(c))) throw forbidden({ key: 'api.errors.otherSitesRefused' }, 'Requests from other sites are refused')
  const input = await body(c, ConfirmUserAddressInput)
  // Per link too, however many addresses ask: guessing the password with one token stays slow.
  await applyRateLimit(c, { ...LIMITS.userConfirmLink, key: { account: `confirm:${input.token}` } })
  const result = await confirmUserAddress(await runtime.userAuth, runtime.db, input, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  c.header('cache-control', 'no-store')
  return c.json({ ok: true as const })
}
