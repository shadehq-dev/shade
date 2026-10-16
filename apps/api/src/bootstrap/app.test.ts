import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app'
import { loadConfig } from '../config'
import { createRuntime } from './runtime'

// postgres.js connects lazily, so no database is needed for routes that fail before a query.
function app(env: Record<string, string> = {}) {
  const config = loadConfig({
    DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test',
    APP_SECRET: 'x'.repeat(32),
    SITE_URL: 'https://www.example.test',
    ...env
  })
  return createApp(createRuntime(config))
}

describe('api app', () => {
  it('warns when visitor links would not go to the site', () => {
    const warnings: string[] = []
    const warn = vi.spyOn(console, 'warn').mockImplementation((message: string) => void warnings.push(message))
    try {
      const base = { DATABASE_URL: 'postgres://x', APP_SECRET: 'x'.repeat(32), PUBLIC_URL: 'https://cms.example.org', SITE_URL: 'https://example.org' }
      loadConfig(base)
      expect(warnings).toEqual(['[config] Visitor accounts: links and the sign-in cookie go to cms.example.org, not the site (example.org). Set SHADE_VISITOR_URL to SITE_URL when visitors have accounts.'])
      warnings.length = 0
      expect(loadConfig({ ...base, SHADE_VISITOR_URL: 'https://example.org' }).visitorUrl).toBe('https://example.org')
      // Locally the ports differ, the host does not.
      loadConfig({ DATABASE_URL: 'postgres://x', APP_SECRET: 'x'.repeat(32) })
      expect(warnings).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  it('refuses to start with S3 storage but no bucket, keys or public URL', () => {
    const errors: string[] = []
    const error = vi.spyOn(console, 'error').mockImplementation((message: string) => void errors.push(message))
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit')
    })
    try {
      expect(() => loadConfig({ DATABASE_URL: 'postgres://x', APP_SECRET: 'x'.repeat(32), STORAGE_DRIVER: 's3', STORAGE_S3_BUCKET: 'media' })).toThrow('exit')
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

  it('sends visitors email links on the address they use, the site in a real deployment', () => {
    const runtime = (env: Record<string, string>) => createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), PUBLIC_URL: 'https://cms.example.test', SITE_URL: 'https://www.example.test', ...env }))
    expect(runtime({ SHADE_VISITOR_URL: 'https://www.example.test/' }).visitorAuth.options.baseURL).toBe('https://www.example.test')
    // Without it, visitors call the API directly (local development), as the site's build does.
    expect(runtime({}).visitorAuth.options.baseURL).toBe('https://cms.example.test')
  })

  it('answers the health check with its role', async () => {
    const res = await app({ SHADE_API_ROLE: 'public' }).request('/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, role: 'public' })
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
    const res = await app().request('/api/pages?page=abc')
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
      const res = await app({ SHADE_API_ROLE: 'admin' }).request('/api/v1/visitor/bookings/book', { method: 'POST' })
      expect(res.status).toBe(404)
    })

    it('answers CORS preflight for visitor routes from the site origin only', async () => {
      const preflight = (origin: string) => app({ SHADE_API_ROLE: 'public' }).request('/api/v1/visitor/bookings/book', {
        method: 'OPTIONS',
        headers: { 'origin': origin, 'access-control-request-method': 'POST' }
      })
      expect((await preflight('https://www.example.test')).headers.get('access-control-allow-origin')).toBe('https://www.example.test')
      expect((await preflight('https://evil.test')).headers.get('access-control-allow-origin')).toBeNull()
    })
  })
})
