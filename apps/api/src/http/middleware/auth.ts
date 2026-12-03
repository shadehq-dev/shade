import { bindPrincipal, resolveApiTokenUse, resolveSession, unauthorized, type ServiceContext } from '@shadestack/core/services'
import type { TokenSurface } from '@shadestack/core/permissions'
import type { Via } from '@shadestack/core/schema'
import type { Context, MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import { requestContext } from '../context.ts'
import { clientIp, PROXY_CLIENT_HEADER, PROXY_SECRET_HEADER, proxiedClientIp } from '../client-ip.ts'
import type { AppEnv } from '../env.ts'
import { allowTeamMember } from './maintenance.ts'
import { log } from '@shadestack/core/services'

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
 * The client IP: the one a static host's proxy vouches for with `SHADE_PROXY_SECRET`
 * (`proxiedClientIp`), else `clientIp`'s: read from the right of `X-Forwarded-For`, past our own proxies. A wrong
 * secret does not refuse the request; it only falls back, with one warning per process.
 */
export function requestMeta(c: Context<AppEnv>): { ip: string | null } {
  const proxied = proxiedClientIp(c.var.runtime.config.SHADE_PROXY_SECRET, c.req.header(PROXY_SECRET_HEADER), c.req.header(PROXY_CLIENT_HEADER))
  if (proxied.verdict === 'refused' && !warnedProxySecret) {
    warnedProxySecret = true
    log.warn('a request carried X-Shade-Proxy-Secret that does not match SHADE_PROXY_SECRET (or SHADE_PROXY_SECRET is not set): its visitor is counted by the connecting address. Set the same secret on SHADE and on the static host.')
  }
  return {
    ip: proxied.ip ?? clientIp(c.req.header('x-forwarded-for'), remoteAddress(c))
  }
}

/** Which credentials an admin route takes: the session cookie only, or an automation token too. */
export interface SessionOptions {
  /**
   * Also take an automation token (`Authorization: Bearer`, decision 0010 point 14) instead of the session: the admin
   * API's routes. Never the routes of a person's own account, signing in, the team and tokens, accounts' accounts,
   * services, or plugin packages and approvals (routes/api.ts), which refuse any `Authorization` header.
   */
  tokens?: boolean
  /**
   * Read the session without extending it, whatever the request says: for what an open screen sends by itself (who else
   * has an entry open: the stream, which can't send `x-shade-background`, and its heartbeat), so an idle tab still ends.
   */
  background?: boolean
}

/**
 * ServiceContext with the actor from the session cookie (may be null — services decide; login accepts it,
 * everything else throws UNAUTHORIZED). Forwards the renewed cookie when Better Auth extended the session.
 *
 * A request with an `Authorization` header is a token's, never a session's (decision 0010 point 14): its cookie is
 * never read. Where `tokens` allows it, the header must be an automation token's (`via: api`), and a request that also
 * sends a cookie is refused, so one request is never both; elsewhere any `Authorization` header is refused (401).
 * The same-origin check (`sameOrigin`) runs before either.
 */
export async function contextFromSession(c: Context<AppEnv>, options: SessionOptions = {}): Promise<ServiceContext> {
  if (c.req.header('authorization') !== undefined) {
    if (!options.tokens) throw unauthorized({ key: 'api.errors.sessionOnly' }, 'This route takes a signed-in session, never a token')
    if (c.req.header('cookie') !== undefined) throw unauthorized({ key: 'api.errors.tokenOrCookie' }, 'Send an automation token or a session cookie, not both')
    return contextFromToken(c, 'admin', 'api')
  }
  const ctx = requestContext(c.var.runtime, 'admin')
  // The admin's background polls read the session without extending it (`x-shade-background: 1`): an idle tab ends.
  const session = await resolveSession(ctx, await c.var.runtime.auth, c.req.raw.headers, { refresh: !options.background && c.req.header('x-shade-background') !== '1' })
  // Read once for the request (decision 0019 point 8.3): a session ended or a role changed meanwhile counts from the next one.
  bindPrincipal(ctx, session.value)
  forwardAuthHeaders(c, session.headers)
  // In maintenance only admins work, and everyone may sign in and out (decision 0004 point 14.3).
  allowTeamMember(ctx, c.req.path)
  return ctx
}

/**
 * ServiceContext for `Authorization: Bearer <token>` on the API `surface` (decision 0010 point 5): a token whose kind
 * serves it (`TOKEN_PRESETS`); throws UNAUTHORIZED without a valid one.
 */
export async function contextFromToken(
  c: Context<AppEnv>,
  surface: TokenSurface,
  via: Via = surface === 'mcp' ? 'mcp' : 'api'
): Promise<ServiceContext> {
  const ctx = requestContext(c.var.runtime, via)
  const match = c.req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)
  const resolved = match?.[1] ? await resolveApiTokenUse(ctx, match[1], surface) : null
  // Read once for the request (decision 0019 point 8.3): a token revoked meanwhile is refused from the next one.
  bindPrincipal(ctx, resolved?.actor ?? null)
  // The call is recorded under the token once it is answered (`recordTokenRequests`).
  if (resolved) c.set('apiTokenId', resolved.tokenId)
  if (!ctx.actor) throw unauthorized({ key: 'api.errors.apiTokenRequired' }, 'A valid API token is required')
  return ctx
}

/**
 * Editors' routes (routes/api.ts): sets `ctx` from the session cookie; the actor may be null (services decide). With
 * `tokens`, an automation token instead (`contextFromSession`).
 */
export function withSession(options: SessionOptions = {}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('ctx', await contextFromSession(c, options))
    await next()
  }
}

/**
 * The content API on the `public` container role (decision 0004 point 3): a read token only. A build token, which also
 * reports builds, and a program's token stay on the `admin` role, as the data API and MCP do. After `withToken('content')`.
 */
export const readTokenOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  assertReadToken(c.var.ctx)
  await next()
}

/** UNAUTHORIZED unless the context's actor is a read token (`readTokenOnly`; the OpenAPI document on the `public` role). */
export function assertReadToken(ctx: ServiceContext): void {
  if (ctx.actor?.token?.kind !== 'read') throw unauthorized({ key: 'api.errors.readTokenRequired' }, 'A read token is required here')
}

/** Token routes (site build read API, MCP): sets `ctx` from the bearer token, else 401. No cookies are read. */
export function withToken(surface: TokenSurface, via?: Via): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('ctx', await contextFromToken(c, surface, via))
    await next()
  }
}
