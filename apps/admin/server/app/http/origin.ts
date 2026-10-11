import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from './env'

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Refuses state-changing requests to the admin's session routes that a browser sends from another site (CSRF,
 * including login CSRF: signing a visitor's browser in to an account on this CMS). The session cookie is
 * SameSite=Lax, which covers signed-in actions; this also covers sign-in itself, which Better Auth's origin check
 * does not reach (`/api/auth/login` and `/api/auth/two-factor` call its API directly).
 * - Refused (403): an `Origin` header that is not the admin's own origin, or `Sec-Fetch-Site: cross-site`.
 * - Allowed: same-origin requests, and requests without either header (scripts and CLI tools, which have no
 *   visitor's cookies to abuse). Safe methods (GET, HEAD, OPTIONS) are never checked.
 * - `except`: path prefixes with their own rules (token routes, the visitor routes with CORS for the site).
 */
export function sameOrigin(options: { origin: string, except?: readonly string[] }): MiddlewareHandler<AppEnv> {
  const allowed = new URL(options.origin).origin
  return async (c, next) => {
    if (!UNSAFE.has(c.req.method) || options.except?.some(prefix => c.req.path === prefix || c.req.path.startsWith(`${prefix}/`))) return next()
    const origin = c.req.header('origin')
    const fetchSite = c.req.header('sec-fetch-site')
    if ((origin && origin !== allowed) || fetchSite === 'cross-site') {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Requests from other sites are refused' } }, 403)
    }
    return next()
  }
}
