import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { AppEnv } from './env'
import { sameOrigin } from './origin'

const app = () => new Hono<AppEnv>()
  .use('*', sameOrigin({ origin: 'https://cms.example.org/', except: ['/api/public'] }))
  .post('/api/auth/login', c => c.text('signed in'))
  .get('/api/pages', c => c.text('pages'))
  .post('/api/public/deploys/report', c => c.text('reported'))

const post = (path: string, headers: Record<string, string> = {}) => app().request(path, { method: 'POST', headers })

describe('sameOrigin', () => {
  it('refuses sign-in and other changes sent from another site', async () => {
    expect((await post('/api/auth/login', { origin: 'https://evil.example' })).status).toBe(403)
    expect((await post('/api/auth/login', { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(await (await post('/api/auth/login', { origin: 'https://evil.example' })).json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
  })

  it('allows the admin itself, tools without browser headers, safe methods and excepted routes', async () => {
    expect((await post('/api/auth/login', { 'origin': 'https://cms.example.org', 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    expect((await post('/api/auth/login')).status).toBe(200)
    expect((await app().request('/api/pages', { headers: { origin: 'https://evil.example' } })).status).toBe(200)
    expect((await post('/api/public/deploys/report', { origin: 'https://evil.example' })).status).toBe(200)
  })
})
