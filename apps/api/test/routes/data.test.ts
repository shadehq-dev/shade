// Collections with tables beside forms (decision 0013: the built-in collections are forms only): the entry-probe fixture's.
import { loadEntryProbe, resetEntryProbe } from '../../../../shade/test/testing/fixtures/plugins/entry-probe/testing'
import { createApiToken, createTeamMember, noopHooks, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app'
import { createRuntime } from '../../src/bootstrap/runtime'
import { loadConfig } from '../../src/config'

/*
 * Data tokens (decision 0006): another system manages the collections its token was given, read or write, as the
 * token's owner, through /api/v1/data; nothing else.
 */
describe.skipIf(!TEST_DATABASE_URL)('the data API', () => {
  let test: TestDatabase
  let api: ReturnType<typeof createApp>
  let writer: string
  let reader: string

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }))
    // No plugins: the document adds the public and user routes of those that are on (plugin-user-routes.test.ts).
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test', plugins: async () => ({ plugins: [], routes: new Map(), schedules: [] }) })
    api = createApp(runtime)
    const system: ServiceContext = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const owner = await createTeamMember(system, { email: 'crm@example.test', name: 'CRM', role: 'editor', password: 'a-long-enough-password' })
    writer = (await createApiToken(system, { name: 'CRM', kind: 'data', userId: owner.id, grants: { 'entry-probe-posts': 'write' } })).raw
    reader = (await createApiToken(system, { name: 'Dashboard', kind: 'data', userId: owner.id, grants: { 'entry-probe-posts': 'read' } })).raw
  })
  afterEach(async () => {
    await test.drop()
  })

  const call = (path: string, token: string | null, init: RequestInit = {}) => api.request(`/api/v1/data${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  })

  it('creates, publishes and reads entries of the collections the token was given', async () => {
    const created = await call('/collections/entry-probe-posts', writer, { method: 'POST', body: JSON.stringify({ data: { title: 'From the CRM', slug: 'from-the-crm', date: '2026-12-01' } }) })
    expect(created.status).toBe(201)
    const { id } = await created.json() as { id: string }
    expect((await call(`/collections/entry-probe-posts/${id}/publish`, writer, { method: 'POST', body: '{}' })).status).toBe(200)
    const list = await (await call('/collections/entry-probe-posts', reader)).json() as { items: { id: string, meta: { status: string } }[] }
    expect(list.items.find(item => item.id === id)?.meta.status).toBe('published')
  })

  it('refuses everything else: other collections, writing with a read grant, no token', async () => {
    expect((await call('/collections/forms', writer)).status).toBe(403)
    expect((await call('/collections/entry-probe-posts', reader, { method: 'POST', body: JSON.stringify({ data: { title: 'No', slug: 'no', date: '2026-12-01' } }) })).status).toBe(403)
    expect((await call('/collections/entry-probe-posts', null)).status).toBe(401)
    // The admin API does not take data tokens.
    expect((await api.request('/api/media', { headers: { authorization: `Bearer ${writer}` } })).status).toBe(401)
  })

  it('needs collections for a data token, and only for a data token', async () => {
    const system: ServiceContext = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    await expect(createApiToken(system, { name: 'x', kind: 'data', grants: {} })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createApiToken(system, { name: 'x', kind: 'data', grants: { nonsense: 'read' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Entries with an address of their own (a website's pages, `linkable`) are the site's, never a data token's.
    await expect(createApiToken(system, { name: 'x', kind: 'data', grants: { 'entry-probe-pages': 'read' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createApiToken(system, { name: 'x', kind: 'read', grants: { 'entry-probe-posts': 'read' } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('is described in the OpenAPI document', async () => {
    const doc = await (await api.request('/api/v1/openapi.json')).json() as { paths: Record<string, Record<string, { tags: string[], security: unknown[] }>> }
    expect(doc.paths['/api/v1/data/collections/{slug}']?.post).toMatchObject({ tags: ['Data'], security: [{ dataToken: [] }] })
  })
})
