import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app'
import { legacyEnvWarnings, loadConfig, userUrlWarning } from '../../src/config'
import { createRuntime } from '../../src/bootstrap/runtime'

// postgres.js connects lazily, so no database is needed for routes that fail before a query. The Site URL setting
// (the site's origin) is given.
function app(env: Record<string, string> = {}) {
  const config = loadConfig({
    DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test',
    APP_SECRET: 'x'.repeat(32),
    REDIS_URL: 'redis://:test@127.0.0.1:1',
    ...env
  })
  return createApp(Object.assign(createRuntime(config), { siteOrigin: async () => 'https://www.example.test' }))
}

describe('api app', () => {
  it('warns when visitor links would not go to the site', () => {
    expect(userUrlWarning('https://admin.example.org', 'https://example.org')).toBe('User accounts: links and the sign-in cookie go to admin.example.org, not the site (example.org). Set SHADE_USER_URL to the site\'s address when the site has user accounts.')
    expect(userUrlWarning('https://example.org', 'https://example.org')).toBeNull()
    // Locally the ports differ, the host does not.
    expect(userUrlWarning('http://localhost:3000', 'http://localhost:4321')).toBeNull()
    const base = { DATABASE_URL: 'postgres://x', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', SHADE_API_URL: 'https://admin.example.org' }
    expect(loadConfig({ ...base, SHADE_USER_URL: 'https://example.org/' }).userUrl).toBe('https://example.org')
  })

  it('says SITE_URL is no longer read: the site\'s address is the Site URL setting (decision 0017)', () => {
    expect(legacyEnvWarnings({ SITE_URL: 'https://example.org', LEGACY_X: '1' })).toEqual([
      'LEGACY_X is ignored: SHADE reads SHADE_X (compare your .env with .env.example)',
      'SITE_URL is ignored: the site\'s address is the Site URL in Settings (decision 0017)'
    ])
    expect(legacyEnvWarnings({})).toEqual([])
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
        '[config] STORAGE_S3_ACCESS_KEY_ID: STORAGE_S3_ACCESS_KEY_ID is required when STORAGE_DRIVER is s3',
        '[config] STORAGE_S3_SECRET_ACCESS_KEY: STORAGE_S3_SECRET_ACCESS_KEY is required when STORAGE_DRIVER is s3',
        '[config] STORAGE_PUBLIC_BASE_URL: STORAGE_PUBLIC_BASE_URL is required when STORAGE_DRIVER is s3'
      ])
    } finally {
      error.mockRestore()
      exit.mockRestore()
    }
  })

  it('sends visitors email links on the address they use, the site in a real deployment', async () => {
    const runtime = (env: Record<string, string>) => createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', SHADE_API_URL: 'https://admin.example.test', ...env }))
    expect((await runtime({ SHADE_USER_URL: 'https://www.example.test/' }).userAuth).options.baseURL).toBe('https://www.example.test')
    // Without it, visitors call the API directly (local development), as the site's build does.
    expect((await runtime({}).userAuth).options.baseURL).toBe('https://admin.example.test')
  })

  it('answers the health check with its role, and whether Redis answers', async () => {
    // Its Redis (port 1) was never reached: down, and the process itself still answers.
    const res = await app({ SHADE_API_ROLE: 'public' }).request('/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, role: 'public', redis: 'down' })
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

    it('admin role does not serve visitor routes', async () => {
      const res = await app({ SHADE_API_ROLE: 'admin' }).request('/api/v1/user/bookings/book', { method: 'POST' })
      expect(res.status).toBe(404)
    })

    it('answers CORS preflight for visitor routes from the site origin only', async () => {
      const preflight = (origin: string) => app({ SHADE_API_ROLE: 'public' }).request('/api/v1/user/bookings/book', {
        method: 'OPTIONS',
        headers: { 'origin': origin, 'access-control-request-method': 'POST' }
      })
      expect((await preflight('https://www.example.test')).headers.get('access-control-allow-origin')).toBe('https://www.example.test')
      expect((await preflight('https://evil.test')).headers.get('access-control-allow-origin')).toBeNull()
    })
  })
})
