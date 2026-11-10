import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import { originGuard, sameOrigin, type OriginRule } from '../../../src/http/middleware/origin.ts'

const app = () => new Hono<AppEnv>()
  .use('*', sameOrigin({ origin: 'https://admin.example.org/' }))
  .post('/api/auth/login', c => c.text('signed in'))
  .get('/api/pages', c => c.text('pages'))
  .onError(onError)

const post = (path: string, headers: Record<string, string> = {}) => app().request(path, { method: 'POST', headers })

describe('sameOrigin', () => {
  it('refuses sign-in and other changes sent from another site', async () => {
    expect((await post('/api/auth/login', { origin: 'https://evil.example' })).status).toBe(403)
    expect((await post('/api/auth/login', { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(await (await post('/api/auth/login', { origin: 'https://evil.example' })).json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
  })

  it('allows the admin itself, tools without browser headers and safe methods', async () => {
    expect((await post('/api/auth/login', { 'origin': 'https://admin.example.org', 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    expect((await post('/api/auth/login')).status).toBe(200)
    expect((await app().request('/api/pages', { headers: { origin: 'https://evil.example' } })).status).toBe(200)
  })
})

describe('the site\'s rule (user routes, address confirmation, error reports)', () => {
  const site: OriginRule = { allowed: 'https://www.example.org', requireOrigin: true, refuseCrossSiteReads: true }
  const siteApp = () => new Hono<AppEnv>()
    .use('*', originGuard(() => site))
    .post('/change', c => c.text('changed'))
    .get('/read', c => c.text('read'))
    .onError(onError)

  it('takes the site\'s own pages, and refuses a change without an origin or a read from another site', async () => {
    expect((await siteApp().request('/change', { method: 'POST', headers: { origin: 'https://www.example.org' } })).status).toBe(200)
    expect((await siteApp().request('/change', { method: 'POST' })).status).toBe(403)
    expect((await siteApp().request('/change', { method: 'POST', headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect((await siteApp().request('/read', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await siteApp().request('/read', { headers: { 'sec-fetch-site': 'same-site' } })).status).toBe(200)
  })

  it('refuses everything that changes while the site\'s address is unknown', async () => {
    const unknown = new Hono<AppEnv>().use('*', originGuard(() => ({ ...site, allowed: null }))).post('/change', c => c.text('changed')).onError(onError)
    expect((await unknown.request('/change', { method: 'POST', headers: { origin: 'https://www.example.org' } })).status).toBe(403)
  })
})
