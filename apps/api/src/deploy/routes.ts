import { ACCOUNT_API_PREFIX } from '../routes/account.ts'
import { HEALTH_PATH } from '../routes/web.ts'

/**
 * SHADE's routes at the proxy, defined once: which domain and path go to which container. `shade install`
 * and `shade update` write the proxy's Caddyfile from them (deploy/caddy.ts), the docs show the same file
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
  /** A short name for the route. */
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

/** The readiness answer: what `shade update` waits on and `shade doctor` asks through the proxy. */
export const PROXY_HEALTH_PATH = HEALTH_PATH

/** The two compose files `shade install` chooses between: three container roles, or one `all` container. */
export type ServerProfile = 'split' | 'small'

/** Where an upstream answers on the compose network: the name every container of its role has, and the port. */
export interface UpstreamAddress {
  host: string
  port: number
}

/** The upstreams' addresses on the compose network. The site's container is the operator's own (compose.override.yml). */
export function upstreamAddresses(profile: ServerProfile): Record<ProxyUpstream, UpstreamAddress> {
  return profile === 'small'
    ? { admin: { host: 'shade', port: 4000 }, public: { host: 'shade', port: 4000 }, site: { host: 'site', port: 8080 } }
    : { admin: { host: 'admin', port: 4000 }, public: { host: 'public', port: 4000 }, site: { host: 'site', port: 8080 } }
}

/** The upstreams as URLs, for a proxy that takes them whole. */
export function upstreamUrls(profile: ServerProfile): Record<ProxyUpstream, string> {
  const addresses = upstreamAddresses(profile)
  return { admin: `http://${addresses.admin.host}:${addresses.admin.port}`, public: `http://${addresses.public.host}:${addresses.public.port}`, site: `http://${addresses.site.host}:${addresses.site.port}` }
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
