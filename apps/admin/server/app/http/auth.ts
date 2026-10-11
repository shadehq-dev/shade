import { resolveApiToken, resolveSession, unauthorized, type ServiceContext } from '@shadecms/shade/core'
import type { ApiTokenScope, Via } from '@shadecms/shade/schema'
import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { getConnInfo } from '@hono/node-server/conninfo'
import { baseContext } from './context'
import type { AppEnv } from './env'

export const SESSION_COOKIE = 'shade_session'

/**
 * Session cookie: httpOnly, SameSite=Lax (blocks cross-site POSTs, i.e. CSRF on the JSON API),
 * Secure when the API is served over https. The admin SPA is served by the same origin, so no CORS.
 */
export function setSessionCookie(c: Context<AppEnv>, token: string, expiresAt: Date): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: c.var.runtime.config.PUBLIC_URL.startsWith('https://'),
    path: '/',
    expires: expiresAt
  })
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
}

/**
 * Client IP and user agent. Behind Coolify's proxy the client IP is the first `x-forwarded-for` entry;
 * only trust it because the API is never exposed without that proxy.
 */
export function requestMeta(c: Context<AppEnv>): { ip: string | null, userAgent: string | null } {
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
  return {
    ip: forwarded || getConnInfo(c).remote.address || null,
    userAgent: c.req.header('user-agent') ?? null
  }
}

/**
 * ServiceContext with the actor from the session cookie (may be null — services decide; login accepts it,
 * everything else throws UNAUTHORIZED). Re-sends the cookie on sliding renewal, clears it when invalid.
 */
export async function contextFromSession(c: Context<AppEnv>): Promise<ServiceContext> {
  const ctx = baseContext(c.var.runtime, 'admin')
  const token = getCookie(c, SESSION_COOKIE)
  if (token) {
    const session = await resolveSession(ctx, token)
    if (session) {
      ctx.actor = session.actor
      if (session.renewed) setSessionCookie(c, token, session.expiresAt)
    } else {
      clearSessionCookie(c)
    }
  }
  return ctx
}

/** ServiceContext for `Authorization: Bearer <token>` with `scope`; throws UNAUTHORIZED without a valid token. */
export async function contextFromToken(
  c: Context<AppEnv>,
  scope: ApiTokenScope,
  via: Via = scope === 'mcp' ? 'mcp' : 'api'
): Promise<ServiceContext> {
  const ctx = baseContext(c.var.runtime, via)
  const match = c.req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)
  if (match?.[1]) ctx.actor = await resolveApiToken(ctx, match[1], scope)
  if (!ctx.actor) throw unauthorized('A valid API token is required')
  return ctx
}

/** Admin routes: sets `ctx` from the session cookie. Skips paths under `except` (token-authenticated groups). */
export function withSession(options: { except?: string[] } = {}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!options.except?.some(prefix => c.req.path.startsWith(prefix))) c.set('ctx', await contextFromSession(c))
    await next()
  }
}

/** Token routes (site build read API, MCP): sets `ctx` from the bearer token, else 401. No cookies are read. */
export function withToken(scope: ApiTokenScope, via?: Via): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('ctx', await contextFromToken(c, scope, via))
    await next()
  }
}
