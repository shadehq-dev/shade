import type { LoadedPlugins, PluginRoute } from '@shadestack/core/plugins'
import { describe, expect, it } from 'vitest'
import { createApp } from '../bootstrap/app'
import { createRuntime } from '../bootstrap/runtime'
import { loadConfig } from '../config'

// postgres.js connects lazily: a public plugin route without a rate limit touches no database.
function app(routes: Record<string, PluginRoute>) {
  const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', SHADE_API_ROLE: 'public' }))
  const loaded = { plugins: [], hooks: new Map(), schedules: [], routes: new Map(Object.entries(routes).map(([key, route]) => [key, { plugin: 'probe', route }])) }
  return createApp(Object.assign(runtime, { plugins: async () => loaded as unknown as LoadedPlugins }))
}

describe('plugins’ visitor routes', () => {
  const script = (): Promise<Response> => Promise.resolve(new Response('console.log(1)', { headers: { 'content-type': 'text/javascript' } }))

  it('may be loaded by other sites when the route says so, and stay same-origin otherwise (decision 0010)', async () => {
    const api = app({
      'GET /probe/script.js': { method: 'GET', path: '/script.js', auth: 'public', crossOrigin: true, handler: script },
      'GET /probe/plain.js': { method: 'GET', path: '/plain.js', auth: 'public', handler: script }
    })
    const open = await api.request('/api/v1/visitor/probe/script.js')
    expect(open.status).toBe(200)
    expect(open.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    const plain = await api.request('/api/v1/visitor/probe/plain.js')
    expect(plain.status).toBe(200)
    expect(plain.headers.get('cross-origin-resource-policy')).toBe('same-origin')
  })
})

// Scaffold (plugin platform, Phase 3): added cases as `it.todo`, filled in when each is built. The tests above keep
// their assertions.
describe('plugin routes\' cache headers (plugin platform, decision 0010 point 22)', () => {
  it.todo('sets the declared cache headers on public GET routes only, and no-store on user and session routes')
  it.todo('serves a plugin\'s SVG with a CSP that runs no script')
})
