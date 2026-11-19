import type { Context, MiddlewareHandler } from 'hono'
import { forbidden } from '@shadestack/core/services'
import type { AppEnv } from '../env.ts'

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** What a route takes from browsers on other sites: one rule, read by `fromElsewhere` (review API 3). */
export interface OriginRule {
  /** The one origin a request may come from: the admin's, or the site's (null while it is unknown: none may). */
  allowed: string | null
  /**
   * A request that changes something must name its origin. Browsers always send `Origin` on such a request, so only
   * scripts and CLI tools leave it out: true for routes a browser calls (the site's), false for the admin's session
   * routes, which scripts call too and which have no visitor's cookies to abuse.
   */
  requireOrigin: boolean
  /**
   * Reads (GET) from another site are refused too (`Sec-Fetch-Site: cross-site`): a cookie that rides along when
   * another site links or redirects to the route must not let it read or do anything. True for the account API.
   */
  refuseCrossSiteReads: boolean
}

/** True when a browser sent this request from another site, by `rule`. */
export function fromElsewhere(c: Context<AppEnv>, rule: OriginRule): boolean {
  const unsafe = UNSAFE.has(c.req.method)
  if (c.req.header('sec-fetch-site') === 'cross-site' && (unsafe || rule.refuseCrossSiteReads)) return true
  if (!unsafe) return false
  const origin = c.req.header('origin')
  if (!origin) return rule.requireOrigin
  return origin !== rule.allowed
}

/**
 * Refuses (through the API's error handler) a request from another site, by the rule `ruleOf` gives, with `refusal`'s
 * error (FORBIDDEN by default).
 */
export function originGuard(ruleOf: (c: Context<AppEnv>) => OriginRule | Promise<OriginRule>, refusal: () => Error = () => forbidden({ key: 'api.errors.otherSitesRefused' }, 'Requests from other sites are refused')): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (fromElsewhere(c, await ruleOf(c))) throw refusal()
    return next()
  }
}

/** The site's rule: its own origin, named on every change, and no reads from other sites either. */
export async function siteRule(c: Context<AppEnv>): Promise<OriginRule> {
  return { allowed: await c.var.runtime.siteOrigin().catch(() => null), requireOrigin: true, refuseCrossSiteReads: true }
}

/**
 * Refuses state-changing requests to the admin's session routes that a browser sends from another site (CSRF,
 * including login CSRF: signing a visitor's browser in to an account on this instance). The session cookie is
 * SameSite=Lax, which covers signed-in actions; this also covers sign-in itself, which Better Auth's origin check
 * does not reach (`/api/auth/login` and `/api/auth/two-factor` call its API directly).
 * - Refused (403): an `Origin` header that is not the admin's own origin, or `Sec-Fetch-Site: cross-site`.
 * - Allowed: same-origin requests, and requests without either header (scripts and CLI tools, which have no
 *   visitor's cookies to abuse). Safe methods (GET, HEAD, OPTIONS) are never checked.
 * Applied by the route groups that take a browser session (routes/api.ts); token routes and the account API have their own
 * rules (`siteRule`).
 */
export function sameOrigin(options: { origin: string }): MiddlewareHandler<AppEnv> {
  const rule: OriginRule = { allowed: new URL(options.origin).origin, requireOrigin: false, refuseCrossSiteReads: false }
  return originGuard(() => rule)
}
