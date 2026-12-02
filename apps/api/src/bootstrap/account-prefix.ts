import type { Hono } from 'hono'
import type { AppEnv } from '../http/env.ts'
import { ACCOUNT_API_PREFIX } from '../routes/account.ts'

/** What the public role answers outside the account API's prefix: the two health checks (exact paths), and security.txt and the API's own documents and read routes (by prefix). */
const OWN_PATHS = new Set(['/health', '/health/live'])
const OWN_PREFIXES = ['/.well-known/', '/api/']

const underPrefix = (path: string) => path === ACCOUNT_API_PREFIX || path.startsWith(`${ACCOUNT_API_PREFIX}/`)

/**
 * The path a request on the public role is routed by: the account API's prefix put back when a proxy took it off
 * (Coolify's "strip prefixes", or Traefik's StripPrefix, with or without an `X-Forwarded-Prefix` header), else the
 * path as it came.
 *
 * Safe on the public role alone, because it serves nothing but the account API (and the paths in `OWN_PATHS` and `OWN_PREFIXES`, which
 * are never changed): whatever a caller sends, whether a forged header or a bare path, the most it can produce is a
 * path under `/api/v1/account`, which this role would serve to that caller anyway. It is never applied where the
 * admin role runs, so it can never reach an admin route.
 */
export function restoredPath(path: string, forwardedPrefix: string | null): string {
  if (underPrefix(path) || path === '/' || OWN_PATHS.has(path) || OWN_PREFIXES.some(prefix => path.startsWith(prefix))) return path
  // A proxy that names the prefix it took off says so; one that says another prefix is not ours to guess at.
  const declared = forwardedPrefix?.trim().replace(/\/+$/, '')
  return declared === undefined || declared === ACCOUNT_API_PREFIX ? `${ACCOUNT_API_PREFIX}${path}` : path
}

/** Makes the public role (and only it) route by `restoredPath`. */
export function restoreAccountPrefix(app: Hono<AppEnv>): void {
  const dispatch = app.fetch
  app.fetch = (request, ...rest) => {
    const url = new URL(request.url)
    const path = restoredPath(url.pathname, request.headers.get('x-forwarded-prefix'))
    if (path === url.pathname) return dispatch(request, ...rest)
    url.pathname = path
    return dispatch(new Request(url, request), ...rest)
  }
}
