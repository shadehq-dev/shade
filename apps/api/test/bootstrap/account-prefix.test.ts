import { describe, expect, it } from 'vitest'
import type { LoadedModules } from '@shadestack/core/installed'
import { createApp } from '../../src/bootstrap/app.ts'
import { restoredPath } from '../../src/bootstrap/account-prefix.ts'
import { testRuntime } from '../testing/runtime.ts'

const SITE = 'https://www.example.test'

function app(role: 'admin' | 'public' | 'all') {
  // No modules (their load would need the database), so a path no core route takes is a plain 404.
  const loaded: LoadedModules = { plugins: [], routes: new Map(), schedules: [], migrated: {} }
  return createApp(Object.assign(testRuntime({ SHADE_API_ROLE: role }), { siteOrigin: async () => SITE, plugins: async () => loaded }))
}

/** A browser's preflight for the account session: answered (with the site's origin allowed) only where the route is served. */
const preflight = (path: string, headers: Record<string, string> = {}) =>
  ({ method: 'OPTIONS', headers: { 'origin': SITE, 'access-control-request-method': 'GET', ...headers }, path })

async function answered(role: 'admin' | 'public' | 'all', path: string, headers?: Record<string, string>): Promise<boolean> {
  const { path: target, ...init } = preflight(path, headers)
  const res = await app(role).request(target, init)
  return res.headers.get('access-control-allow-origin') === SITE
}

describe('the account prefix a proxy took off', () => {
  it('is put back when the path arrives without it', async () => {
    expect(await answered('public', '/session')).toBe(true)
  })

  it('is put back when the proxy says which prefix it took off', async () => {
    expect(await answered('public', '/session', { 'x-forwarded-prefix': '/api/v1/account' })).toBe(true)
    expect(await answered('public', '/session', { 'x-forwarded-prefix': '/api/v1/account/' })).toBe(true)
  })

  it('leaves a path that has it alone', async () => {
    expect(await answered('public', '/api/v1/account/session')).toBe(true)
    expect(restoredPath('/api/v1/account/session', 'x')).toBe('/api/v1/account/session')
    expect(restoredPath('/api/v1/account/session', '/api/v1/account')).toBe('/api/v1/account/session')
  })

  it('keeps a body through the rewrite', async () => {
    const res = await app('public').request('/errors', { method: 'POST', body: 'not json', headers: { 'content-type': 'application/json' } })
    // Reached the account API's route (which refuses the origin or the body), not the public role's 404 for an unknown path.
    expect(res.status).not.toBe(404)
  })

  it('still answers 404 for what is not an account route', async () => {
    const publicApp = app('public')
    expect((await publicApp.request('/nothing-here')).status).toBe(404)
    expect((await publicApp.request('/nothing-here', { headers: { 'x-forwarded-prefix': '/api/v1/account' } })).status).toBe(404)
    expect((await publicApp.request('/api/pages')).status).toBe(404)
    // The paths the public role serves itself are never moved under the prefix.
    expect((await publicApp.request('/health/live')).status).toBe(200)
    expect((await publicApp.request('/.well-known/security.txt')).status).toBe(200)
  })

  it('never reaches an admin-only route, whatever the header says', async () => {
    const publicApp = app('public')
    for (const path of ['/api/pages', '/api/v1/data/x', '/api/mcp', '/api/auth/login']) {
      const res = await publicApp.request(path, { method: 'POST', headers: { 'x-forwarded-prefix': '/api/v1/account' } })
      expect(res.status, path).toBe(404)
    }
  })

  it('is not done on the admin role, nor on all, which also serves the admin', async () => {
    expect(await answered('admin', '/session')).toBe(false)
    expect(await answered('all', '/session')).toBe(false)
    expect(await answered('admin', '/session', { 'x-forwarded-prefix': '/api/v1/account' })).toBe(false)
  })

  it('matches its own paths exactly, not by their first letters', () => {
    expect(restoredPath('/healthdesk/x', null)).toBe('/api/v1/account/healthdesk/x')
    expect(restoredPath('/health/live/more', null)).toBe('/api/v1/account/health/live/more')
    expect(restoredPath('/health', null)).toBe('/health')
    expect(restoredPath('/health/live', null)).toBe('/health/live')
    expect(restoredPath('/apiary', null)).toBe('/api/v1/account/apiary')
    expect(restoredPath('/uploads/x.png', null)).toBe('/api/v1/account/uploads/x.png')
  })

  it('ignores another declared prefix', () => {
    expect(restoredPath('/session', '/something')).toBe('/session')
    expect(restoredPath('/session', null)).toBe('/api/v1/account/session')
    expect(restoredPath('/', null)).toBe('/')
  })
})
