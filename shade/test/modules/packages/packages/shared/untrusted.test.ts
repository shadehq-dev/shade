import { describe, expect, it } from 'vitest'
import { SandboxPackageFile } from '../../../../../modules/packages/packages/shared/untrusted.ts'

describe('a sandbox package\'s route cache (decision 0013 point 18)', () => {
  const withRoute = (route: Record<string, unknown>) => ({ format: 1, formatVersion: 2, name: 'cards', version: '1.0.0', description: 'Cards', capabilities: { http: {} }, routes: [route], code: 'export default {}' })
  const cacheIssues = (route: Record<string, unknown>) => (SandboxPackageFile.safeParse(withRoute(route)).error?.issues ?? []).filter(issue => issue.path.includes('cache')).map(issue => issue.message)
  const rateLimit = { limit: 60, windowMs: 60_000 }

  it('takes a cache on public GET routes only, as a trusted plugin\'s route, and at most a day', () => {
    expect(SandboxPackageFile.safeParse(withRoute({ method: 'GET', path: '/card', auth: 'public', rateLimit, cache: { maxAgeSeconds: 300, staleWhileRevalidateSeconds: 60 } })).success).toBe(true)
    expect(cacheIssues({ method: 'GET', path: '/card', auth: 'session', cache: { maxAgeSeconds: 300 } })).toEqual([expect.stringMatching(/only public GET routes may be cached/)])
    expect(cacheIssues({ method: 'POST', path: '/card', auth: 'public', rateLimit, cache: { maxAgeSeconds: 300 } })).toEqual([expect.stringMatching(/only public GET routes may be cached/)])
    expect(cacheIssues({ method: 'GET', path: '/card', auth: 'public', rateLimit, cache: { maxAgeSeconds: 86_401 } })).not.toEqual([])
    expect(cacheIssues({ method: 'GET', path: '/card', auth: 'public', rateLimit, cache: { maxAgeSeconds: 60, private: true } })).not.toEqual([])
  })
})

describe('a sandbox package that names realtime as it was named before (decision 0002 point 9.1)', () => {
  const rateLimit = { limit: 60, windowMs: 60_000 }
  const file = (extra: Record<string, unknown>) => ({ format: 1, formatVersion: 2, name: 'cards', version: '1.0.0', description: 'Cards', code: 'export default {}', ...extra })

  it('takes capabilities.realtime and a route\'s realtime topic', () => {
    const parsed = SandboxPackageFile.parse(file({ capabilities: { http: {}, realtime: { need: 'optional' } }, routes: [{ method: 'GET', path: '/orders/:id', auth: 'public', rateLimit, realtime: 'order:{id}' }] }))
    expect(parsed.capabilities).toEqual({ http: {}, realtime: { need: 'optional' } })
    expect(parsed.routes).toEqual([{ method: 'GET', path: '/orders/:id', auth: 'public', rateLimit, realtime: 'order:{id}' }])
  })

  it('refuses capabilities.live and a route\'s live topic', () => {
    expect(SandboxPackageFile.safeParse(file({ capabilities: { http: {}, live: {} } })).success).toBe(false)
    expect(SandboxPackageFile.safeParse(file({ capabilities: { http: {} }, routes: [{ method: 'GET', path: '/orders/:id', auth: 'public', rateLimit, live: 'order:{id}' }] })).success).toBe(false)
  })
})
