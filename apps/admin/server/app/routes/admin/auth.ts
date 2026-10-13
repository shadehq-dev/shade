import {
  changePassword,
  confirmEmailChange,
  confirmTwoFactor,
  disableTwoFactor,
  getCurrentUser,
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
} from '@shadecms/shade/core'
import { ChangePasswordInput, ConfirmEmailChangeInput, ForgotPasswordInput, LoginInput, PasswordConfirmInput, RequestEmailChangeInput, ResetPasswordInput, SetOwnLocaleInput, TwoFactorCodeInput, UpdateOwnProfileInput } from '@shadecms/shade/schema'
import { Hono, type Context } from 'hono'
import { forwardAuthHeaders } from '../../http/auth'
import type { AppEnv } from '../../http/env'
import { body } from '../../http/input'
import { applyRateLimit } from '../../http/protection'

/** Ten attempts per IP per quarter hour: enough for typos, too few for guessing. */
const signInLimit = (c: Context<AppEnv>, name: string) => applyRateLimit(c, { name, key: 'ip', limit: 10, windowMs: 15 * 60_000, audit: 'admin' })

/**
 * Better Auth's passkey endpoints that work without a session, i.e. signing in. Each gets the same budget as password
 * sign-in (one passkey sign-in calls both once); the others need a session and are not counted.
 */
const PASSKEY_SIGN_IN_LIMITS: Record<string, string> = {
  '/passkey/generate-authenticate-options': 'auth.passkey-options',
  '/passkey/verify-authentication': 'auth.passkey'
}

/**
 * /api/auth and /api/account. Session middleware is applied by the admin app. Sessions, passwords, two-factor and
 * passkeys are Better Auth's (runtime.auth); these routes keep the admin's API and add SHADE's rules and audit
 * entries. Only the passkey ceremonies reach Better Auth's own endpoints (`/api/auth/passkey/*`), because they run
 * in the browser with its client.
 */
export const authRoutes = new Hono<AppEnv>()
  .post('/auth/login', async (c) => {
    // Counted after parsing, so malformed requests are refused without touching the database.
    const input = await body(c, LoginInput)
    const limited = await signInLimit(c, 'auth.login')
    if (limited) return limited
    const result = await signIn(c.var.ctx, c.var.runtime.auth, input, c.req.raw.headers)
    forwardAuthHeaders(c, result.headers)
    return c.json(result.value)
  })
  .post('/auth/two-factor', async (c) => {
    const input = await body(c, TwoFactorCodeInput)
    const limited = await signInLimit(c, 'auth.two-factor')
    if (limited) return limited
    const result = await verifyTwoFactor(c.var.ctx, c.var.runtime.auth, input, c.req.raw.headers)
    forwardAuthHeaders(c, result.headers)
    return c.json(result.value)
  })
  // Password links (known issue 3.5): public, rate limited like signing in. The answer never says whether an account exists.
  .post('/auth/forgot-password', async (c) => {
    const input = await body(c, ForgotPasswordInput)
    const limited = await signInLimit(c, 'auth.forgot-password')
    if (limited) return limited
    return c.json(await requestPasswordReset(c.var.ctx, input))
  })
  .post('/auth/reset-password', async (c) => {
    const input = await body(c, ResetPasswordInput)
    const limited = await signInLimit(c, 'auth.reset-password')
    if (limited) return limited
    return c.json(await resetPasswordWithLink(c.var.ctx, input))
  })
  // Confirming a new email address (decision 17): public, the link is the proof; rate limited like signing in.
  .post('/auth/confirm-email', async (c) => {
    const input = await body(c, ConfirmEmailChangeInput)
    const limited = await signInLimit(c, 'auth.confirm-email')
    if (limited) return limited
    return c.json(await confirmEmailChange(c.var.ctx, input))
  })
  .post('/auth/logout', async (c) => {
    forwardAuthHeaders(c, await signOut(c.var.ctx, c.var.runtime.auth, c.req.raw.headers))
    return c.json({ ok: true })
  })
  .get('/auth/me', async c => c.json(await getCurrentUser(c.var.ctx)))
  .on(['GET', 'POST'], '/auth/*', async (c, next) => {
    // Better Auth's own endpoints, for the paths the browser needs (passkeys); everything else stays unreachable.
    const path = c.req.path.slice('/api/auth'.length)
    if (!PUBLIC_AUTH_PATHS.some(prefix => path.startsWith(prefix))) return next()
    const limitName = PASSKEY_SIGN_IN_LIMITS[path.replace(/\/+$/, '')]
    if (limitName) {
      const limited = await signInLimit(c, limitName)
      if (limited) return limited
    }
    return c.var.runtime.auth.handler(c.req.raw)
  })
  // The editor's admin language, so emails to them use it (decision 0019).
  .put('/account/locale', async c => c.json(await setOwnLocale(c.var.ctx, await body(c, SetOwnLocaleInput))))
  .patch('/account/profile', async c => c.json(await updateOwnProfile(c.var.ctx, await body(c, UpdateOwnProfileInput))))
  .post('/account/email', async c => c.json(await requestEmailChange(c.var.ctx, await body(c, RequestEmailChangeInput))))
  .post('/account/password', async (c) => {
    // Changing your own password ends your other sessions; Better Auth issues a fresh one for this browser.
    const issued = await changePassword(c.var.ctx, c.var.runtime.auth, await body(c, ChangePasswordInput), c.req.raw.headers)
    if (issued) forwardAuthHeaders(c, issued)
    return c.json({ ok: true })
  })
  .post('/account/two-factor/start', async c =>
    c.json(await startTwoFactor(c.var.ctx, c.var.runtime.auth, await body(c, PasswordConfirmInput), c.req.raw.headers)))
  .post('/account/two-factor/confirm', async (c) => {
    const result = await confirmTwoFactor(c.var.ctx, c.var.runtime.auth, await body(c, TwoFactorCodeInput), c.req.raw.headers)
    forwardAuthHeaders(c, result.headers)
    return c.json(result.value)
  })
  .post('/account/two-factor/disable', async c =>
    c.json(await disableTwoFactor(c.var.ctx, c.var.runtime.auth, await body(c, PasswordConfirmInput), c.req.raw.headers)))
