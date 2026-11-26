import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { docsCheckout } from '../../../../scripts/doc-links.mjs'
import { createApp } from '../../src/bootstrap/app.ts'
import { openApiJson } from '../../src/console/openapi.ts'
import { PROXY_HEALTH_PATH, PROXY_ROUTES, routesFor, upstreamUrls, type ProxyUpstream } from '../../src/deploy/routes.ts'
import { traefikRoutes, traefikStaticConfig } from '../../src/deploy/traefik.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * SHADE's routes at the proxy are defined once (deploy/routes.ts, plan OS1): the routes file `shade install` writes,
 * the docs' example of it and the API's real routes must agree.
 */

const EXAMPLE = { api: 'api.example.com', admin: 'admin.example.com', site: 'www.example.com' }

function app(role: 'admin' | 'public') {
  return createApp(testRuntime({ SHADE_API_ROLE: role }, { redis: memoryRedis() }))
}

/** Which upstream the proxy sends a path on the API's domain to: the first route that matches, as Traefik's longer rule wins. */
function upstreamOf(path: string): ProxyUpstream {
  const routes = routesFor(EXAMPLE).filter(({ route }) => route.domain === 'api')
  const byLength = [...routes].sort((a, b) => (b.route.pathPrefix?.length ?? 0) - (a.route.pathPrefix?.length ?? 0))
  return byLength.find(({ route }) => !route.pathPrefix || path.startsWith(route.pathPrefix))!.route.to
}

/** The Hono pattern of an OpenAPI path: `{slug}` as `:slug`. */
const pattern = (path: string) => path.replace(/\{([^}]+)\}/g, ':$1')

describe('the proxy\'s routes (plan OS1)', () => {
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
    expect(traefikRoutes(EXAMPLE, 'split')).toContain(`path: ${PROXY_HEALTH_PATH}`)
  })

  it('leaves out the routes of a domain the instance does not have, and sends the small profile to its one container', () => {
    expect(routesFor({ api: 'api.example.com' }).map(({ route }) => route.name)).toEqual(['account-api', 'api'])
    const small = traefikRoutes({ api: 'api.example.com' }, 'small')
    expect(small).toContain(`url: ${upstreamUrls('small').admin}`)
    expect(small).not.toContain('http://admin:4000')
    expect(small).not.toContain('www.')
  })

  it('switches the proxy\'s API and dashboard off and keeps it from calling home', () => {
    const config = traefikStaticConfig({ email: 'ops@example.com', caServer: 'https://acme-v02.api.letsencrypt.org/directory' })
    expect(config).not.toMatch(/^api:/m)
    expect(config).not.toMatch(/dashboard|insecure|docker/i)
    expect(config).toContain('checkNewVersion: false')
    expect(config).toContain('sendAnonymousUsage: false')
    // Inside the container the ports deploy/server/compose.yml publishes as 80 and 443.
    expect(config).toContain('address: \':8000\'')
    expect(config).toContain('address: \':8443\'')
    // On both entry points: a header aliasing one Traefik manages is dropped.
    expect(config.match(/aliasHeadersStrategy: delete/g)).toHaveLength(2)
  })

  it('answers over HTTP/3 on the published port, not the container\'s own', () => {
    const config = traefikStaticConfig({ email: 'ops@example.com', caServer: 'https://acme-v02.api.letsencrypt.org/directory' })
    // Only the HTTPS entry point; browsers learn of it from Alt-Svc, which must name 443, not 8443.
    expect(config.match(/^ {4}http3:$/gm)).toHaveLength(1)
    expect(config).toMatch(/^ {2}websecure:\n(?: {4}.*\n)*? {4}http3:\n {6}advertisedPort: 443$/m)
  })

  it.skipIf(!docsCheckout())('is shown in the docs exactly as `shade install` writes it', () => {
    const page = readFileSync(join(docsCheckout()!, 'content', '2.run', '2.own-server.md'), 'utf8')
    const blocks = [...page.matchAll(/```yaml\n([\s\S]*?)```/g)].map(match => match[1]!)
    expect(blocks).toContain(traefikRoutes(EXAMPLE, 'split'))
  })
})
