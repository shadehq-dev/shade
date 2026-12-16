import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import { loadConfig, readConfig, accountUrlWarning } from '../../src/config.ts'
import { testRuntime } from '../testing/runtime.ts'

// postgres.js connects lazily, so no database is needed for routes that fail before a query. The Site URL setting
// (the site's origin) is given.
function app(env: Record<string, string> = {}) {
  return createApp(Object.assign(testRuntime(env), { siteOrigin: async () => 'https://www.example.test' }))
}

describe('api app', () => {
  it('warns when visitor links would not go to the site', () => {
    expect(accountUrlWarning('https://admin.example.org', 'https://example.org')).toBe('Accounts: links and the sign-in cookie go to admin.example.org, not the site (example.org). Set SHADE_ACCOUNT_URL to the site\'s address when the site has accounts.')
    expect(accountUrlWarning('https://example.org', 'https://example.org')).toBeNull()
    // Locally the ports differ, the host does not.
    expect(accountUrlWarning('http://localhost:3000', 'http://localhost:4321')).toBeNull()
    const base = { DATABASE_URL: 'postgres://x', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', SHADE_API_URL: 'https://admin.example.org' }
    expect(loadConfig({ ...base, SHADE_ACCOUNT_URL: 'https://example.org/' }).accountUrl).toBe('https://example.org')
  })

  it('sets the user cookie for a parent domain only when SHADE_ACCOUNT_COOKIE_DOMAIN says so, and only one the user address is under', () => {
    const base = { DATABASE_URL: 'postgres://x', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', SHADE_API_URL: 'https://admin.example.org', SHADE_ACCOUNT_URL: 'https://api.example.org' }
    expect(readConfig(base)).toMatchObject({ config: { accountCookieDomain: undefined } })
    expect(readConfig({ ...base, SHADE_ACCOUNT_COOKIE_DOMAIN: ' Example.org ' })).toMatchObject({ config: { accountCookieDomain: 'example.org' } })
    expect(readConfig({ ...base, SHADE_ACCOUNT_COOKIE_DOMAIN: 'api.example.org' })).toMatchObject({ config: { accountCookieDomain: 'api.example.org' } })
    for (const [domain, why] of [['example.com', /must be the user address's domain or a parent of it \(api\.example\.org/], ['ample.org', /parent of it/], ['https://example.org', /domain name/], ['example.org:443', /domain name/], ['org', /domain name/]] as const) {
      const read = readConfig({ ...base, SHADE_ACCOUNT_COOKIE_DOMAIN: domain })
      expect('problems' in read ? read.problems : [], domain).toEqual([expect.stringMatching(why)])
    }
    // A cookie domain says the site is on a static host, its islands rendered under the user address: no warning,
    // unless the domain takes in the site, whose host would then get the cookie.
    expect(accountUrlWarning('https://api.example.org', 'https://www.example.org', 'api.example.org')).toBeNull()
    expect(accountUrlWarning('https://api.example.org', 'https://www.example.org', 'example.org')).toBe('Accounts: the sign-in cookie is set for example.org (SHADE_ACCOUNT_COOKIE_DOMAIN), which the site (www.example.org) is part of: whatever serves the site gets every signed-in visitor\'s cookie. Set it to api.example.org\'s own domain instead.')
    expect(accountUrlWarning('https://api.example.org', 'https://www.example.org')).toMatch(/not the site/)
  })

  it('refuses to start with S3 storage but no bucket, keys or public URL', () => {
    const errors: string[] = []
    const error = vi.spyOn(console, 'error').mockImplementation((message: string) => void errors.push(message))
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit')
    })
    try {
      expect(() => loadConfig({ DATABASE_URL: 'postgres://x', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', STORAGE_DRIVER: 's3', STORAGE_S3_BUCKET: 'media' })).toThrow('exit')
      expect(errors).toEqual([
        '[config] SHADE refuses to start: 3 problems in its configuration.',
        '[config] other:',
        '[config]   STORAGE_S3_ACCESS_KEY_ID: STORAGE_S3_ACCESS_KEY_ID is required when STORAGE_DRIVER is s3',
        '[config]   STORAGE_S3_SECRET_ACCESS_KEY: STORAGE_S3_SECRET_ACCESS_KEY is required when STORAGE_DRIVER is s3',
        '[config] urls:',
        '[config]   STORAGE_PUBLIC_BASE_URL: STORAGE_PUBLIC_BASE_URL is required when STORAGE_DRIVER is s3'
      ])
    } finally {
      error.mockRestore()
      exit.mockRestore()
    }
  })

  it('sends visitors email links on the address they use, the site in a real deployment', async () => {
    const runtime = (env: Record<string, string>) => testRuntime({ SHADE_API_URL: 'https://admin.example.test', ...env })
    expect((await runtime({ SHADE_ACCOUNT_URL: 'https://www.example.test/' }).accountAuth).address).toBe('https://www.example.test')
    // Without it, visitors call the API directly (local development), as the site's build does.
    expect((await runtime({}).accountAuth).address).toBe('https://admin.example.test')
  })

  it('sends a policy that loads nothing with API answers', async () => {
    const res = await app().request('/api/nope')
    expect(res.headers.get('content-security-policy')).toBe('default-src \'none\'; frame-ancestors \'none\'')
  })

  it('returns a JSON 404 for unknown API paths', async () => {
    const res = await app().request('/api/nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ error: { code: 'NOT_FOUND' } })
  })

  it('maps validation errors to 422 with issues', async () => {
    const res = await app().request('/api/media?page=abc')
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION', issues: [{ path: 'page' }] } })
  })

  it('rejects malformed JSON bodies with 422', async () => {
    const res = await app().request('/api/auth/login', { method: 'POST', body: 'not json', headers: { 'content-type': 'application/json' } })
    expect(res.status).toBe(422)
  })

  it('requires a bearer token on the read API', async () => {
    const res = await app().request('/api/v1/content/site')
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
  })

  it('rejects bodies over the limit with 413', async () => {
    const res = await app({ BODY_LIMIT_BYTES: '1024' }).request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(5000) }),
      headers: { 'content-type': 'application/json' }
    })
    expect(res.status).toBe(413)
  })

  it('lets both media uploads past the ordinary limit: they have their own', async () => {
    // Over BODY_LIMIT_BYTES, far under the upload limits; not multipart, so the action refuses it (422), not the limit.
    const big = { method: 'POST', body: 'x'.repeat(5000), headers: { 'content-type': 'text/plain' } }
    expect((await app({ BODY_LIMIT_BYTES: '1024' }).request('/api/media', big)).status).toBe(422)
    expect((await app({ BODY_LIMIT_BYTES: '1024' }).request('/api/media/00000000-0000-4000-8000-000000000000/replace', big)).status).toBe(422)
  })

  describe('roles', () => {
    it('public role does not serve admin routes', async () => {
      const res = await app({ SHADE_API_ROLE: 'public' }).request('/api/pages')
      expect(res.status).toBe(404)
    })

    it('public role serves the content API, but not the build route, the data API or MCP (decision 0004 point 3)', async () => {
      const publicApp = app({ SHADE_API_ROLE: 'public' })
      expect((await publicApp.request('/api/v1/content/site')).status).toBe(401)
      expect((await publicApp.request('/api/v1/content/search?q=x')).status).toBe(401)
      expect((await publicApp.request('/api/v1/content/module-sites')).status).toBe(401)
      const served = publicApp.routes.map(({ method, path }) => `${method} ${path}`)
      expect(served).toContain('GET /api/v1/content/collections/:slug')
      expect(served).not.toContain('GET /api/v1/content/module-sites')
      expect(served.filter(route => /\/api\/(v1\/data|mcp)/.test(route))).toEqual([])
    })

    it('admin role does not serve visitor routes', async () => {
      const res = await app({ SHADE_API_ROLE: 'admin' }).request('/api/v1/account/bookings/book', { method: 'POST' })
      expect(res.status).toBe(404)
    })

    it('answers CORS preflight for visitor routes from the site origin only', async () => {
      const preflight = (origin: string) => app({ SHADE_API_ROLE: 'public' }).request('/api/v1/account/bookings/book', {
        method: 'OPTIONS',
        headers: { 'origin': origin, 'access-control-request-method': 'POST' }
      })
      expect((await preflight('https://www.example.test')).headers.get('access-control-allow-origin')).toBe('https://www.example.test')
      expect((await preflight('https://evil.test')).headers.get('access-control-allow-origin')).toBeNull()
    })
  })
})
