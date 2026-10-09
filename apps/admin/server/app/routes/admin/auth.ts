import { changePassword, getCurrentUser, signIn, signOut } from '@shadecms/shade/core'
import { ChangePasswordInput, LoginInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import { forwardAuthHeaders } from '../../http/auth'
import type { AppEnv } from '../../http/env'
import { body } from '../../http/input'
import { applyRateLimit } from '../../http/protection'

/**
 * /api/auth and /api/account. Session middleware is applied by the admin app. Sessions and passwords are Better
 * Auth's (runtime.auth); these routes keep the admin's API and add SHADE's rules and audit entries.
 */
export const authRoutes = new Hono<AppEnv>()
  .post('/auth/login', async (c) => {
    const input = await body(c, LoginInput)
    // Ten attempts per IP per quarter hour: enough for typos, too few for guessing. Counted after parsing, so
    // malformed requests are refused without touching the database.
    const limited = await applyRateLimit(c, { name: 'auth.login', key: 'ip', limit: 10, windowMs: 15 * 60_000 })
    if (limited) return limited
    const result = await signIn(c.var.ctx, c.var.runtime.auth, input, c.req.raw.headers)
    forwardAuthHeaders(c, result.headers)
    return c.json(result.value)
  })
  .post('/auth/logout', async (c) => {
    forwardAuthHeaders(c, await signOut(c.var.ctx, c.var.runtime.auth, c.req.raw.headers))
    return c.json({ ok: true })
  })
  .get('/auth/me', async c => c.json(await getCurrentUser(c.var.ctx)))
  .post('/account/password', async (c) => {
    // Changing your own password ends your other sessions; Better Auth issues a fresh one for this browser.
    const issued = await changePassword(c.var.ctx, c.var.runtime.auth, await body(c, ChangePasswordInput), c.req.raw.headers)
    if (issued) forwardAuthHeaders(c, issued)
    return c.json({ ok: true })
  })
