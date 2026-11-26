import { PROXY_HEALTH_PATH, routesFor, upstreamUrls, type ProxyUpstream, type ServerDomains, type ServerProfile } from './routes.ts'

/**
 * The proxy's two files for a server `shade install` set up (plan OS1): Traefik's static configuration and SHADE's
 * routes, both written into /etc/shade from SHADE's routes (deploy/routes.ts) and written again by `shade update`.
 *
 * Traefik reads its routes from files only (the file provider): it gets no Docker socket. Its API and dashboard are off
 * (no `api` section), it never calls home (no version check, no usage data), and it listens on 8000 and 8443 inside
 * its container as a user without capabilities; the compose file publishes those as 80 and 443 (443 over TCP and UDP,
 * for HTTP/3), the only ports a server publishes. Certificates come from Let's Encrypt over the HTTP challenge, kept in /etc/shade/acme.
 */

/** Where the files are inside Traefik's container (deploy/server/compose.yml mounts them). */
export const TRAEFIK_ROUTES_DIR = '/etc/traefik/routes'
export const TRAEFIK_ACME_STORAGE = '/data/acme.json'
/** The file SHADE's routes are in. Client services' routes would go in a file of their own beside it (docs: the design note). */
export const SHADE_ROUTES_FILE = 'shade.yml'

export const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory'
export const LETS_ENCRYPT_STAGING = 'https://acme-staging-v02.api.letsencrypt.org/directory'

export interface TraefikStatic {
  /** Where Let's Encrypt writes about the certificates (expiry, problems). */
  email: string
  /** The ACME directory: Let's Encrypt, its staging, or a test server. */
  caServer: string
}

const HEADER = [
  '# Written by SHADE (`shade install`, `shade update`) from its routes (apps/api/src/deploy/routes.ts). Do not edit:',
  '# the next update writes it again.'
]

/**
 * A request header whose name aliases one Traefik manages (`X_Forwarded_For`, `X.Forwarded.For`) is dropped, not
 * passed on beside it: a backend that reads the two as one could be handed a spoofed value (Traefik 3.7 warns without it).
 */
const ALIAS_HEADERS = ['      aliasHeadersStrategy: delete']

/** Traefik's static configuration (/etc/shade/traefik.yml). */
export function traefikStaticConfig({ email, caServer }: TraefikStatic): string {
  return [
    ...HEADER,
    'global:',
    '  checkNewVersion: false',
    '  sendAnonymousUsage: false',
    'entryPoints:',
    '  web:',
    '    address: \':8000\'',
    '    http:',
    ...ALIAS_HEADERS,
    '      redirections:',
    '        entryPoint:',
    '          to: \':443\'',
    '          scheme: https',
    '          permanent: true',
    '  websecure:',
    '    address: \':8443\'',
    '    http:',
    ...ALIAS_HEADERS,
    // HTTP/3 over UDP beside HTTP/2 over TCP, on the same port. Browsers learn of it from the Alt-Svc header, which
    // must name the published port (443), not the container's own; a browser that cannot reach UDP stays on HTTP/2.
    '    http3:',
    '      advertisedPort: 443',
    // Traefik 3 stops reading a request after 60 seconds: too short for a 200 MB upload to the media library.
    '    transport:',
    '      respondingTimeouts:',
    '        readTimeout: 600s',
    'providers:',
    '  file:',
    `    directory: ${TRAEFIK_ROUTES_DIR}`,
    '    watch: true',
    'certificatesResolvers:',
    '  letsencrypt:',
    '    acme:',
    `      email: ${JSON.stringify(email)}`,
    `      storage: ${TRAEFIK_ACME_STORAGE}`,
    `      caServer: ${JSON.stringify(caServer)}`,
    '      httpChallenge:',
    '        entryPoint: web',
    'log:',
    '  level: WARN',
    ''
  ].join('\n')
}

/** SHADE's routes for Traefik (/etc/shade/routes/shade.yml), for an instance with these domains. */
export function traefikRoutes(domains: ServerDomains, profile: ServerProfile): string {
  const routes = routesFor(domains)
  const urls = upstreamUrls(profile)
  const used = [...new Set(routes.map(({ route }) => route.to))]
  const lines = [...HEADER, 'http:', '  routers:']
  for (const { route, host } of routes) {
    const rule = route.pathPrefix ? `Host(\`${host}\`) && PathPrefix(\`${route.pathPrefix}\`)` : `Host(\`${host}\`)`
    lines.push(
      `    ${route.name}:`,
      `      rule: ${JSON.stringify(rule)}`,
      `      service: ${route.to}`,
      '      entryPoints: [websecure]',
      '      tls:',
      '        certResolver: letsencrypt'
    )
  }
  lines.push('  services:')
  for (const upstream of used) lines.push(...serviceLines(upstream, urls[upstream]))
  lines.push('')
  return lines.join('\n')
}

/** SHADE's containers are checked on their readiness answer, so one that is starting or stopping gets no requests. */
function serviceLines(upstream: ProxyUpstream, url: string): string[] {
  const lines = [`    ${upstream}:`, '      loadBalancer:', '        servers:', `          - url: ${url}`]
  if (upstream !== 'site') lines.push('        healthCheck:', `          path: ${PROXY_HEALTH_PATH}`, '          interval: 10s', '          timeout: 3s')
  return lines
}
