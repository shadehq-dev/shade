import {
  changePassword,
  confirmEmailChange,
  confirmTwoFactor,
  disableTwoFactor,
  getCurrentTeamMember,
  PUBLIC_AUTH_PATHS,
  setOwnLocale,
  requestEmailChange,
  requestPasswordReset,
  resetPasswordWithLink,
  signIn,
  signOut,
  startTwoFactor,
  updateOwnProfile,
  verifyTwoFactor
} from '@shadestack/core/services'
import { ChangePasswordInput, ConfirmEmailChangeInput, ForgotPasswordInput, LoginInput, PasswordConfirmInput, RequestEmailChangeInput, ResetPasswordInput, SetOwnLocaleInput, TwoFactorCodeInput, UpdateOwnProfileInput } from '@shadestack/core/schema'
import type { Next } from 'hono'
import type { Ctx } from '../env'
import { body } from '../input'
import { forwardAuthHeaders, requestMeta } from '../middleware/auth'
import { applyRateLimit } from '../middleware/protection'

/** Ten attempts per IP per quarter hour: enough for typos, too few for guessing. */
const signInLimit = (c: Ctx, name: string) => applyRateLimit(c, { name, key: 'ip', limit: 10, windowMs: 15 * 60_000, audit: 'admin' })

/**
 * Per account, however many addresses ask: 20 sign-ins a quarter hour (guessing one editor's password from many
 * addresses) and 3 reset emails an hour (flooding one inbox). Higher than the per-IP budget, so one person's typos never
 * lock their colleague out.
 */
const accountLimit = (c: Ctx, name: string, email: string, limit: number, windowMs: number) =>
  applyRateLimit(c, { name, key: { account: email }, limit, windowMs, audit: 'admin' })

/**
 * Better Auth's passkey endpoints that work without a session, i.e. signing in. Each gets the same budget as password
 * sign-in (one passkey sign-in calls both once); the others need a session and are not counted.
 */
const PASSKEY_SIGN_IN_LIMITS: Record<string, string> = {
  '/passkey/generate-authenticate-options': 'auth.passkey-options',
  '/passkey/verify-authentication': 'auth.passkey'
}

/*
 * Signing in and the editor's own account (routes/api.ts: /api/auth, /api/account). Sessions, passwords, two-factor
 * and passkeys are Better Auth's (runtime.auth); these actions keep the admin's API and add SHADE's rules and audit
 * entries. Only the passkey ceremonies reach Better Auth's own endpoints (`/api/auth/passkey/*`), because they run
 * in the browser with its client. Inputs are parsed before counting, so malformed requests are refused without
 * touching the database.
 */
export async function login(c: Ctx) {
  const input = await body(c, LoginInput)
  const limited = await signInLimit(c, 'auth.login') ?? await accountLimit(c, 'auth.login-account', input.email, 20, 15 * 60_000)
  if (limited) return limited
  // A refusal is audited with the IP hashed (decision 0019).
  const result = await signIn(c.var.ctx, c.var.runtime.auth, input, c.req.raw.headers, { ip: requestMeta(c).ip })
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

export async function twoFactor(c: Ctx) {
  const input = await body(c, TwoFactorCodeInput)
  const limited = await signInLimit(c, 'auth.two-factor')
  if (limited) return limited
  const result = await verifyTwoFactor(c.var.ctx, c.var.runtime.auth, input, c.req.raw.headers, { ip: requestMeta(c).ip })
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

// Password links (known issue 3.5): public, rate limited like signing in. The answer never says whether an account exists.
export async function forgotPassword(c: Ctx) {
  const input = await body(c, ForgotPasswordInput)
  const limited = await signInLimit(c, 'auth.forgot-password') ?? await accountLimit(c, 'auth.forgot-password-account', input.email, 3, 60 * 60_000)
  if (limited) return limited
  // Answered at once and the link sent after: waiting for the mail server would make the answer slower for existing
  // accounts than for unknown addresses, and so tell which addresses have an account.
  void requestPasswordReset(c.var.ctx, input).catch(error => console.error('[auth] password reset request failed', error))
  return c.json({ ok: true as const })
}

export async function resetPassword(c: Ctx) {
  const input = await body(c, ResetPasswordInput)
  const limited = await signInLimit(c, 'auth.reset-password')
  if (limited) return limited
  return c.json(await resetPasswordWithLink(c.var.ctx, input))
}

// Confirming a new email address (decision 17): public, the link is the proof; rate limited like signing in.
export async function confirmEmail(c: Ctx) {
  const input = await body(c, ConfirmEmailChangeInput)
  const limited = await signInLimit(c, 'auth.confirm-email')
  if (limited) return limited
  return c.json(await confirmEmailChange(c.var.ctx, input))
}

export async function logout(c: Ctx) {
  forwardAuthHeaders(c, await signOut(c.var.ctx, c.var.runtime.auth, c.req.raw.headers))
  return c.json({ ok: true })
}

export const me = async (c: Ctx) => c.json(await getCurrentTeamMember(c.var.ctx))

/**
 * Better Auth's own endpoints, for the paths the browser needs (passkeys); everything else stays unreachable. The path
 * is read as a router would match it (repeated slashes as one, any case, no trailing slash), so another spelling of a
 * sign-in endpoint is still counted by SHADE's limit, before Better Auth sees it (decision 0006).
 */
export async function betterAuth(c: Ctx, next: Next) {
  const path = teamAuthPath(c.req.path)
  if (!PUBLIC_AUTH_PATHS.some(prefix => path.startsWith(prefix))) return next()
  const limitName = PASSKEY_SIGN_IN_LIMITS[path.replace(/\/+$/, '')]
  if (limitName) {
    const limited = await signInLimit(c, limitName)
    if (limited) return limited
  }
  return c.var.runtime.auth.handler(c.req.raw)
}

/** The path after `/api/auth`, with repeated slashes taken as one and in lower case. */
export function teamAuthPath(path: string): string {
  return path.slice('/api/auth'.length).replace(/\/{2,}/g, '/').toLowerCase()
}

// The editor's admin language, so emails to them use it (decision 0018).
export const setLocale = async (c: Ctx) => c.json(await setOwnLocale(c.var.ctx, await body(c, SetOwnLocaleInput)))
export const updateProfile = async (c: Ctx) => c.json(await updateOwnProfile(c.var.ctx, await body(c, UpdateOwnProfileInput)))
export const changeEmail = async (c: Ctx) => c.json(await requestEmailChange(c.var.ctx, await body(c, RequestEmailChangeInput)))

export async function updatePassword(c: Ctx) {
  // Changing your own password ends your other sessions; Better Auth issues a fresh one for this browser.
  const issued = await changePassword(c.var.ctx, c.var.runtime.auth, await body(c, ChangePasswordInput), c.req.raw.headers)
  if (issued) forwardAuthHeaders(c, issued)
  return c.json({ ok: true })
}

export const startTwoFactorSetup = async (c: Ctx) =>
  c.json(await startTwoFactor(c.var.ctx, c.var.runtime.auth, await body(c, PasswordConfirmInput), c.req.raw.headers))

export async function confirmTwoFactorSetup(c: Ctx) {
  const result = await confirmTwoFactor(c.var.ctx, c.var.runtime.auth, await body(c, TwoFactorCodeInput), c.req.raw.headers)
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

export const disableTwoFactorSetup = async (c: Ctx) =>
  c.json(await disableTwoFactor(c.var.ctx, c.var.runtime.auth, await body(c, PasswordConfirmInput), c.req.raw.headers))
