import { ACCOUNT_API_PREFIX } from '../routes/account.ts'
import { HEALTH_PATH } from '../routes/web.ts'

/**
 * SHADE's routes at the proxy, defined once (plan OS1): which domain and path go to which container. `shade install`
 * and `shade update` write the proxy's routes from them (deploy/traefik.ts), the docs show the same file
 * (shade-docs: content/2.run/2.own-server.md), and a native NixOS module may read them later (decision 0005).
 * apps/api/test/deploy/routes.test.ts holds the three together and checks each route against the real app.
 *
 * The domains:
 * - `api`: SHADE_API_URL's host. The team's API, the content API, MCP, uploads and the admin screens go to the admin
 *   container; the account API (`/api/v1/account/*`) to the public one. Never `/api/v1/content` to public here: build tokens
 *   are refused there (deploy/compose.yml's notes).
 * - `admin`: SHADE_ADMIN_URL's host, when the admin has an address of its own: the same admin container.
 * - `site`: the site's domain, when SHADE serves one: the site's container, and its account API to public, so visitors'
 *   sign-in cookies stay on the site's own domain (SHADE_ACCOUNT_URL).
 * The worker gets no route: it serves only its health check.
 */

export type ProxyDomain = 'api' | 'admin' | 'site'
export type ProxyUpstream = 'admin' | 'public' | 'site'

export interface ProxyRoute {
  /** The router's name in the proxy's routes file. */
  name: string
  domain: ProxyDomain
  /** Only the requests under this path; every path of the domain without one. */
  pathPrefix?: string
  to: ProxyUpstream
}

export const PROXY_ROUTES: readonly ProxyRoute[] = [
  { name: 'account-api', domain: 'api', pathPrefix: `${ACCOUNT_API_PREFIX}/`, to: 'public' },
  { name: 'api', domain: 'api', to: 'admin' },
  { name: 'admin', domain: 'admin', to: 'admin' },
  { name: 'site-account-api', domain: 'site', pathPrefix: `${ACCOUNT_API_PREFIX}/`, to: 'public' },
  { name: 'site', domain: 'site', to: 'site' }
]

/** The path the proxy checks each SHADE container on, and `shade update` waits on: the readiness answer. */
export const PROXY_HEALTH_PATH = HEALTH_PATH

/** The two compose files `shade install` chooses between: three container roles, or one `all` container. */
export type ServerProfile = 'split' | 'small'

/** Where each upstream answers on the compose network. The site's container is the operator's own (compose.override.yml). */
export function upstreamUrls(profile: ServerProfile): Record<ProxyUpstream, string> {
  return profile === 'small'
    ? { admin: 'http://shade:4000', public: 'http://shade:4000', site: 'http://site:8080' }
    : { admin: 'http://admin:4000', public: 'http://public:4000', site: 'http://site:8080' }
}

/** The instance's domains: the API's always, the admin's and the site's when they have their own. */
export interface ServerDomains {
  api: string
  admin?: string
  site?: string
}

/** The routes an instance with these domains has: a route for a domain it doesn't have is left out. */
export function routesFor(domains: ServerDomains): { route: ProxyRoute, host: string }[] {
  return PROXY_ROUTES.flatMap((route) => {
    const host = domains[route.domain]
    return host ? [{ route, host }] : []
  })
}
