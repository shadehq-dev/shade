import { createApiToken, createTeamMember, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../../shade/test/testing/fixtures/plugins/entry-probe/testing.ts'
import { testContext } from '../../../../shade/test/testing/context.ts'
import type { AppEnv } from '../../src/http/env.ts'
import { readOnlyRequest } from '../../src/routes/content.ts'
import { createApp } from '../../src/bootstrap/app.ts'
import { LIMITS } from '../../src/http/limits.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * The content API's routes (routes/content.ts). A search through a collection's list costs what `/search` costs, so it
 * counts against the same `content.search` limit per token (decision 0008 point 12; codebase review F4).
 */
describe('the content API', () => {
  let test: TestDatabase
  let token: string
  let api: ReturnType<typeof createApp>

  beforeAll(async () => {
    test = await createTestDatabase()
    const loaded = await loadEntryProbe(test)
    const runtime = testRuntime({}, { redis: memoryRedis() })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test', plugins: async () => loaded })
    api = createApp(runtime)
    const system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const owner = await createTeamMember(system, { email: 'build@example.test', name: 'Build', role: 'editor', password: 'a-long-enough-password' })
    token = (await createApiToken(system, { name: 'Site', kind: 'read', teamMemberId: owner.id })).raw
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
  })

  const get = (path: string) => api.request(`/api/v1/content${path}`, { headers: { authorization: `Bearer ${token}` } })

  it('never lets a shared cache keep an answer: private, no-store, on a refusal too (decision 0016 point 11.4)', async () => {
    const site = await get('/site')
    expect(site.status).toBe(200)
    expect(site.headers.get('cache-control')).toBe('private, no-store')
    expect((await get(`/collections/${POSTS}`)).headers.get('cache-control')).toBe('private, no-store')
    const refused = await api.request('/api/v1/content/site')
    expect(refused.status).toBe(401)
    expect(refused.headers.get('cache-control')).toBe('private, no-store')
  })

  it('rolls a read back quietly when its handler failed: the handler\'s error is the one answer', async () => {
    const errors: unknown[] = []
    const app = new Hono<AppEnv>()
    app.onError((error, c) => {
      errors.push(error)
      return c.text('failed', 500)
    })
    app.use(async (c, next) => {
      c.set('ctx', testContext(test.db))
      await next()
    })
    app.get('/fails', readOnlyRequest, async (c) => {
      await c.var.ctx.db.execute(sql`select 1 / 0`)
      return c.text('read')
    })
    app.get('/reads', readOnlyRequest, async c => c.json(await c.var.ctx.db.execute(sql`select 1 as one`)))
    expect((await app.request('/fails')).status).toBe(500)
    expect(errors).toHaveLength(1)
    expect((await app.request('/reads')).status).toBe(200)
    expect(errors).toHaveLength(1)
  })

  it('counts a search through a collection list against the search limit, and only a search', async () => {
    const statuses: number[] = []
    for (let i = 0; i < LIMITS.contentSearch.limit; i++) statuses.push((await get(`/collections/${POSTS}?search=nieuws`)).status)
    expect(new Set(statuses)).toEqual(new Set([200]))
    expect((await get(`/collections/${POSTS}?search=nieuws`)).status).toBe(429)
    expect((await get(`/collections/${POSTS}`)).status).toBe(200)
  })
})
