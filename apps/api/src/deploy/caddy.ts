import { PROXY_HEALTH_PATH, routesFor, upstreamUrls, type ProxyRoute, type ProxyUpstream, type ServerDomains, type ServerProfile } from './routes.ts'

/**
 * The proxy's Caddyfile for a server `shade install` set up (/etc/shade/caddy/Caddyfile), written from SHADE's routes
 * (deploy/routes.ts) by `shade install` and again by `shade update`.
 *
 * Caddy reads its routes from this file only: it gets no Docker socket. It never calls home, and its admin API listens
 * on a unix socket inside the container (never on the network). It listens on 8080 and 8443 inside its container as a
 * user without capabilities; the compose file publishes those as 80 and 443 (443 over TCP and UDP, for HTTP/3), the
 * only ports a server publishes. Certificates come from Let's Encrypt (or the ACME server given) over the HTTP
 * challenge, kept in /etc/shade/caddy-data. The operator's own additions go in Caddyfile.local, imported at the end.
 */

/** Where the files are inside Caddy's container (deploy/server/compose.yml mounts them). */
export const CADDY_CONFIG_FILE = '/etc/caddy/Caddyfile'
export const CADDY_LOCAL_FILE = '/etc/caddy/Caddyfile.local'
export const CADDY_DATA_DIR = '/data'
/** The admin API's socket: in a tmpfs of Caddy's container, so no other container reaches it. */
export const CADDY_ADMIN_SOCKET = '/run/caddy/admin.sock'

export const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory'
export const LETS_ENCRYPT_STAGING = 'https://acme-staging-v02.api.letsencrypt.org/directory'

/** The ACME directory's address as the Caddyfile takes it: https, and nothing the file's syntax would read as more. */
export const ACME_SERVER = /^https:\/\/[^\s"'\\{}`$]+$/

export interface CaddySettings {
  /** Where Let's Encrypt writes about the certificates (expiry, problems). */
  email: string
  /** The ACME directory: Let's Encrypt, its staging, or a test server. */
  caServer: string
}

const HEADER = [
  '# Written by SHADE (`shade install`, `shade update`) from its routes (apps/api/src/deploy/routes.ts). Do not edit:',
  '# the next update writes it again. Your own additions go in Caddyfile.local, which is never written.'
]

const tab = (depth: number, line: string) => `${'\t'.repeat(depth)}${line}`

/** SHADE's Caddyfile for an instance with these domains. */
export function caddyfile({ email, caServer }: CaddySettings, domains: ServerDomains, profile: ServerProfile): string {
  const urls = upstreamUrls(profile)
  const hosts = new Map<string, ProxyRoute[]>()
  for (const { route, host } of routesFor(domains)) hosts.set(host, [...hosts.get(host) ?? [], route])
  const lines = [
    ...HEADER,
    '{',
    tab(1, `email ${email}`),
    tab(1, `acme_ca ${caServer}`),
    tab(1, `storage file_system ${CADDY_DATA_DIR}`),
    tab(1, `admin unix/${CADDY_ADMIN_SOCKET}`),
    // Inside the container the ports deploy/server/compose.yml publishes as 80 and 443.
    tab(1, 'http_port 8080'),
    tab(1, 'https_port 8443'),
    tab(1, 'servers {'),
    // A client's X-Forwarded-* headers are never trusted: no `trusted_proxies`, so Caddy replaces them with what it saw.
    // There is no limit on the body here (the API's own MAX_UPLOAD_BYTES is the limit), but a slow upload of 200 MB needs time.
    tab(2, 'timeouts {'),
    tab(3, 'read_header 30s'),
    tab(3, 'read_body 600s'),
    tab(3, 'idle 5m'),
    tab(2, '}'),
    tab(1, '}'),
    tab(1, 'log {'),
    tab(2, 'level WARN'),
    tab(1, '}'),
    '}',
    ''
  ]
  for (const [host, routes] of hosts) {
    lines.push(
      `${host} {`,
      tab(1, 'encode zstd gzip'),
      // Browsers learn of HTTP/3 from Alt-Svc, which Caddy fills with its own port (8443): name the published one.
      tab(1, 'header Alt-Svc `h3=":443"; ma=2592000`')
    )
    for (const route of routes) {
      lines.push(tab(1, route.pathPrefix ? `handle ${route.pathPrefix}* {` : 'handle {'), ...upstreamLines(route.to, urls[route.to]), tab(1, '}'))
    }
    lines.push('}', '')
  }
  lines.push(`import ${CADDY_LOCAL_FILE}`, '')
  return lines.join('\n')
}

/** SHADE's containers are checked on their readiness answer, so one that is starting or stopping gets no requests. */
function upstreamLines(upstream: ProxyUpstream, url: string): string[] {
  if (upstream === 'site') return [tab(2, `reverse_proxy ${url}`)]
  return [
    tab(2, `reverse_proxy ${url} {`),
    tab(3, `health_uri ${PROXY_HEALTH_PATH}`),
    tab(3, 'health_interval 10s'),
    tab(3, 'health_timeout 3s'),
    tab(2, '}')
  ]
}
