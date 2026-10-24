import { clearCollections } from '@shadestack/core/collections'
import { createApiToken, createTeamMember, noopHooks, resetPermissions, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../bootstrap/app'
import { registerContentModel } from '../bootstrap/content'
import { createRuntime } from '../bootstrap/runtime'
import { loadConfig } from '../config'

/*
 * Blocks as data (decision 0017): another framework gets every block type with its props as JSON Schema, with a read
 * token. The theme as CSS variables is the website plugin's read model (`/theme.css`, decision 0013).
 */
describe.skipIf(!TEST_DATABASE_URL)('blocks for other frameworks', () => {
  let test: TestDatabase
  let api: ReturnType<typeof createApp>
  let token: string

  beforeAll(() => registerContentModel())
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }))
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test' })
    api = createApp(runtime)
    const system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const owner = await createTeamMember(system, { email: 'build@example.test', name: 'Build', role: 'editor', password: 'a-long-enough-password' })
    token = (await createApiToken(system, { name: 'Next.js site', kind: 'read', userId: owner.id })).raw
  })
  afterEach(async () => {
    await test.drop()
  })

  const get = (path: string, withToken = true) => api.request(`/api/v1/content${path}`, { headers: withToken ? { authorization: `Bearer ${token}` } : {} })

  it('lists every block type with its props as JSON Schema', async () => {
    const response = await get('/blocks')
    expect(response.status).toBe(200)
    const blocks = await response.json() as { type: string, variants: { value: string }[], fields: { name: string }[], propsSchema: { type: string, properties: Record<string, unknown>, required: string[] } }[]
    const hero = blocks.find(block => block.type === 'hero')!
    expect(hero.variants.map(variant => variant.value)).toEqual(['centered', 'split', 'background'])
    expect(hero.fields.map(field => field.name)).toContain('headline')
    expect(hero.propsSchema).toMatchObject({ type: 'object', properties: { headline: { type: 'string', minLength: 1, maxLength: 120 } } })
    expect(hero.propsSchema.required).toContain('headline')
    expect((await get('/blocks', false)).status).toBe(401)
  })

  it('has no theme of its own: without a plugin that keeps one, /theme.css is no read model', async () => {
    const response = await get('/theme.css')
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } })
  })
})
