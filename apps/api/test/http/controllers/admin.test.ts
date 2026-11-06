import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../../src/bootstrap/app'
import { createRuntime } from '../../../src/bootstrap/runtime'
import { loadConfig } from '../../../src/config'

/*
 * Decision 0004: the API serves the admin's built files (`nuxt generate`) itself, on the same origin as /api, with
 * the admin's Content-Security-Policy; and the icons the admin asks for.
 */
const INLINE = 'window.__NUXT__={}'
const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`
let dist: string

beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'shade-admin-'))
  const page = `<!DOCTYPE html><html><head><script>${INLINE}</script><script type="module" src="/_nuxt/entry.js"></script></head><body></body></html>`
  writeFileSync(join(dist, 'index.html'), page)
  writeFileSync(join(dist, '200.html'), page)
  mkdirSync(join(dist, '_nuxt'))
  writeFileSync(join(dist, '_nuxt', 'entry.js'), 'console.log(1)')
})
afterAll(() => rmSync(dist, { recursive: true, force: true }))

// postgres.js connects lazily: none of these requests touches the database (the Site URL setting is given).
function app(env: Record<string, string> = {}) {
  const runtime = createRuntime(loadConfig({
    DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test',
    APP_SECRET: 'x'.repeat(32),
    REDIS_URL: 'redis://:test@127.0.0.1:1',
    ADMIN_DIST: dist,
    ...env
  }))
  return createApp(Object.assign(runtime, { siteOrigin: async () => 'https://www.example.test', adminFrames: async () => ['https://www.example.test'] }))
}

describe('the admin screens', () => {
  it('serves the admin page with a policy that allows its own inline scripts and nothing else', async () => {
    const response = await app().request('/')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^text\/html/)
    const policy = response.headers.get('content-security-policy') ?? ''
    expect(policy).toContain(`script-src 'self' ${sha(INLINE)}`)
    expect(policy).toContain('frame-ancestors \'none\'')
    expect(policy).toContain('frame-src \'self\' https://www.example.test')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('cache-control')).toBe('no-cache')
  })

  it('answers the admin\'s own routes with the app, which routes in the browser', async () => {
    const response = await app().request('/pages/123')
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(INLINE)
  })

  it('serves the built scripts, cached for good', async () => {
    const response = await app().request('/_nuxt/entry.js')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
  })

  it('keeps the API\'s own answers for /api, also for unknown paths', async () => {
    const response = await app().request('/api/nope')
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } })
  })

  it('is not served by the public role', async () => {
    expect((await app({ SHADE_API_ROLE: 'public' }).request('/')).status).toBe(404)
  })
})

describe('the admin\'s icons', () => {
  it('answers the icon set the admin asks for, from the installed Lucide icons', async () => {
    const response = await app().request('/_nuxt_icon/lucide.json?icons=house,inbox')
    expect(response.status).toBe(200)
    const data = await response.json() as { prefix: string, icons: Record<string, { body: string }> }
    expect(data.prefix).toBe('lucide')
    expect(Object.keys(data.icons).sort()).toEqual(['house', 'inbox'])
    expect(data.icons.house!.body).toContain('<path')
  })

  it('knows no other icon set', async () => {
    expect((await app().request('/_nuxt_icon/mdi.json?icons=home')).status).toBe(404)
  })
})
