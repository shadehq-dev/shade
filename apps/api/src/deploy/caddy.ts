import { routesFor, upstreamAddresses, type ProxyRoute, type ProxyUpstream, type ServerDomains, type ServerProfile, type UpstreamAddress } from './routes.ts'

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
/** The admin's stickiness policy with its secret in it, one line `lb_policy cookie shade_admin <secret>` (`shade install` writes it, mode 600, Caddy's own; the Caddyfile imports it, as Caddy reads no secret from a file by itself). */
export const CADDY_LB_COOKIE_FILE = '/etc/caddy/lb-cookie'
/** The cookie that keeps a browser on one admin container while two run. */
export const ADMIN_COOKIE = 'shade_admin'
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
    ...serverTimeouts(),
    tab(1, '}'),
    tab(1, 'log {'),
    tab(2, 'level WARN'),
    tab(1, '}'),
    '}',
    '',
    ...siteBlocks(hosts, upstreamAddresses(profile), true),
    `import ${CADDY_LOCAL_FILE}`,
    ''
  ]
  return lines.join('\n')
}

/** The port the router listens on inside its container: the one Coolify's proxy is told to reach (deploy/compose.yml). */
export const ROUTER_PORT = 8080

/**
 * The Caddyfile of the router in the Coolify template (deploy/compose.yml, service `router`): the same routes and
 * upstream behaviour as `caddyfile`, for an instance whose domain and certificate belong to another proxy (Coolify's
 * Traefik). So: HTTP only, no automatic HTTPS, one site on one port for whatever host arrives (the host is Coolify's to
 * route), no Caddy admin API, no Alt-Svc (HTTP/3 is not ours to offer), and the forwarding proxy's X-Forwarded-*
 * headers trusted when they come from a private address, which is where the proxy reaches the router from: the
 * container network. The router publishes no port, so nothing else reaches it. There is no Caddyfile.local, and no
 * admin cookie stickiness: that needs a domain of the admin's own and a secret, and a template deployment replaces
 * its one admin container rather than running two. The template carries a copy of this file;
 * test/scripts/deploy-template.test.ts keeps them equal.
 */
export function behindProxyCaddyfile(profile: ServerProfile = 'split'): string {
  const hosts = new Map<string, ProxyRoute[]>()
  for (const { route, host } of routesFor({ api: `:${ROUTER_PORT}` })) hosts.set(host, [...hosts.get(host) ?? [], route])
  return [
    '# Written from SHADE\'s routes (apps/api/src/deploy/caddy.ts, behindProxyCaddyfile) for the template\'s router. Do not edit:',
    '# deploy/compose.yml holds a copy, which the deployment template test keeps equal to it.',
    '{',
    tab(1, 'auto_https off'),
    tab(1, 'admin off'),
    tab(1, 'servers {'),
    tab(2, 'trusted_proxies static private_ranges'),
    ...serverTimeouts(),
    tab(1, '}'),
    tab(1, 'log {'),
    tab(2, 'level WARN'),
    tab(1, '}'),
    '}',
    '',
    ...siteBlocks(hosts, upstreamAddresses(profile), false)
  ].join('\n')
}

/** There is no limit on the body here (the API's own MAX_UPLOAD_BYTES is the limit), but a slow upload of 200 MB needs time. */
function serverTimeouts(): string[] {
  return [
    tab(2, 'timeouts {'),
    tab(3, 'read_header 30s'),
    tab(3, 'read_body 600s'),
    tab(3, 'idle 5m'),
    tab(2, '}')
  ]
}

/** One block per host: compression, the "unavailable" answers and each route's upstream. Browsers are told of HTTP/3 only where Caddy terminates TLS. */
function siteBlocks(hosts: Map<string, ProxyRoute[]>, addresses: Record<ProxyUpstream, UpstreamAddress>, tls: boolean): string[] {
  const lines: string[] = []
  for (const [host, routes] of hosts) {
    lines.push(
      `${host} {`,
      tab(1, 'encode zstd gzip'),
      // Browsers learn of HTTP/3 from Alt-Svc, which Caddy fills with its own port (8443): name the published one.
      ...(tls ? [tab(1, 'header Alt-Svc `h3=":443"; ma=2592000`')] : []),
      ...unavailableLines(routes)
    )
    for (const route of routes) {
      lines.push(tab(1, route.pathPrefix ? `handle ${route.pathPrefix}* {` : 'handle {'), ...upstreamLines(route, addresses[route.to]), tab(1, '}'))
    }
    lines.push('}', '')
  }
  return lines
}

/** The "no container answered" texts: SHADE's own starting answer in the API's error shape (the admin's `isServerGone` and the SDK read it), or plain text. */
const STARTING_JSON = '{"error":{"code":"UNAVAILABLE","message":"SHADE is starting up. Try again in a moment.","key":"api.errors.starting"}}'
const STARTING_TEXT = 'Starting, back in a moment.'
const UNANSWERED_JSON = '{"error":{"code":"BAD_GATEWAY","message":"The server didn\'t answer. Check before trying again."}}'
const UNANSWERED_TEXT = 'The server didn\'t answer. Check before trying again.'

/**
 * What a visitor gets when no container of SHADE's answers (a role's only container is starting or restarting), in
 * place of Caddy's bare 502 or 503, on the routes that are SHADE's own: the whole API and admin domains, and the
 * account API on the site's domain; never the operator's site, which says its own. A request that does no harm twice
 * (GET, HEAD, OPTIONS) is told "starting" with `Retry-After`. Any other method may have reached the container before
 * it went (a reset, a container killed mid-request), so it is told only that no answer came, as a 502 without
 * `Retry-After`: the client should check before it sends again. The API's paths get the API's error body, the admin's
 * screens text.
 */
function unavailableLines(routes: ProxyRoute[]): string[] {
  const own = routes.filter(route => route.to !== 'site')
  const scope = routes.some(route => route.to === 'site')
    ? [own.map(route => `path('${route.pathPrefix}*')`).join(' || ')]
    : []
  if (scope.length && !own.every(route => route.pathPrefix)) return []
  const failed = '{err.status_code} in [502, 503]'
  const safe = '{http.request.method} in ["GET", "HEAD", "OPTIONS"]'
  // The admin's own domain serves its screens and its API: the API gets JSON, the screens text.
  const formats: { when: string[], json: boolean }[] = routes[0]!.domain === 'admin'
    ? [{ when: [`path('/api/*')`], json: true }, { when: [], json: false }]
    : [{ when: [], json: true }]
  const lines = [tab(1, 'handle_errors {')]
  formats.forEach(({ when, json }, index) => {
    const clauses = (extra: string[]) => [failed, ...scope.map(clause => `(${clause})`), ...when, ...extra].join(' && ')
    const type = json ? 'application/json' : 'text/plain; charset=utf-8'
    const body = (text: string) => json ? `\`${text}\`` : `"${text}"`
    lines.push(
      tab(2, `@starting${index} expression \`${clauses([safe])}\``),
      tab(2, `handle @starting${index} {`),
      tab(3, 'header Retry-After 5'),
      tab(3, `header Content-Type "${type}"`),
      tab(3, `respond ${body(json ? STARTING_JSON : STARTING_TEXT)} 503`),
      tab(2, '}'),
      tab(2, `@unanswered${index} expression \`${clauses([])}\``),
      tab(2, `handle @unanswered${index} {`),
      tab(3, `header Content-Type "${type}"`),
      tab(3, `respond ${body(json ? UNANSWERED_JSON : UNANSWERED_TEXT)} 502`),
      tab(2, '}')
    )
  })
  lines.push(tab(1, '}'))
  return lines
}

/**
 * SHADE's containers: every container of a role is its own upstream, found through Docker's DNS once a second, so a
 * second one started beside the first (`shade update`) takes requests when it appears and none once it is gone. There
 * is no active check (Caddy runs none for dynamic upstreams). A container that refuses a connection is left out for
 * `fail_duration` and the request goes to another, or waits for one up to `lb_try_duration`: a container opens its port
 * only when ready (SHADE_HEALTH_PORT) and closes it when it has drained, so a refused connection means nothing was
 * sent and is always safe to retry, for every method. A reset on a reused connection is retried for requests that do
 * no harm twice. A 503 is never a reason to leave a container out: the maintenance answer is a 503 from a healthy one.
 * The admin domain's routes (the screens and their API, not the API domain's uploads, content API and MCP, which CDNs
 * and tools cache or send without cookies) keep a browser on one admin while two run, by a cookie keyed with a secret
 * of the server's own (the imported lb-cookie file) so its value says nothing of the container: the new admin's page may ask the old one for a file
 * it lacks, and the admin's API is no contract between versions. Without a domain of its own the admin has no such
 * stickiness. Streams (SSE, sockets) live up to five minutes
 * past a reload of this file.
 */
function upstreamLines({ to: upstream, domain }: ProxyRoute, { host, port }: UpstreamAddress): string[] {
  if (upstream === 'site') return [tab(2, `reverse_proxy http://${host}:${port}`)]
  return [
    tab(2, 'reverse_proxy {'),
    tab(3, `dynamic a ${host} ${port} {`),
    tab(4, 'refresh 1s'),
    tab(3, '}'),
    ...(upstream === 'admin' && domain === 'admin' ? [tab(3, `import ${CADDY_LB_COOKIE_FILE}`)] : []),
    tab(3, 'lb_try_duration 15s'),
    tab(3, 'lb_try_interval 50ms'),
    tab(3, 'lb_retry_match {'),
    tab(4, 'method GET HEAD OPTIONS'),
    tab(3, '}'),
    tab(3, 'fail_duration 1s'),
    tab(3, 'stream_close_delay 5m'),
    tab(2, '}')
  ]
}
