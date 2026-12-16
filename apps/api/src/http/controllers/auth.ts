import {
  actingAs,
  allowPasskeyAddition,
  applyConfiguredFlavour,
  assertPasskeyAdditionAllowed,
  changePassword,
  confirmEmailChange,
  confirmTwoFactor,
  createOwner,
  disableTwoFactor,
  getCurrentTeamMember,
  handleTeamAuth,
  log,
  notFound,
  oidcSignInFailed,
  ownerSetupOpen,
  PUBLIC_AUTH_PATHS,
  setOwnLocale,
  requestEmailChange,
  requestPasswordReset,
  resetPasswordWithLink,
  signIn,
  signOut,
  startOidcSignIn,
  startTwoFactor,
  updateOwnProfile,
  verifyTwoFactor
} from '@shadestack/core/services'
import { LIMITS } from '../limits.ts'
import { ChangePasswordInput, ConfirmEmailChangeInput, ForgotPasswordInput, LoginInput, OwnerSetupInput, PasswordConfirmInput, RequestEmailChangeInput, ResetPasswordInput, SetOwnLocaleInput, TwoFactorCodeInput, UpdateOwnProfileInput } from '@shadestack/core/schema'
import type { Next } from 'hono'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'
import { forwardAuthHeaders, requestMeta } from '../middleware/auth.ts'
import { applyRateLimit } from '../middleware/protection.ts'

/** Ten attempts per IP per quarter hour: enough for typos, too few for guessing. */
const signInLimit = (c: Ctx, name: string) => applyRateLimit(c, { ...LIMITS.teamSignIn, name })

/** Per account, however many addresses ask (`LIMITS.teamSignInAccount`, `LIMITS.teamResetAccount`). */
const accountLimit = (c: Ctx, name: string, email: string, budget: { limit: number, windowMs: number }) =>
  applyRateLimit(c, { ...budget, name, key: { account: email }, audit: 'admin' })

/**
 * Better Auth's passkey endpoints that work without a session, i.e. signing in. Each gets the same budget as password
 * sign-in (one passkey sign-in calls both once); the others need a session and are not counted.
 */
const PASSKEY_SIGN_IN_LIMITS: Record<string, string> = {
  '/passkey/generate-authenticate-options': 'auth.passkey-options',
  '/passkey/verify-authentication': 'auth.passkey'
}

/** An identity provider's answer (decision 0009 point 10): counted like a password sign-in, as its start is. */
const OIDC_CALLBACK = '/callback/'

/*
 * Signing in and the editor's own account (routes/api.ts: /api/auth, /api/me). Sessions, passwords, two-factor
 * and passkeys are Better Auth's (runtime.auth); these actions keep the admin's API and add SHADE's rules and audit
 * entries. Only the passkey ceremonies reach Better Auth's own endpoints (`/api/auth/passkey/*`), because they run
 * in the browser with its client. Inputs are parsed before counting, so malformed requests are refused without
 * touching the database.
 */
export async function login(c: Ctx) {
  const input = await body(c, LoginInput)
  await signInLimit(c, 'auth.login')
  await accountLimit(c, 'auth.login-account', input.email, LIMITS.teamSignInAccount)
  // A refusal is audited with the IP hashed (decision 0018).
  const result = await signIn(c.var.ctx, await c.var.runtime.auth, input, c.req.raw.headers, { ip: requestMeta(c).ip })
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

export async function twoFactor(c: Ctx) {
  const input = await body(c, TwoFactorCodeInput)
  await signInLimit(c, 'auth.two-factor')
  const result = await verifyTwoFactor(c.var.ctx, await c.var.runtime.auth, input, c.req.raw.headers, { ip: requestMeta(c).ip })
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

/**
 * The owner's account on a fresh instance (decision 0009 point 2): answered only on the admin's own address (never the
 * API's when the admin has one of its own, and never on the public container role, which has no team routes), and
 * only while no team member exists. Otherwise NOT_FOUND, as if the route did not exist.
 */
async function assertOwnerSetupHere(c: Ctx): Promise<void> {
  const admin = new URL(c.var.runtime.config.adminUrl).host
  if (new URL(c.req.url).host !== admin || !await ownerSetupOpen(c.var.ctx)) throw notFound({ key: 'common.errors.notFound' }, 'Not found')
}

/** Whether the admin shows "Create the owner account" instead of signing in: `{ open: true }`, or NOT_FOUND. */
export async function ownerSetup(c: Ctx) {
  await assertOwnerSetupHere(c)
  return c.json({ open: true })
}

/**
 * Makes the owner with the code from the startup log, then signs them in (they set up two-factor or a passkey next).
 * Limited per IP like signing in; a wrong code is audited as a failed sign-in.
 */
export async function createOwnerAccount(c: Ctx) {
  // Gone first: once the owner exists, nothing about this route answers but 404.
  await assertOwnerSetupHere(c)
  const input = await body(c, OwnerSetupInput)
  await signInLimit(c, 'auth.owner-setup')
  const { ip } = requestMeta(c)
  await createOwner(c.var.ctx, input, { ip })
  const result = await signIn(c.var.ctx, await c.var.runtime.auth, { email: input.email, password: input.password }, c.req.raw.headers, { ip })
  // `SHADE_FLAVOUR` (batch RS6d) makes the first run's choice at the owner's first sign-in, without the screen, never
  // adding sample content; blank means the first-run screen asks. A failure changes nothing and is logged inside.
  if (result.value.twoFactorRequired === false && c.var.runtime.config.flavour) {
    const member = result.value.teamMember
    await applyConfiguredFlavour(actingAs(c.var.ctx, { id: member.id, role: member.role, name: member.name }), { catalogue: c.var.runtime.config.moduleCatalogue, flavour: c.var.runtime.config.flavour })
  }
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

// Password links (known issue 3.5): public, rate limited like signing in. The answer never says whether an account exists.
export async function forgotPassword(c: Ctx) {
  const input = await body(c, ForgotPasswordInput)
  await signInLimit(c, 'auth.forgot-password')
  await accountLimit(c, 'auth.forgot-password-account', input.email, LIMITS.teamResetAccount)
  // Answered at once and the link sent after: waiting for the mail server would make the answer slower for existing
  // accounts than for unknown addresses, and so tell which addresses have an account.
  void requestPasswordReset(c.var.ctx, input).catch(error => log.error('password reset request failed', { error }))
  return c.json({ ok: true as const })
}

export async function resetPassword(c: Ctx) {
  const input = await body(c, ResetPasswordInput)
  await signInLimit(c, 'auth.reset-password')
  return c.json(await resetPasswordWithLink(c.var.ctx, input))
}

// Confirming a new email address (decision 17): public, the link is the proof; rate limited like signing in.
export async function confirmEmail(c: Ctx) {
  const input = await body(c, ConfirmEmailChangeInput)
  await signInLimit(c, 'auth.confirm-email')
  return c.json(await confirmEmailChange(c.var.ctx, input))
}

/**
 * The team's identity providers and whether the team must use them (decision 0009 point 10), for the sign-in page.
 * Public: the operator's environment says it, and the sign-in page shows the buttons before anyone signed in.
 */
export const oidcProviders = (c: Ctx) => {
  const oidc = c.var.runtime.config.oidc
  return c.json({ providers: (oidc?.providers ?? []).map(provider => provider.id), required: oidc?.required ?? false })
}

/** Starts a sign-in through an identity provider: where the browser goes, with the cookie that ties the answer to it. */
export async function startOidc(c: Ctx) {
  await signInLimit(c, 'auth.oidc')
  const result = await startOidcSignIn(c.var.ctx, await c.var.runtime.auth, c.req.param('provider') ?? '', c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

export async function logout(c: Ctx) {
  forwardAuthHeaders(c, await signOut(c.var.ctx, await c.var.runtime.auth, c.req.raw.headers))
  return c.json({ ok: true })
}

export const me = async (c: Ctx) => c.json(await getCurrentTeamMember(c.var.ctx))

/**
 * Better Auth's own endpoints, for the paths the browser needs (passkeys); everything else stays unreachable. The path
 * is read as a router would match it (repeated slashes as one, any case, no trailing slash), so another spelling of a
 * sign-in endpoint is still counted by SHADE's limit, before Better Auth sees it (decision 0009).
 */
export async function betterAuth(c: Ctx, next: Next) {
  const path = teamAuthPath(c.req.path)
  if (!PUBLIC_AUTH_PATHS.some(prefix => path.startsWith(prefix))) return next()
  const endpoint = path.replace(/\/+$/, '')
  const limitName = endpoint.startsWith(OIDC_CALLBACK) ? 'auth.oidc-callback' : PASSKEY_SIGN_IN_LIMITS[endpoint]
  if (limitName) {
    await signInLimit(c, limitName)
  }
  const auth = await c.var.runtime.auth
  // Adding a passkey needs the password first (review F2): a session alone does not start one.
  if (endpoint === '/passkey/generate-register-options') await assertPasskeyAdditionAllowed({ db: c.var.runtime.db }, auth, c.req.raw.headers)
  const response = await handleTeamAuth(auth, c.req.raw)
  // A provider's answer that ends on the sign-in page with `?error=` was refused: audited like a wrong password.
  if (endpoint.startsWith(OIDC_CALLBACK) && isRefusedSignIn(response, c.var.runtime.config.adminUrl)) {
    await oidcSignInFailed(c.var.ctx, { provider: endpoint.slice(OIDC_CALLBACK.length), ip: requestMeta(c).ip })
  }
  return response
}

/** Whether Better Auth's answer to a provider's callback sends the browser back to the sign-in page with an error. */
function isRefusedSignIn(response: Response, adminUrl: string): boolean {
  const location = response.headers.get('location')
  if (!location) return response.status >= 400
  const url = new URL(location, adminUrl)
  return url.pathname === '/login' && url.searchParams.has('error')
}

/** The path after `/api/auth`, with repeated slashes taken as one and in lower case. */
export function teamAuthPath(path: string): string {
  return path.slice('/api/auth'.length).replace(/\/{2,}/g, '/').toLowerCase()
}

// The editor's admin language, so emails to them use it (decision 0017).
export const setLocale = async (c: Ctx) => c.json(await setOwnLocale(c.var.ctx, await body(c, SetOwnLocaleInput)))
export const updateProfile = async (c: Ctx) => c.json(await updateOwnProfile(c.var.ctx, await body(c, UpdateOwnProfileInput)))
export const changeEmail = async (c: Ctx) => c.json(await requestEmailChange(c.var.ctx, await body(c, RequestEmailChangeInput)))

export async function updatePassword(c: Ctx) {
  // Changing your own password ends your other sessions; Better Auth issues a fresh one for this browser.
  const issued = await changePassword(c.var.ctx, await c.var.runtime.auth, await body(c, ChangePasswordInput), c.req.raw.headers)
  if (issued) forwardAuthHeaders(c, issued)
  return c.json({ ok: true })
}

// The password before adding a passkey (review F2): this session may start one for five minutes.
export const allowPasskey = async (c: Ctx) =>
  c.json(await allowPasskeyAddition(c.var.ctx, await c.var.runtime.auth, await body(c, PasswordConfirmInput), c.req.raw.headers))

export const startTwoFactorSetup = async (c: Ctx) =>
  c.json(await startTwoFactor(c.var.ctx, await c.var.runtime.auth, await body(c, PasswordConfirmInput), c.req.raw.headers))

export async function confirmTwoFactorSetup(c: Ctx) {
  const result = await confirmTwoFactor(c.var.ctx, await c.var.runtime.auth, await body(c, TwoFactorCodeInput), c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

export const disableTwoFactorSetup = async (c: Ctx) =>
  c.json(await disableTwoFactor(c.var.ctx, await c.var.runtime.auth, await body(c, PasswordConfirmInput), c.req.raw.headers))
