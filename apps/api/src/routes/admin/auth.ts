import { changePassword, getCurrentUser, login, logout } from '@shadecms/shade/core'
import { ChangePasswordInput, LoginInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { clearSessionCookie, requestMeta, SESSION_COOKIE, setSessionCookie } from '../../http/auth'
import type { AppEnv } from '../../http/env'
import { body } from '../../http/input'

/** /api/auth and /api/account. Session middleware is applied by the admin app. */
export const authRoutes = new Hono<AppEnv>()
  // TODO(08-standalone-api): rateLimit({ name: 'auth.login', key: 'ip', limit: 10, windowMs: 15 * 60_000 })
  .post('/auth/login', async (c) => {
    const result = await login(c.var.ctx, await body(c, LoginInput), requestMeta(c))
    setSessionCookie(c, result.sessionToken, result.expiresAt)
    return c.json(result.user)
  })
  .post('/auth/logout', async (c) => {
    const token = getCookie(c, SESSION_COOKIE)
    if (token) await logout(c.var.ctx, token)
    clearSessionCookie(c)
    return c.json({ ok: true })
  })
  .get('/auth/me', async c => c.json(await getCurrentUser(c.var.ctx)))
  .post('/account/password', async (c) => {
    // Changing your own password revokes all your sessions; the service opens a fresh one for this browser.
    const issued = await changePassword(c.var.ctx, await body(c, ChangePasswordInput), requestMeta(c))
    if (issued) setSessionCookie(c, issued.token, issued.expiresAt)
    return c.json({ ok: true })
  })
