import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/bootstrap/app'
import { createRuntime } from '../src/bootstrap/runtime'
import { addressProblem, legacyEnvWarnings, loadConfig } from '../src/config'

/*
 * The API's addresses (decision 0004 points 12 and 13, naming pull request 10): `SHADE_API_URL` is where the API answers,
 * `SHADE_ADMIN_URL` where the team opens the admin, the API's address when empty. With an address of its own, one
 * container answers both: the admin, its sign-in and its passkeys belong to the admin's host, which is the only origin
 * the team's API takes changes from, and an admin screen opened at the API's address leads there.
 */

const BASE = { DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }
const API = 'https://api.example.test'
const ADMIN = 'https://admin.example.test'

// postgres.js connects lazily: these requests fail or answer before a query.
const runtime = (env: Record<string, string> = {}) => createRuntime(loadConfig({ ...BASE, ...env }))
const app = (env: Record<string, string> = {}) => createApp(Object.assign(runtime(env), { siteOrigin: async () => 'https://www.example.test' }))

/** Where Better Auth binds passkeys: the passkey plugin's relying party. */
const passkeyParty = async (env: Record<string, string>) => {
  const plugin = (await runtime(env).auth).options.plugins?.find(each => each.id === 'passkey') as { options?: { rpID?: string, origin?: string } } | undefined
  return { rpID: plugin?.options?.rpID, origin: plugin?.options?.origin }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SHADE_API_URL and SHADE_ADMIN_URL', () => {
  it('uses the API\'s address for the admin when the admin has none of its own', async () => {
    const config = loadConfig({ ...BASE, SHADE_API_URL: `${API}/` })
    expect([config.apiUrl, config.adminUrl, config.userUrl, config.storageBaseUrl]).toEqual([API, API, API, `${API}/uploads`])
    expect(await passkeyParty({ SHADE_API_URL: API })).toEqual({ rpID: 'api.example.test', origin: API })
  })

  it('binds the team\'s sign-in and passkeys to the admin\'s own address, and keeps files and visitors on the API\'s', async () => {
    const config = loadConfig({ ...BASE, SHADE_API_URL: API, SHADE_ADMIN_URL: `${ADMIN}/` })
    expect([config.apiUrl, config.adminUrl, config.userUrl, config.storageBaseUrl]).toEqual([API, ADMIN, API, `${API}/uploads`])
    expect((await runtime({ SHADE_API_URL: API, SHADE_ADMIN_URL: ADMIN }).auth).options.baseURL).toBe(ADMIN)
    expect(await passkeyParty({ SHADE_API_URL: API, SHADE_ADMIN_URL: ADMIN })).toEqual({ rpID: 'admin.example.test', origin: ADMIN })
  })

  it('refuses to start with PUBLIC_URL, which they replace, or an address with a path or another scheme', () => {
    expect(addressProblem({ PUBLIC_URL: API }, API, API)).toBe('PUBLIC_URL is replaced by SHADE_API_URL (where the API answers) and SHADE_ADMIN_URL (where the team opens the admin; empty: the same address). Rename it (compare your .env with .env.example).')
    // Beside SHADE_API_URL it is only ignored, with a warning (a .env from before, read in development).
    expect(addressProblem({ PUBLIC_URL: API, SHADE_API_URL: API }, API, API)).toBeNull()
    expect(legacyEnvWarnings({ PUBLIC_URL: API, SHADE_API_URL: API })).toEqual(['PUBLIC_URL is ignored: SHADE reads SHADE_API_URL and SHADE_ADMIN_URL (compare your .env with .env.example)'])
    expect(addressProblem({}, `${API}/shade`, API)).toBe('SHADE_API_URL must be an address without a path, such as https://admin.example.com')
    expect(addressProblem({}, API, `${ADMIN}/?x=1`)).toBe('SHADE_ADMIN_URL must be an address without a path, such as https://admin.example.com')
    expect(addressProblem({}, API, 'ftp://admin.example.test')).toBe('SHADE_ADMIN_URL must start with https:// (or http:// for a local address)')
    expect(addressProblem({}, API, ADMIN)).toBeNull()
    expect(addressProblem({}, 'http://localhost:3000', 'http://localhost:3000')).toBeNull()
    const errors: string[] = []
    vi.spyOn(console, 'error').mockImplementation((message: string) => void errors.push(message))
    vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit')
    })
    expect(() => loadConfig({ ...BASE, PUBLIC_URL: API })).toThrow('exit')
    expect(errors).toEqual([`[config] ${addressProblem({ PUBLIC_URL: API }, API, API)}`])
  })

  it('leads an admin screen opened at the API\'s address to the admin\'s, with its path and query', async () => {
    const api = app({ SHADE_API_URL: API, SHADE_ADMIN_URL: ADMIN })
    for (const path of ['/', '/team', '/collections/posts?page=2']) {
      const answer = await api.request(`${API}${path}`)
      expect(answer.status, path).toBe(308)
      expect(answer.headers.get('location'), path).toBe(`${ADMIN}${path}`)
    }
    // What the API serves at its own address stays there: the content API, files, the health check, security.txt.
    expect((await api.request(`${API}/health`)).status).toBe(200)
    expect((await api.request(`${API}/.well-known/security.txt`)).status).toBe(200)
    expect((await api.request(`${API}/api/v1/content/site`)).status).not.toBe(308)
    expect((await api.request(`${API}/uploads/missing.png`)).status).toBe(404)
    // With one address, nothing is led anywhere.
    expect((await app({ SHADE_API_URL: API }).request(`${API}/team`)).status).not.toBe(308)
  })

  it('takes the team\'s changes only from the admin\'s own origin', async () => {
    const api = app({ SHADE_API_URL: API, SHADE_ADMIN_URL: ADMIN })
    const login = (origin: string) => api.request(`${ADMIN}/api/auth/login`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' })
    // From the API's own address, or another site: refused before anything else.
    for (const origin of [API, 'https://evil.example']) {
      const refused = await login(origin)
      expect(refused.status, origin).toBe(403)
      expect(await refused.json()).toEqual({ error: { code: 'FORBIDDEN', message: 'Requests from other sites are refused', key: 'api.errors.otherSitesRefused' } })
    }
    // From the admin's: past the check (the empty body is invalid input).
    expect((await login(ADMIN)).status).toBe(422)
  })
})
