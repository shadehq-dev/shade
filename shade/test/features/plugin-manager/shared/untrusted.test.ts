import { describe, expect, it } from 'vitest'
import { SandboxPackageFile } from '../../../../features/plugin-manager/shared/untrusted.ts'

describe('a sandbox package\'s route cache (decision 0010 point 22)', () => {
  const withRoute = (route: Record<string, unknown>) => ({ format: 1, name: 'cards', version: '1.0.0', description: 'Cards', capabilities: { http: {} }, routes: [route], code: 'export default {}' })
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

describe('a sandbox package built before realtime was named (decision 0049 point 9.1)', () => {
  const rateLimit = { limit: 60, windowMs: 60_000 }
  const file = (extra: Record<string, unknown>) => ({ format: 1, name: 'cards', version: '1.0.0', description: 'Cards', code: 'export default {}', ...extra })

  it('reads its capabilities.live and a route\'s live topic as realtime', () => {
    const parsed = SandboxPackageFile.parse(file({ capabilities: { http: {}, live: { need: 'optional' } }, routes: [{ method: 'GET', path: '/orders/:id', auth: 'public', rateLimit, live: 'order:{id}' }] }))
    expect(parsed.capabilities).toEqual({ http: {}, realtime: { need: 'optional' } })
    expect(parsed.routes).toEqual([{ method: 'GET', path: '/orders/:id', auth: 'public', rateLimit, realtime: 'order:{id}' }])
  })

  it('holds the old topic to the same rules', () => {
    const parsed = SandboxPackageFile.safeParse(file({ capabilities: { http: {}, live: {} }, routes: [{ method: 'GET', path: '/orders/:id', auth: 'public', rateLimit, live: 'order:{number}' }] }))
    expect(parsed.error?.issues.map(issue => issue.message)).toEqual(['{number} is not one of the route\'s :params'])
  })
})
