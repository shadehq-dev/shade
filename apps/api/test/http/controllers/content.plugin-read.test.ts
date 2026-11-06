import { createApiToken, createTeamMember, noopHooks, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { definePlugin, type LoadedPlugins } from '@shadestack/core/plugins'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// A plugin with read models only, loaded with core's entry-probe fixture as the other API tests load plugins.
import { loadEntryProbe, resetEntryProbe } from '../../../../../shade/test/testing/fixtures/plugins/entry-probe/testing'
import { createApp } from '../../../src/bootstrap/app'
import { createRuntime } from '../../../src/bootstrap/runtime'
import { loadConfig } from '../../../src/config'

/*
 * A plugin's read models on the real app (decision 0013): `GET /api/v1/content/<plugin><path>` with a read token, under
 * the plugin's own prefix only, 404 for a path nothing serves; JSON, or the plugin's own answer of an allowed type, never cached and never sniffed. A plugin's
 * "not found" stays one; a redirect or another status from a read model is an error, never sent on.
 */
const shelf = definePlugin({
  name: 'shelf',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: read models',
  uses: ['content.read'],
  // Served under the plugin's prefix: /api/v1/content/shelf/books, …
  read: {
    routes: [
      { path: '/books', summary: 'JSON', handler: async () => ({ books: 3 }) },
      { path: '/shelf.css', summary: 'A stylesheet', handler: async () => new Response('.shelf{color:red}', { headers: { 'content-type': 'text/css; charset=utf-8', 'set-cookie': 'a=b' } }) },
      { path: '/missing', summary: 'Not found', handler: async () => new Response('No such shelf', { status: 404, headers: { 'content-type': 'text/plain' } }) },
      { path: '/moved', summary: 'A redirect', handler: async () => new Response('', { status: 302, headers: { 'content-type': 'text/plain', 'location': 'https://elsewhere.example.test/' } }) },
      { path: '/broken', summary: 'An error of its own', handler: async () => new Response('Oops', { status: 503, headers: { 'content-type': 'text/plain' } }) },
      { path: '/page', summary: 'HTML', handler: async () => new Response('<b>hi</b>', { headers: { 'content-type': 'text/html' } }) }
    ]
  }
})

describe.skipIf(!TEST_DATABASE_URL)('a plugin\'s read models on the read API', () => {
  let test: TestDatabase
  let loaded: LoadedPlugins
  let token: string
  let api: ReturnType<typeof createApp>

  beforeAll(async () => {
    test = await createTestDatabase()
    loaded = await loadEntryProbe(test.db, { plugins: [shelf] })
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }))
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test', plugins: async () => loaded })
    api = createApp(runtime)
    const system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const owner = await createTeamMember(system, { email: 'build@example.test', name: 'Build', role: 'editor', password: 'a-long-enough-password' })
    token = (await createApiToken(system, { name: 'Site', kind: 'read', userId: owner.id })).raw
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
  })

  const get = (path: string, withToken = true) => api.request(`/api/v1/content${path}`, { headers: withToken ? { authorization: `Bearer ${token}` } : {} })

  it('answers JSON and its own allowed answers, never cached and never sniffed, with a read token only', async () => {
    const json = await get('/shelf/books')
    expect(json.status).toBe(200)
    expect(await json.json()).toEqual({ books: 3 })
    const css = await get('/shelf/shelf.css')
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8')
    expect(css.headers.get('cache-control')).toBe('no-store')
    expect(css.headers.get('x-content-type-options')).toBe('nosniff')
    // Only the headers core sets: none of the plugin's own (a cookie).
    expect(css.headers.get('set-cookie')).toBeNull()
    expect(await css.text()).toBe('.shelf{color:red}')
    expect((await get('/shelf/books', false)).status).toBe(401)
  })

  it('is 404 for a path nothing serves, and keeps a read model\'s own 404', async () => {
    const unknown = await get('/nothing/here')
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toMatchObject({ error: { code: 'NOT_FOUND' } })
    // Only under the plugin's prefix: core knows no plugin's paths without it.
    expect((await get('/books')).status).toBe(404)
    expect((await get('/shelf.css')).status).toBe(404)
    const missing = await get('/shelf/missing')
    expect(missing.status).toBe(404)
    expect(await missing.text()).toBe('No such shelf')
  })

  it('never sends on a redirect, another status or a type off the allow-list', async () => {
    for (const path of ['/shelf/moved', '/shelf/broken', '/shelf/page']) {
      const response = await get(path)
      expect(response.status, path).toBe(500)
      expect(response.headers.get('location'), path).toBeNull()
    }
  })

  it('describes each read model at its plugin\'s prefix in the OpenAPI document', async () => {
    const paths = Object.keys((await (await api.request('/api/v1/openapi.json')).json() as { paths: Record<string, unknown> }).paths)
    expect(paths).toContain('/api/v1/content/shelf/books')
    expect(paths).not.toContain('/api/v1/content/books')
  })
})
