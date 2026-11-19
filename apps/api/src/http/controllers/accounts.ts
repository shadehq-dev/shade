import {
  confirmAccountAddress,
  deleteOwnAccount,
  deleteAccount,
  forbidden,
  notFound,
  getAccountSettings,
  giveAccountRole,
  isAccountsOn,
  listAccountRoleOptions,
  listAccountRoleGrants,
  listAccounts,
  readAccountSession,
  requestAccountPasswordReset,
  resendAccountConfirmation,
  resetAccountPassword,
  sendAccountConfirmation,
  sendAccountPasswordLink,
  signInAccount,
  signOutAccount,
  signOutAccountSession,
  signUpAccount,
  takeAccountRole,
  teamMemberNames,
  updateAccount,
  updateAccountSettings
} from '@shadestack/core/services'
import { toAccountId, type AccountId, type AccountRoleGrant, ConfirmAccountAddressInput, GiveAccountRoleInput, UpdateAccountInput, AccountSettings, AccountListQuery, AccountNewPasswordInput, AccountPasswordInput, AccountPasswordResetInput, AccountSignInInput, AccountSignUpInput, type AccountSessionView } from '@shadestack/core/schema'
import { LIMITS } from '../limits.ts'
import { fromElsewhere, siteRule } from '../middleware/origin.ts'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'
import { forwardAuthHeaders } from '../middleware/auth.ts'
import { applyRateLimit } from '../middleware/protection.ts'

/** Switching accounts on, the accounts, deleting one (routes/api.ts: /api/accounts; decision 0006). */
export const settings = async (c: Ctx) => c.json(await getAccountSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateAccountSettings(c.var.ctx, await body(c, AccountSettings.partial())))
export const index = async (c: Ctx) => c.json(await listAccounts(c.var.ctx, query(c, AccountListQuery)))
// Helping an account: a typo in the name, the confirmation email again, a link to choose a password, signing out
// everywhere. Never confirming an address by hand (decision 0006).
export const update = async (c: Ctx) => c.json(await updateAccount(c.var.ctx, param(c, 'id'), await body(c, UpdateAccountInput)))

export async function resendConfirmation(c: Ctx) {
  const { runtime } = c.var
  // The link leads back to the site's account page.
  await resendAccountConfirmation(c.var.ctx, param(c, 'id'), async (email) => {
    await sendAccountConfirmation(await runtime.accountAuth, email, await runtime.siteOrigin())
  })
  return c.body(null, 204)
}

export async function sendPasswordLink(c: Ctx) {
  const { runtime } = c.var
  // The reset email; its link leads to the site's account page, and once used confirms the address.
  await sendAccountPasswordLink(c.var.ctx, param(c, 'id'), async (email) => {
    await requestAccountPasswordReset(await runtime.accountAuth, { email }, await runtime.siteOrigin())
  })
  return c.body(null, 204)
}

export const signOut = async (c: Ctx) => c.json(await signOutAccount(c.var.ctx, param(c, 'id')))

// Account roles (decision 0011): the roles plugins declare, an account's, giving and taking one. `accounts.roles`.
export const roleOptions = async (c: Ctx) => c.json(await listAccountRoleOptions(c.var.ctx))
/** The account the route is about: its id from the path, or NOT_FOUND. */
const accountIdOf = (c: Ctx): AccountId => {
  const id = toAccountId(param(c, 'id'))
  if (!id) throw notFound({ key: 'accounts.errors.accountNotFound' }, 'Account not found')
  return id
}

/** The grants with the names of the admins who gave them: the accounts part holds the ids only (decision 0004 point 20.2). */
async function withAdminNames(c: Ctx, grants: AccountRoleGrant[]) {
  const admins = await teamMemberNames(c.var.ctx.db, grants.map(grant => grant.givenBy?.kind === 'admin' ? grant.givenBy.teamMemberId : null))
  return grants.map(grant => grant.givenBy?.kind === 'admin' ? { ...grant, givenBy: { ...grant.givenBy, name: admins.get(grant.givenBy.teamMemberId) ?? null } } : grant)
}
export const roles = async (c: Ctx) => c.json(await withAdminNames(c, await listAccountRoleGrants(c.var.ctx, accountIdOf(c))))
export const giveRole = async (c: Ctx) => c.json(await withAdminNames(c, await giveAccountRole(c.var.ctx, accountIdOf(c), await body(c, GiveAccountRoleInput))))
export const takeRole = async (c: Ctx) => c.json(await withAdminNames(c, await takeAccountRole(c.var.ctx, accountIdOf(c), param(c, 'membership'))))

export async function destroy(c: Ctx) {
  await deleteAccount(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/**
 * Accounts signing up, in and out (routes/account.ts; decision 0006): SHADE's own routes on a fixed list, each calling the
 * accounts part's sign-in (`signInAccount` …), which answers with SHADE's errors. 404 while accounts are off; 403 from another
 * site's page (`siteRule`, in the route). Rate-limited here, in Redis for every container, before anything is read
 * (decision 0006): each action 10 times a minute per IP (an IPv6 address by its /64), reading the session 120 times.
 * On top, per account however many addresses ask (`ACCOUNT_LIMITS`): 20 sign-ins a quarter hour, 3 sign-up emails an
 * hour, and 3 reset links an hour of their own.
 */
async function accountAuthStep(c: Ctx, action: AccountAuthAction): Promise<void> {
  if (!await isAccountsOn(c.var.runtime.db)) throw notFound()
  await applyRateLimit(c, action === 'session' ? LIMITS.accountAuthRead : { ...LIMITS.accountAuthWrite, name: `account.auth.${action}` })
}

/** The account API's sign-in actions, as their rate limits name them (`account.auth.<action>`). */
type AccountAuthAction = 'session' | 'sign-in' | 'sign-up' | 'sign-out' | 'password-reset' | 'password-reset-confirm' | 'delete'

/**
 * Budgets per account (decision 0006), on top of the per-IP ones: guessing one account's password from many networks
 * (a /48 holds 65,536 /64s), and flooding one inbox. Higher than one person needs, so their own typos never lock them
 * out. A reset link has a budget of its own, so sign-up requests (which anyone can send for any address) never keep
 * the owner from choosing a password.
 */
const ACCOUNT_LIMITS = {
  'sign-in': LIMITS.accountSignInAccount,
  'sign-up': LIMITS.accountEmailAccount,
  'password-reset': LIMITS.accountResetAccount
} as const

/** The per-account budget of `action` for `email` (already lowercase). */
const perAccount = (c: Ctx, action: keyof typeof ACCOUNT_LIMITS, email: string) =>
  applyRateLimit(c, { key: { account: email }, audit: 'api', ...ACCOUNT_LIMITS[action] })

/** Who is signed in (`GET /api/v1/account/session`): a confirmed account's name and address, or `{ account: null }`. */
export async function session(c: Ctx) {
  await accountAuthStep(c, 'session')
  const result = await readAccountSession(await c.var.runtime.accountAuth, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  c.header('cache-control', 'no-store')
  return c.json({ account: result.account ? { name: result.account.name, email: result.account.email } : null } satisfies AccountSessionView)
}

/** Signs in (`POST /api/v1/account/sign-in`): answers who, with the session cookie. */
export async function signIn(c: Ctx) {
  await accountAuthStep(c, 'sign-in')
  const input = await body(c, AccountSignInInput)
  await perAccount(c, 'sign-in', input.email)
  const result = await signInAccount(await c.var.runtime.accountAuth, input, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  c.header('cache-control', 'no-store')
  return c.json({ account: { name: result.account.name, email: result.account.email } } satisfies AccountSessionView)
}

/** Signs up (`POST /api/v1/account/sign-up`): the same answer whether the address has an account or not. */
export async function signUp(c: Ctx) {
  const { runtime } = c.var
  await accountAuthStep(c, 'sign-up')
  const input = await body(c, AccountSignUpInput)
  await perAccount(c, 'sign-up', input.email)
  await signUpAccount(await runtime.accountAuth, input, c.req.raw.headers, await runtime.siteOrigin())
  return c.json({ ok: true as const })
}

/** Signs out (`POST /api/v1/account/sign-out`); without a session nothing happens. */
export async function signOutOwn(c: Ctx) {
  await accountAuthStep(c, 'sign-out')
  const result = await signOutAccountSession(await c.var.runtime.accountAuth, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  return c.json({ ok: true as const })
}

/** Asks for a link to choose a password (`POST /api/v1/account/password-reset`): the same answer for any address. */
export async function passwordReset(c: Ctx) {
  const { runtime } = c.var
  await accountAuthStep(c, 'password-reset')
  const input = await body(c, AccountPasswordResetInput)
  await perAccount(c, 'password-reset', input.email)
  await requestAccountPasswordReset(await runtime.accountAuth, input, await runtime.siteOrigin())
  return c.json({ ok: true as const })
}

/** Chooses a new password with the reset email's token (`POST /api/v1/account/password-reset/confirm`). */
export async function confirmPasswordReset(c: Ctx) {
  await accountAuthStep(c, 'password-reset-confirm')
  await resetAccountPassword(await c.var.runtime.accountAuth, await body(c, AccountNewPasswordInput))
  return c.json({ ok: true as const })
}

/** Deletes the signed-in account's own account, with the password (`POST /api/v1/account/delete`). */
export async function deleteOwn(c: Ctx) {
  await accountAuthStep(c, 'delete')
  const result = await deleteOwnAccount(await c.var.runtime.accountAuth, await body(c, AccountPasswordInput), c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  return c.json({ ok: true as const })
}

/**
 * Confirming an address (routes/account.ts: `POST /api/v1/account/confirm`; decision 0006): the token from the
 * email with the account's password, from the site's account page; signs in. 404 while accounts are off; 403 from
 * another site's page (signing a browser in to someone else's account); rate limited per IP in the route, and here
 * per link (10 a quarter hour, however many addresses ask).
 */
export async function confirm(c: Ctx) {
  const { runtime } = c.var
  if (!await isAccountsOn(runtime.db)) throw notFound()
  // The site's rule, as the account routes: from the site's own page, never another site's (`siteRule`).
  if (fromElsewhere(c, await siteRule(c))) throw forbidden({ key: 'api.errors.otherSitesRefused' }, 'Requests from other sites are refused')
  const input = await body(c, ConfirmAccountAddressInput)
  // Per link too, however many addresses ask: guessing the password with one token stays slow.
  await applyRateLimit(c, { ...LIMITS.accountConfirmLink, key: { account: `confirm:${input.token}` } })
  const result = await confirmAccountAddress(await runtime.accountAuth, runtime.db, input, c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  c.header('cache-control', 'no-store')
  return c.json({ ok: true as const })
}
