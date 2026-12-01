import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { docsCheckout } from '../../../../scripts/doc-links.mjs'
import { createApp } from '../../src/bootstrap/app.ts'
import { openApiJson } from '../../src/console/openapi.ts'
import { PROXY_HEALTH_PATH, PROXY_ROUTES, routesFor, upstreamUrls, type ProxyUpstream } from '../../src/deploy/routes.ts'
import { caddyfile, ACME_SERVER, LETS_ENCRYPT } from '../../src/deploy/caddy.ts'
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

  it.each(['admin', 'public'] as const)('checks the %s container on its readiness answer, which it serves', async (role) => {
    expect((await app(role).request(PROXY_HEALTH_PATH)).status).not.toBe(404)
    expect(caddyfile(SETTINGS, EXAMPLE, 'split')).toContain(`health_uri ${PROXY_HEALTH_PATH}`)
  })

  it('leaves out the routes of a domain the instance does not have, and sends the small profile to its one container', () => {
    expect(routesFor({ api: 'api.example.com' }).map(({ route }) => route.name)).toEqual(['account-api', 'api'])
    const small = caddyfile(SETTINGS, { api: 'api.example.com' }, 'small')
    expect(small).toContain(`reverse_proxy ${upstreamUrls('small').admin}`)
    expect(small).not.toContain('http://admin:4000')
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
