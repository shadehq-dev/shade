import type { LoadedModules, ModuleRoute } from '@shadestack/core/installed'
import { untrustedModuleOf, type SandboxRouteRequest } from '@shadestack/core/services'
import { beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import { API_ANSWER_CSP, moduleCacheControl, SVG_ANSWER_CSP } from '../../src/http/module-answers.ts'
import { memoryRedis } from '../testing/redis.ts'
import { roleRuntime } from '../testing/runtime.ts'

// postgres.js connects lazily: a public module route touches no database. Rate limits count in memory, and the origins
// the account routes' CORS reads are given: nothing waits on the closed port (on Windows a refused connection takes seconds,
// and a request after one waited behind it, past the test's timeout).
function app(routes: Record<string, ModuleRoute>, role: 'public' | 'all' = 'public') {
  const runtime = roleRuntime(role, { redis: memoryRedis() })
  const loaded = { plugins: [], schedules: [], routes: new Map(Object.entries(routes).map(([key, route]) => [key, { plugin: 'probe', route }])) }
  return createApp(Object.assign(runtime, { plugins: async () => loaded as unknown as LoadedModules, siteOrigin: async () => 'https://www.example.test', frontendOrigins: async () => [] }))
}

// A session route makes the team's Better Auth, imported with its first instance (core's auth-loader.ts): about two
// seconds alone, past the first such case's 5 under load. Once, here, with the time an import that slow needs while
// other checks run.
beforeAll(async () => {
  await roleRuntime('all', { redis: memoryRedis() }).auth
}, 30_000)

describe('plugins’ visitor routes', () => {
  const script = (): Promise<Response> => Promise.resolve(new Response('console.log(1)', { headers: { 'content-type': 'text/javascript' } }))

  it('may be loaded by other sites when the route says so, and stay same-origin otherwise (decision 0013)', async () => {
    const api = app({
      'GET /probe/script.js': { method: 'GET', path: '/script.js', auth: 'public', crossOrigin: true, handler: script },
      'GET /probe/plain.js': { method: 'GET', path: '/plain.js', auth: 'public', handler: script }
    })
    const open = await api.request('/api/v1/account/probe/script.js')
    expect(open.status).toBe(200)
    expect(open.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    const plain = await api.request('/api/v1/account/probe/plain.js')
    expect(plain.status).toBe(200)
    expect(plain.headers.get('cross-origin-resource-policy')).toBe('same-origin')
  })
})

/*
 * The headers SHADE sets on every module answer (decision 0013 point 18; module platform design §4.9): Cache-Control
 * from the route's `cache`, nosniff and the policy, the SVG one for an SVG. The handlers below try to set their own;
 * none of it reaches the visitor. Trusted modules' routes here, an untrusted module's through the sandbox's wrapper
 * below; the database-backed account and token routes are in module-account-routes.test.ts, the real sandbox in e2e
 * (modules-untrusted.spec.ts).
 */
describe('plugin routes\' cache headers (plugin platform, decision 0013 point 18)', () => {
  /** What a module that wants to be cached everywhere sends of its own. */
  const greedy = {
    'cache-control': 'public, max-age=31536000, immutable',
    'cdn-cache-control': 'max-age=31536000',
    'cloudflare-cdn-cache-control': 'max-age=31536000',
    'surrogate-control': 'max-age=31536000',
    'x-accel-expires': '31536000',
    'expires': 'Thu, 01 Jan 2099 00:00:00 GMT',
    'pragma': 'public'
  }
  const answer = (body: string, init: ResponseInit = {}) => async () => new Response(body, { ...init, headers: { 'content-type': 'application/json', ...greedy, ...init.headers as Record<string, string> } })
  const cache = { maxAgeSeconds: 300, staleWhileRevalidateSeconds: 60 }
  const OTHER_CACHE_HEADERS = Object.keys(greedy).filter(name => name !== 'cache-control')

  it('sets the declared cache headers on public GET routes only, and no-store on account and session routes', async () => {
    const api = app({
      'GET /probe/cached': { method: 'GET', path: '/cached', auth: 'public', cache, handler: answer('{}') },
      'GET /probe/fresh': { method: 'GET', path: '/fresh', auth: 'public', cache: { maxAgeSeconds: 60 }, handler: answer('{}') },
      'GET /probe/plain': { method: 'GET', path: '/plain', auth: 'public', handler: answer('{}') },
      'GET /probe/data': { method: 'GET', path: '/data', auth: 'public', cache, handler: async () => ({ ok: true }) },
      // Past the loader somehow: a session route and an account route carrying a cache are never cached.
      'GET /probe/editors': { method: 'GET', path: '/editors', auth: 'session', cache, handler: answer('{}') },
      'GET /probe/mine': { method: 'GET', path: '/mine', auth: 'account', cache, handler: answer('{}') }
    }, 'all')
    const cached = await api.request('/api/v1/account/probe/cached')
    expect(cached.status).toBe(200)
    expect(cached.headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=60')
    for (const name of OTHER_CACHE_HEADERS) expect(cached.headers.get(name), name).toBeNull()
    expect((await api.request('/api/v1/account/probe/fresh')).headers.get('cache-control')).toBe('public, max-age=60')
    // A JSON answer the dispatcher writes itself is cached the same way.
    expect((await api.request('/api/v1/account/probe/data')).headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=60')
    // No cache declared: no-store, whatever the module said.
    const plain = await api.request('/api/v1/account/probe/plain')
    expect(plain.status).toBe(200)
    expect(plain.headers.get('cache-control')).toBe('no-store')
    for (const name of OTHER_CACHE_HEADERS) expect(plain.headers.get(name), name).toBeNull()
    // A session route answers 401 without a session, an account route without accounts: no-store both.
    const editors = await api.request('/api/packages/probe/editors')
    expect(editors.status).toBe(401)
    expect(editors.headers.get('cache-control')).toBe('no-store')
    const mine = await api.request('/api/v1/account/probe/mine')
    expect(mine.ok).toBe(false)
    expect(mine.headers.get('cache-control')).toBe('no-store')
    // And when their handler does answer 200: no-store for every auth but public.
    const ok = { status: 200, headers: new Headers() }
    for (const auth of ['session', 'token', 'account'] as const) {
      expect(moduleCacheControl({ auth, method: 'GET', cache }, { method: 'GET' }, ok), auth).toBe('no-store')
    }
    expect(moduleCacheControl({ auth: 'public', method: 'GET', cache }, { method: 'GET' }, ok)).toBe('public, max-age=300, stale-while-revalidate=60')
    // Unknown routes are no-store too.
    expect((await api.request('/api/v1/account/probe/nothing-here')).headers.get('cache-control')).toBe('no-store')
  })

  it('tags a cacheable answer shade-routes for the CDN to purge, and drops the plugin’s own tags (decision 0016 point 11)', async () => {
    const tagged = { 'cache-tag': 'never-purge-me', 'surrogate-key': 'never-purge-me' }
    const api = app({
      'GET /probe/cached': { method: 'GET', path: '/cached', auth: 'public', cache, handler: answer('{}', { headers: tagged }) },
      'GET /probe/plain': { method: 'GET', path: '/plain', auth: 'public', handler: answer('{}', { headers: tagged }) }
    })
    const cached = await api.request('/api/v1/account/probe/cached')
    expect(cached.headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=60')
    // Cloudflare reads Cache-Tag, Fastly and Varnish Surrogate-Key: the same tag in both, SHADE's own.
    expect(cached.headers.get('cache-tag')).toBe('shade-routes')
    expect(cached.headers.get('surrogate-key')).toBe('shade-routes')
    // Not cacheable: no tag at all, the module's dropped too.
    const plain = await api.request('/api/v1/account/probe/plain')
    expect(plain.headers.get('cache-control')).toBe('no-store')
    expect(plain.headers.get('cache-tag')).toBeNull()
    expect(plain.headers.get('surrogate-key')).toBeNull()
  })

  it('never caches an error, an answer other than 200, an answer that sets a cookie, or a route that is not GET', async () => {
    const api = app({
      'GET /probe/missing': { method: 'GET', path: '/missing', auth: 'public', cache, handler: answer('{}', { status: 404 }) },
      'GET /probe/created': { method: 'GET', path: '/created', auth: 'public', cache, handler: answer('{}', { status: 203 }) },
      'GET /probe/broken': { method: 'GET', path: '/broken', auth: 'public', cache, handler: async () => { throw new Error('broken') } },
      'GET /probe/cookie': { method: 'GET', path: '/cookie', auth: 'public', cache, handler: answer('{}', { headers: { 'set-cookie': 'seen=1; Path=/' } }) },
      // The loader refuses a cache on any other method; this holds however a route got here.
      'POST /probe/form': { method: 'POST', path: '/form', auth: 'public', cache, handler: answer('{}') }
    })
    const missing = await api.request('/api/v1/account/probe/missing')
    expect(missing.status).toBe(404)
    expect(missing.headers.get('cache-control')).toBe('no-store')
    expect((await api.request('/api/v1/account/probe/created')).headers.get('cache-control')).toBe('no-store')
    const broken = await api.request('/api/v1/account/probe/broken')
    expect(broken.status).toBe(500)
    expect(broken.headers.get('cache-control')).toBe('no-store')
    const cookie = await api.request('/api/v1/account/probe/cookie')
    expect(cookie.status).toBe(200)
    expect(cookie.headers.get('set-cookie')).toContain('seen=1')
    expect(cookie.headers.get('cache-control')).toBe('no-store')
    const form = await api.request('/api/v1/account/probe/form', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(form.status).toBe(200)
    expect(form.headers.get('cache-control')).toBe('no-store')
  })

  it('reads a body as JSON when it says so, and a text body that holds JSON too (sendBeacon)', async () => {
    const seen: unknown[] = []
    const api = app({
      'POST /probe/hit': { method: 'POST', path: '/hit', auth: 'public', handler: async (_ctx, request) => {
        seen.push(request.body)
        return new Response(null, { status: 204 })
      } }
    })
    const send = (body: string, type: string) => api.request('/api/v1/account/probe/hit', { method: 'POST', headers: { 'content-type': type }, body })
    expect((await send('{"path":"/a"}', 'text/plain')).status).toBe(204)
    expect((await send('not json', 'text/plain')).status).toBe(204)
    expect((await send('{"path":"/b"}', 'application/json')).status).toBe(204)
    expect((await send('{broken', 'application/json')).status).toBe(422)
    expect(seen).toEqual([{ path: '/a' }, undefined, { path: '/b' }])
  })

  it('serves a plugin\'s SVG with a CSP that runs no script', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><style>text{fill:red}</style><script>alert(document.cookie)</script><text>hi</text></svg>'
    const api = app({
      'GET /probe/card.svg': {
        method: 'GET',
        path: '/card.svg',
        auth: 'public',
        cache,
        // A module that tries to open the policy up and to have the type sniffed.
        handler: async () => new Response(svg, { headers: { 'content-type': 'Image/SVG+xml; charset=utf-8', 'content-security-policy': 'script-src *', 'x-content-type-options': 'sniff' } })
      },
      'GET /probe/page': { method: 'GET', path: '/page', auth: 'public', handler: async () => new Response('<script>alert(1)</script>', { headers: { 'content-type': 'text/html', 'content-security-policy': 'script-src \'unsafe-inline\'' } }) }
    })
    const card = await api.request('/api/v1/account/probe/card.svg')
    expect(card.status).toBe(200)
    expect(card.headers.get('content-security-policy')).toBe(SVG_ANSWER_CSP)
    expect(SVG_ANSWER_CSP).toBe('default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; frame-ancestors \'none\'; sandbox')
    expect(card.headers.get('x-content-type-options')).toBe('nosniff')
    expect(card.headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=60')
    expect(await card.text()).toBe(svg)
    // Any other answer keeps the API's own policy, which runs nothing, whatever the module sent.
    const page = await api.request('/api/v1/account/probe/page')
    expect(page.headers.get('content-security-policy')).toBe(API_ANSWER_CSP)
    expect(page.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('gives an untrusted plugin\'s routes the same headers: its cache on public GET routes, the SVG policy, and none of its own', async () => {
    const passed: SandboxRouteRequest[] = []
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    const plugin = untrustedModuleOf({
      name: 'probe',
      version: '1.0.0',
      createdAt: new Date(),
      manifest: {
        format: 1,
        formatVersion: 2,
        name: 'probe',
        version: '1.0.0',
        description: 'Test only',
        capabilities: { http: {} },
        routes: [
          { method: 'GET', path: '/card.svg', auth: 'public', cache },
          { method: 'GET', path: '/count', auth: 'public' },
          { method: 'GET', path: '/page', auth: 'public' }
        ],
        adminPages: [],
        code: 'export default {}'
      } as never
    }, {
      route: async (_plugin, request) => {
        passed.push(request)
        if (request.path === '/card.svg') return new Response(svg, { headers: { 'content-type': 'image/svg+xml', 'content-security-policy': 'script-src *', ...greedy } })
        if (request.path === '/page') return new Response('<script>alert(1)</script>', { headers: { 'content-type': 'text/html' } })
        return new Response('{"count":1}', { headers: { 'content-type': 'application/json', ...greedy } })
      },
      event: async () => {},
      health: async () => ({ ok: true }),
      schedule: async () => {}
    })
    const routes = Object.fromEntries(plugin.server!.routes.map(route => [`${route.method} /probe${route.path}`, route]))
    const api = app(routes)

    const card = await api.request('/api/v1/account/probe/card.svg')
    expect(card.status).toBe(200)
    expect(card.headers.get('content-type')).toBe('image/svg+xml')
    expect(card.headers.get('content-security-policy')).toBe(SVG_ANSWER_CSP)
    expect(card.headers.get('x-content-type-options')).toBe('nosniff')
    expect(card.headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=60')
    for (const name of OTHER_CACHE_HEADERS) expect(card.headers.get(name), name).toBeNull()

    const count = await api.request('/api/v1/account/probe/count')
    expect(count.status).toBe(200)
    expect(count.headers.get('cache-control')).toBe('no-store')
    expect(count.headers.get('content-security-policy')).toBe(API_ANSWER_CSP)
    for (const name of OTHER_CACHE_HEADERS) expect(count.headers.get(name), name).toBeNull()

    // HTML stays refused: an untrusted module sends data or an SVG, never a page (decision 0011).
    expect((await api.request('/api/v1/account/probe/page')).status).toBe(502)
    expect(passed.map(request => request.path)).toEqual(['/card.svg', '/count', '/page'])
  })
})
