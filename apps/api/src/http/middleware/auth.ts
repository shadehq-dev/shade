import { resolveApiToken, resolveSession, unauthorized, type ServiceContext } from '@shadestack/core/services'
import type { ApiTokenKind, Via } from '@shadestack/core/schema'
import type { Context, MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import { baseContext } from '../context'
import { clientIp, PROXY_CLIENT_HEADER, PROXY_SECRET_HEADER, proxiedClientIp } from '../client-ip'
import type { AppEnv } from '../env'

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

/** Said once per process: a request carried a proxy secret this instance does not accept. */
let warnedProxySecret = false

/**
 * Client IP and user agent. The IP is the one a static host's proxy vouches for with `SHADE_PROXY_SECRET`
 * (`proxiedClientIp`), else `clientIp`'s: read from the right of `X-Forwarded-For`, past our own proxies. A wrong
 * secret does not refuse the request; it only falls back, with one warning per process.
 */
export function requestMeta(c: Context<AppEnv>): { ip: string | null, userAgent: string | null } {
  const proxied = proxiedClientIp(c.var.runtime.config.SHADE_PROXY_SECRET, c.req.header(PROXY_SECRET_HEADER), c.req.header(PROXY_CLIENT_HEADER))
  if (proxied.verdict === 'refused' && !warnedProxySecret) {
    warnedProxySecret = true
    console.warn('[proxy] a request carried X-Shade-Proxy-Secret that does not match SHADE_PROXY_SECRET (or SHADE_PROXY_SECRET is not set): its visitor is counted by the connecting address. Set the same secret on SHADE and on the static host.')
  }
  return {
    ip: proxied.ip ?? clientIp(c.req.header('x-forwarded-for'), remoteAddress(c)),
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

/** ServiceContext for `Authorization: Bearer <token>` with `kind`; throws UNAUTHORIZED without a valid token. */
export async function contextFromToken(
  c: Context<AppEnv>,
  kind: ApiTokenKind,
  via: Via = kind === 'mcp' ? 'mcp' : 'api'
): Promise<ServiceContext> {
  const ctx = baseContext(c.var.runtime, via)
  const match = c.req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)
  if (match?.[1]) ctx.actor = await resolveApiToken(ctx, match[1], kind)
  if (!ctx.actor) throw unauthorized({ key: 'api.errors.apiTokenRequired' }, 'A valid API token is required')
  return ctx
}

/** Editors' routes (routes/api.ts): sets `ctx` from the session cookie; the actor may be null (services decide). */
export function withSession(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('ctx', await contextFromSession(c))
    await next()
  }
}

/** Token routes (site build read API, MCP): sets `ctx` from the bearer token, else 401. No cookies are read. */
export function withToken(kind: ApiTokenKind, via?: Via): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('ctx', await contextFromToken(c, kind, via))
    await next()
  }
}
