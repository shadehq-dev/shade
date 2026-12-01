import { describe, expect, it } from 'vitest'
import { clockCheck, parseProxy, proxyChecks, proxyDomains, type ProxyProbes } from '../../src/deploy/proxy-checks.ts'

/* The doctor's checks of the proxy, against probes that answer as a proxy would. */

const NOW = new Date('2026-11-18T12:00:00Z')
const days = (count: number) => new Date(NOW.getTime() + count * 24 * 60 * 60 * 1000)
const ENV = { SHADE_API_URL: 'https://api.example.com', SHADE_ADMIN_URL: 'https://admin.example.com', SHADE_ACCOUNT_URL: 'https://www.example.com' }
const PROXY = { host: 'caddy', port: 8443 }

function probes(overrides: Partial<ProxyProbes> = {}): ProxyProbes {
  return {
    certificate: async () => ({ authorized: true, validTo: days(80) }),
    get: async (_host, _port, _domain, path) => path === '/api/rawdata' ? { status: 404, body: '{"error":{}}' } : { status: 200, body: '' },
    plain: async () => { throw new Error('connect ECONNREFUSED') },
    now: () => NOW,
    ...overrides
  }
}

const byName = async (overrides: Partial<ProxyProbes> = {}, env: NodeJS.ProcessEnv = ENV) =>
  Object.fromEntries((await proxyChecks(env, PROXY, probes(overrides))).map(check => [check.name, check]))

describe('the doctor\'s proxy checks', () => {
  it('passes a proxy with trusted certificates, every domain answering, /health ready and its API out of reach', async () => {
    const checks = await byName()
    expect(Object.values(checks).map(check => `${check.name} ${check.status}`)).toEqual(['proxy-certificates ok', 'proxy-domains ok', 'proxy-health ok', 'proxy-api ok'])
    expect(checks['proxy-certificates']!.message).toContain('www.example.com (80 days)')
  })

  it('fails a certificate that is not trusted, or ends within 14 days', async () => {
    const checks = await byName({
      certificate: async (_host, _port, domain) => domain === 'api.example.com'
        ? { authorized: false, error: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', validTo: days(80) }
        : { authorized: true, validTo: days(domain === 'www.example.com' ? 13 : 30) }
    })
    expect(checks['proxy-certificates']).toMatchObject({ status: 'failed' })
    expect(checks['proxy-certificates']!.message).toMatch(/api\.example\.com: not trusted \(UNABLE_TO_VERIFY_LEAF_SIGNATURE\); www\.example\.com: expires in 13 days/)
    expect(checks['proxy-certificates']!.message).not.toContain('admin.example.com')
  })

  it('fails a domain that does not answer, or answers with a server error', async () => {
    const checks = await byName({
      get: async (_host, _port, domain, path) => {
        if (domain === 'www.example.com') return { status: 502, body: 'Bad Gateway' }
        if (domain === 'admin.example.com') throw new Error('connect ECONNREFUSED')
        return { status: path === '/health' ? 503 : 200, body: '' }
      }
    })
    expect(checks['proxy-domains']!.message).toMatch(/admin\.example\.com: connect ECONNREFUSED; www\.example\.com answered 502/)
    expect(checks['proxy-health']).toMatchObject({ status: 'failed', message: expect.stringContaining('api.example.com/health answers 503') as string })
  })

  it('fails when Caddy\'s admin API answers on 2019, and passes when nothing listens', async () => {
    const exposed = await byName({ plain: async (_host, port, path) => port === 2019 && path === '/config/' ? { status: 200, body: '{"apps":{}}' } : { status: 404, body: '' } })
    expect(exposed['proxy-api']).toMatchObject({ status: 'failed' })
    expect(exposed['proxy-api']!.message).toContain('caddy:2019/config/ answers with the proxy\'s configuration')
    expect((await byName())['proxy-api']).toMatchObject({ status: 'ok' })
  })

  it('fails when Traefik\'s API answers with its routers on a domain or on 8080 (Coolify\'s proxy), but not when Caddy\'s HTTP port answers there', async () => {
    const checks = await byName({
      get: async (_host, _port, _domain, path) => path === '/api/rawdata' ? { status: 200, body: '{"routers":{}}' } : { status: 200, body: '' },
      plain: async (_host, port, path) => port === 8080 && path === '/api/rawdata' ? { status: 200, body: '{"routers":{}}' } : { status: 404, body: '' }
    })
    expect(checks['proxy-api']).toMatchObject({ status: 'failed' })
    expect(checks['proxy-api']!.message).toMatch(/api\.example\.com\/api\/rawdata answers with the proxy's routers; caddy:8080\/api\/rawdata answers/)
    // Caddy's own HTTP port, 8080 inside its container, redirects to https.
    expect((await byName({ plain: async () => ({ status: 308, body: '' }) }))['proxy-api']).toMatchObject({ status: 'ok' })
  })

  it('checks only https addresses, each domain once', () => {
    expect(proxyDomains({ SHADE_API_URL: 'https://api.example.com', SHADE_ADMIN_URL: '', SHADE_ACCOUNT_URL: 'https://api.example.com' })).toEqual(['api.example.com'])
    expect(proxyDomains({ SHADE_API_URL: 'http://localhost:4000' })).toEqual([])
  })

  it('says why it tries nothing when no address is https', async () => {
    expect(await proxyChecks({ SHADE_API_URL: 'http://localhost:4000' }, PROXY, probes())).toEqual([expect.objectContaining({ name: 'proxy', status: 'failed' })])
  })

  it('takes the proxy as host:port', () => {
    expect(parseProxy('caddy:8443')).toEqual({ host: 'caddy', port: 8443 })
    expect(() => parseProxy('caddy')).toThrow(/host:port/)
    expect(() => parseProxy('https://caddy:8443')).toThrow(/host:port/)
  })

  it('warns when the host found its clock not synchronised, or could not tell', () => {
    expect(clockCheck('synced').status).toBe('ok')
    expect(clockCheck('unsynced')).toMatchObject({ status: 'warning', message: expect.stringContaining('timedatectl set-ntp true') as string })
    expect(clockCheck('unknown').status).toBe('warning')
  })
})
