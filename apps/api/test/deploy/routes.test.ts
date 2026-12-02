import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { docsCheckout } from '../../../../scripts/doc-links.mjs'
import { createApp } from '../../src/bootstrap/app.ts'
import { openApiJson } from '../../src/console/openapi.ts'
import { PROXY_HEALTH_PATH, PROXY_ROUTES, routesFor, upstreamAddresses, type ProxyUpstream } from '../../src/deploy/routes.ts'
import { behindProxyCaddyfile, caddyfile, ACME_SERVER, LETS_ENCRYPT, ROUTER_PORT } from '../../src/deploy/caddy.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * SHADE's routes at the proxy are defined once (deploy/routes.ts): the Caddyfile `shade install` writes,
 * the docs' example of it and the API's real routes must agree.
 */

const EXAMPLE = { api: 'api.example.com', admin: 'admin.example.com', site: 'www.example.com' }
const SETTINGS = { email: 'ops@example.com', caServer: LETS_ENCRYPT }

function app(role: 'admin' | 'public') {
  return createApp(testRuntime({ SHADE_API_ROLE: role }, { redis: memoryRedis() }))
}

/** Which upstream the proxy sends a path on the API's domain to: the first route that matches, as the longer path comes first in the Caddyfile. */
function upstreamOf(path: string): ProxyUpstream {
  const routes = routesFor(EXAMPLE).filter(({ route }) => route.domain === 'api')
  const byLength = [...routes].sort((a, b) => (b.route.pathPrefix?.length ?? 0) - (a.route.pathPrefix?.length ?? 0))
  return byLength.find(({ route }) => !route.pathPrefix || path.startsWith(route.pathPrefix))!.route.to
}

/** The Hono pattern of an OpenAPI path: `{slug}` as `:slug`. */
const pattern = (path: string) => path.replace(/\{([^}]+)\}/g, ':$1')

describe('the proxy\'s routes', () => {
  it('sends every operation of the versioned API to a container role that serves it', () => {
    const served = { admin: app('admin').routes, public: app('public').routes }
    const operations = Object.entries((JSON.parse(openApiJson()) as { paths: Record<string, Record<string, unknown>> }).paths)
      .flatMap(([path, methods]) => Object.keys(methods).map(method => ({ method: method.toUpperCase(), path })))
    expect(operations.length).toBeGreaterThan(10)
    const unserved = operations.filter(({ method, path }) => {
      const upstream = upstreamOf(path)
      if (upstream === 'site') return true
      return !served[upstream].some(route => (route.method === method || route.method === 'ALL') && route.path === pattern(path))
    })
    expect(unserved).toEqual([])
  })

  it('sends the account API to the public role, which serves it, and never to the admin, which does not', async () => {
    const user = PROXY_ROUTES.find(route => route.name === 'account-api')!
    expect(user.to).toBe('public')
    const signIn = `${user.pathPrefix}sign-in`
    expect(upstreamOf(signIn)).toBe('public')
    const notFound = (res: Response) => res.status === 404
    expect(notFound(await app('public').request(signIn, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }))).toBe(false)
    expect(notFound(await app('admin').request(signIn, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }))).toBe(true)
    // The site's own domain sends the same path to the same place.
    expect(PROXY_ROUTES.find(route => route.name === 'site-account-api')).toMatchObject({ pathPrefix: user.pathPrefix, to: 'public' })
  })

  it.each(['admin', 'public'] as const)('serves the readiness answer the doctor asks through the proxy on the %s container', async (role) => {
    expect((await app(role).request(PROXY_HEALTH_PATH)).status).not.toBe(404)
  })

  it('finds every container of a role by its name, once a second, and runs no active health check', () => {
    const file = caddyfile(SETTINGS, EXAMPLE, 'split')
    // Four routes: the api's account route (public) and catch-all (admin), the admin domain's (admin), the site's account route (public).
    expect(file.match(/dynamic a admin 4000 \{\n\t+refresh 1s\n\t+\}/g)).toHaveLength(2)
    expect(file.match(/dynamic a public 4000 \{\n\t+refresh 1s\n\t+\}/g)).toHaveLength(2)
    expect(file).not.toMatch(/health_uri|health_interval|unhealthy_status/)
    expect(file).not.toContain('http://admin:4000')
    expect(file).not.toContain('http://public:4000')
  })

  it('retries a refused connection on another container for up to 15 seconds, and a reset only on requests that do no harm twice', () => {
    const file = caddyfile(SETTINGS, EXAMPLE, 'split')
    expect(file.match(/lb_try_duration 15s\n\t+lb_try_interval 50ms\n\t+lb_retry_match \{\n\t+method GET HEAD OPTIONS\n\t+\}\n\t+fail_duration 1s/g)).toHaveLength(4)
  })

  /** The block of one host, up to the next. */
  const block = (file: string, host: string) => file.slice(file.indexOf(`\n${host} {`)).split('\n}\n')[0]!

  it('keeps a browser on one admin with a signed cookie on the admin domain only, never on uploads, the content API or MCP of the API domain', () => {
    const file = caddyfile(SETTINGS, EXAMPLE, 'split')
    expect(file.match(/import \/etc\/caddy\/lb-cookie/g)).toHaveLength(1)
    expect(file).not.toContain('{file.')
    expect(block(file, 'admin.example.com')).toContain('import /etc/caddy/lb-cookie')
    expect(block(file, 'api.example.com')).not.toContain('lb_policy')
    expect(block(file, 'www.example.com')).not.toContain('lb_policy')
    // The secret is in the imported file, never in the Caddyfile (Caddy reads no secret from a file by itself).
    expect(file).not.toContain('lb_policy')
    // With no domain of its own for the admin there is none.
    expect(caddyfile(SETTINGS, { api: 'api.example.com' }, 'split')).not.toContain('lb-cookie')
  })

  it('keeps sockets and streams open for five minutes past a reload of the file', () => {
    expect(caddyfile(SETTINGS, EXAMPLE, 'split').match(/stream_close_delay 5m/g)).toHaveLength(4)
  })

  it('answers when no container does: "starting" with Retry-After to a request that does no harm twice, a plain 502 to any other', () => {
    const file = caddyfile(SETTINGS, EXAMPLE, 'split')
    const api = block(file, 'api.example.com')
    expect(api).toContain('@starting0 expression `{err.status_code} in [502, 503] && {http.request.method} in ["GET", "HEAD", "OPTIONS"]`')
    expect(api).toContain('@unanswered0 expression `{err.status_code} in [502, 503]`')
    const starting = api.slice(api.indexOf('handle @starting0'), api.indexOf('@unanswered0'))
    expect(starting).toContain('header Retry-After 5')
    expect(starting).toContain('respond')
    expect(starting).toContain('503')
    const unanswered = api.slice(api.indexOf('handle @unanswered0'))
    expect(unanswered).not.toContain('Retry-After')
    expect(unanswered).toContain(`The server didn't answer. Check before trying again.`)
    expect(unanswered).toMatch(/ 502\n/)
  })

  it('speaks the API error shape on the API domain and the admin API, text on the admin screens, and nothing on the operator site', () => {
    const file = caddyfile(SETTINGS, EXAMPLE, 'split')
    const key = '"key":"api.errors.starting"'
    expect(block(file, 'api.example.com')).toContain(key)
    expect(block(file, 'api.example.com')).toContain('"code":"BAD_GATEWAY"')
    const admin = block(file, 'admin.example.com')
    expect(admin).toContain(`path('/api/*')`)
    expect(admin.indexOf(key)).toBeLessThan(admin.indexOf('respond "Starting, back in a moment." 503'))
    expect(admin).toContain('respond "Starting, back in a moment." 503')
    // The site's domain: only its account API (SHADE's), so a site container that is down says nothing of "starting".
    const site = block(file, 'www.example.com')
    expect(site).toContain(`(path('/api/v1/account/*'))`)
    expect(site).toContain(key)
    expect(site).not.toContain('Starting, back in a moment.')
    expect(file.split('handle_errors {')).toHaveLength(4)
  })

  it('leaves out the routes of a domain the instance does not have, and sends the small profile to its one container', () => {
    expect(routesFor({ api: 'api.example.com' }).map(({ route }) => route.name)).toEqual(['account-api', 'api'])
    const small = caddyfile(SETTINGS, { api: 'api.example.com' }, 'small')
    expect(upstreamAddresses('small').admin).toEqual({ host: 'shade', port: 4000 })
    expect(small).toContain('dynamic a shade 4000 {')
    expect(small).not.toMatch(/dynamic a (admin|public) /)
    expect(small).not.toContain('www.')
  })

  it('puts a path route before its domain\'s catch-all, so the account API goes to public', () => {
    const file = caddyfile(SETTINGS, EXAMPLE, 'split')
    for (const host of ['api.example.com', 'www.example.com']) {
      const block = file.slice(file.indexOf(`\n${host} {`))
      expect(block.indexOf('handle /api/v1/account/* {'), host).toBeGreaterThan(0)
      expect(block.indexOf('handle /api/v1/account/* {'), host).toBeLessThan(block.indexOf('\thandle {'))
    }
    expect(file).toContain('encode zstd gzip')
  })

  it('keeps Caddy\'s admin API on a socket inside its container, takes no Docker socket and trusts no forwarded header', () => {
    const file = caddyfile(SETTINGS, EXAMPLE, 'split')
    expect(file).toMatch(/^\tadmin unix\/\/run\/caddy\/admin\.sock$/m)
    expect(file.match(/^\tadmin /gm)).toHaveLength(1)
    expect(file).not.toMatch(/docker|trusted_proxies|:2019/i)
    // Inside the container the ports deploy/server/compose.yml publishes as 80 and 443.
    expect(file).toContain('\thttp_port 8080\n\thttps_port 8443\n')
    // A 200 MB upload needs a longer read than a quick request; the API's own MAX_UPLOAD_BYTES is the size limit.
    expect(file).toContain('read_body 600s')
    expect(file).not.toContain('max_size')
  })

  it('tells browsers HTTP/3 is on the published port, 443, not the container\'s own 8443', () => {
    const file = caddyfile(SETTINGS, EXAMPLE, 'split')
    expect(file.split('header Alt-Svc `h3=":443"; ma=2592000`')).toHaveLength(4)
  })

  it('takes the certificates\' account email and ACME server from the settings, keeps them in /data and imports the operator\'s file last', () => {
    const file = caddyfile({ email: 'ops@example.com', caServer: 'https://pebble:14000/dir' }, EXAMPLE, 'split')
    expect(file).toContain('\temail ops@example.com\n\tacme_ca https://pebble:14000/dir\n\tstorage file_system /data\n')
    expect(file.trimEnd().split('\n').at(-1)).toBe('import /etc/caddy/Caddyfile.local')
    expect(file).toMatch(/^# Written by SHADE .* Do not edit/)
  })

  it('refuses an ACME address the Caddyfile could read as more than an address', () => {
    for (const bad of ['http://acme.example.com/dir', 'https://acme.example.com/"dir', 'https://acme.example.com/{env.SECRET}', 'https://acme.example.com/a b', 'https://acme.example.com/a\\b']) expect(ACME_SERVER.test(bad), bad).toBe(false)
    expect(ACME_SERVER.test(LETS_ENCRYPT)).toBe(true)
  })

  it.skipIf(!docsCheckout())('is shown in the docs exactly as `shade install` writes it', () => {
    const page = readFileSync(join(docsCheckout()!, 'content', '2.run', '2.own-server.md'), 'utf8')
    const blocks = [...page.matchAll(/```caddyfile\n([\s\S]*?)```/g)].map(match => match[1]!)
    expect(blocks).toContain(caddyfile(SETTINGS, EXAMPLE, 'split'))
  })
})

describe('the router\'s Caddyfile behind Coolify\'s proxy', () => {
  const file = behindProxyCaddyfile()

  it('listens on one HTTP port for any host, with no certificates, no admin API and no Alt-Svc', () => {
    expect(file).toMatch(/^\tauto_https off$/m)
    expect(file).toMatch(/^\tadmin off$/m)
    // One site, whatever the host; the only other block is the global options.
    expect(file.split('\n').filter(line => /^[^\s#{].* \{$/.test(line))).toEqual([`:${ROUTER_PORT} {`])
    expect(file).not.toMatch(/Alt-Svc|acme|email|https_port|Caddyfile\.local|lb-cookie/)
  })

  it('sends the account API to public and everything else to admin, from the same routes and upstream settings as the own server\'s', () => {
    expect(file.indexOf('handle /api/v1/account/* {')).toBeLessThan(file.indexOf('\thandle {'))
    expect(file).toMatch(/handle \/api\/v1\/account\/\* \{\n\t\treverse_proxy \{\n\t\t\tdynamic a public 4000 \{/)
    expect(file).toMatch(/\thandle \{\n\t\treverse_proxy \{\n\t\t\tdynamic a admin 4000 \{/)
    // The retries and "starting" answers of an update come with them.
    expect(file.match(/lb_retry_match/g)).toHaveLength(2)
    expect(file).toContain('Retry-After 5')
    const own = caddyfile(SETTINGS, { api: 'api.example.com' }, 'split')
    for (const line of own.split('\n').filter(line => /dynamic a |lb_try_duration|fail_duration|stream_close_delay/.test(line))) expect(file).toContain(line)
  })

  it('trusts the forwarding proxy\'s headers from private addresses only, and takes the small profile\'s one container', () => {
    expect(file).toMatch(/trusted_proxies static private_ranges/)
    expect(behindProxyCaddyfile('small')).toMatch(/dynamic a shade 4000/)
  })
})
