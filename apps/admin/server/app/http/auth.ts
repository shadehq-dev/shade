import { resolveApiToken, resolveSession, unauthorized, type ServiceContext } from '@shadecms/shade/core'
import type { ApiTokenScope, Via } from '@shadecms/shade/schema'
import type { Context, MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import { baseContext } from './context'
import { clientIp } from './client-ip'
import type { AppEnv } from './env'

/**
 * Copies Better Auth's response headers (the session cookie: set, renewed or cleared) onto the response. The cookie
 * is httpOnly, SameSite=Lax (blocks cross-site POSTs, i.e. CSRF on the JSON API) and Secure over https.
 */
export function forwardAuthHeaders(c: Context<AppEnv>, headers: Headers): void {
  for (const cookie of headers.getSetCookie()) c.header('set-cookie', cookie, { append: true })
}

/** The connection's address; unknown outside a Node server (tests that call the app directly). */
function remoteAddress(c: Context<AppEnv>): string | undefined {
  try {
    return getConnInfo(c).remote.address
  } catch {
    return undefined
  }
}

/** Client IP (see `clientIp`: read from the right of `X-Forwarded-For`, past our own proxies) and user agent. */
export function requestMeta(c: Context<AppEnv>): { ip: string | null, userAgent: string | null } {
  return {
    ip: clientIp(c.req.header('x-forwarded-for'), remoteAddress(c)),
    userAgent: c.req.header('user-agent') ?? null
  }
}

/**
 * ServiceContext with the actor from the session cookie (may be null — services decide; login accepts it,
 * everything else throws UNAUTHORIZED). Forwards the renewed cookie when Better Auth extended the session.
 */
export async function contextFromSession(c: Context<AppEnv>): Promise<ServiceContext> {
  const ctx = baseContext(c.var.runtime, 'admin')
  const session = await resolveSession(ctx, c.var.runtime.auth, c.req.raw.headers)
  ctx.actor = session.value
  forwardAuthHeaders(c, session.headers)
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

/**
 * Admin routes: sets `ctx` from the session cookie. Skips paths under `except` (token-authenticated groups), whole
 * segments only: `/api/visitor` skips `/api/visitor/…`, not `/api/visitors`.
 */
export function withSession(options: { except?: string[] } = {}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const path = c.req.path
    if (!options.except?.some(prefix => path === prefix || path.startsWith(`${prefix}/`))) c.set('ctx', await contextFromSession(c))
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
