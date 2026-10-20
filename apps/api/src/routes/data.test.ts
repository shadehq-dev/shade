import { clearCollections } from '@shadestack/core/collections'
import { createApiToken, createUser, noopHooks, resetPermissions, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../bootstrap/app'
import { registerContentModel } from '../bootstrap/content'
import { createRuntime } from '../bootstrap/runtime'
import { loadConfig } from '../config'

/*
 * Data tokens (decision 0041): another system manages the collections its token was given, read or write, as the
 * token's owner, through /api/v1/data; nothing else.
 */
describe.skipIf(!TEST_DATABASE_URL)('the data API', () => {
  let test: TestDatabase
  let api: ReturnType<typeof createApp>
  let writer: string
  let reader: string

  beforeAll(() => registerContentModel())
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32) }))
    // No plugins: the document adds the visitor routes of those that are on (plugin-visitor-routes.test.ts).
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test', plugins: async () => ({ plugins: [], routes: new Map(), jobs: [] }) })
    api = createApp(runtime)
    const system: ServiceContext = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, deploy: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const owner = await createUser(system, { email: 'crm@example.test', name: 'CRM', role: 'editor', password: 'a-long-enough-password' })
    writer = (await createApiToken(system, { name: 'CRM', scope: 'data', userId: owner.id, grants: { posts: 'write' } })).raw
    reader = (await createApiToken(system, { name: 'Dashboard', scope: 'data', userId: owner.id, grants: { posts: 'read' } })).raw
  })
  afterEach(async () => {
    await test.drop()
  })

  const call = (path: string, token: string | null, init: RequestInit = {}) => api.request(`/api/v1/data${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  })

  it('creates, publishes and reads entries of the collections the token was given', async () => {
    const created = await call('/collections/posts', writer, { method: 'POST', body: JSON.stringify({ data: { title: 'From the CRM', slug: 'from-the-crm', date: '2026-12-01' } }) })
    expect(created.status).toBe(201)
    const { id } = await created.json() as { id: string }
    expect((await call(`/collections/posts/${id}/publish`, writer, { method: 'POST', body: '{}' })).status).toBe(200)
    const list = await (await call('/collections/posts', reader)).json() as { items: { id: string, meta: { status: string } }[] }
    expect(list.items.find(item => item.id === id)?.meta.status).toBe('published')
  })

  it('refuses everything else: other collections, writing with a read grant, no token', async () => {
    expect((await call('/collections/forms', writer)).status).toBe(403)
    expect((await call('/collections/posts', reader, { method: 'POST', body: JSON.stringify({ data: { title: 'No', slug: 'no', date: '2026-12-01' } }) })).status).toBe(403)
    expect((await call('/collections/posts', null)).status).toBe(401)
    // The admin API does not take data tokens.
    expect((await api.request('/api/pages', { headers: { authorization: `Bearer ${writer}` } })).status).toBe(401)
  })

  it('needs collections for a data token, and only for a data token', async () => {
    const system: ServiceContext = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, deploy: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    await expect(createApiToken(system, { name: 'x', scope: 'data', grants: {} })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createApiToken(system, { name: 'x', scope: 'data', grants: { nonsense: 'read' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createApiToken(system, { name: 'x', scope: 'data', grants: { pages: 'read' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createApiToken(system, { name: 'x', scope: 'read', grants: { posts: 'read' } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('is described in the OpenAPI document', async () => {
    const doc = await (await api.request('/api/v1/openapi.json')).json() as { paths: Record<string, Record<string, { tags: string[], security: unknown[] }>> }
    expect(doc.paths['/api/v1/data/collections/{slug}']?.post).toMatchObject({ tags: ['Data'], security: [{ dataToken: [] }] })
  })
})
