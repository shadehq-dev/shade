import { describe, expect, it } from 'vitest'
import { SandboxPackageFile } from './untrusted'

const file = (hosts: string[]) => ({ format: 1, name: 'weather', version: '1.0.0', description: 'Weather', capabilities: ['network:request'], network: { hosts }, code: 'export default {}' })

describe('a plugin\'s network hosts', () => {
  it('may be public host names', () => {
    expect(SandboxPackageFile.safeParse(file(['api.open-meteo.com'])).error?.issues.filter(issue => issue.path[0] === 'network')).toBeUndefined()
  })

  it('may not be IP addresses or names of the local network', () => {
    for (const host of ['169.254.169.254', '10.0.0.5', 'printer.local', 'db.internal', 'router.home.arpa']) {
      const issues = SandboxPackageFile.safeParse(file([host])).error?.issues ?? []
      expect(issues.some(issue => issue.path[0] === 'network'), host).toBe(true)
    }
  })
})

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
