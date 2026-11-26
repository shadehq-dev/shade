import { createApiToken, createTeamMember, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadEntryProbe, NOTES, PAGES, POSTS, resetEntryProbe } from '../../../../shade/test/testing/fixtures/plugins/entry-probe/testing.ts'
import { createApp } from '../../src/bootstrap/app.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

type Schema = Record<string, unknown> & { properties?: Record<string, Schema>, oneOf?: Schema[], anyOf?: Schema[], items?: Schema }
interface Operation { responses: Record<string, { content?: Record<string, { schema: Schema }> }> }
interface Document { paths: Record<string, Record<string, Operation>> }

const ENTRY = '/api/v1/content/collections/{slug}/{idOrSlug}'
const LIST = '/api/v1/content/collections/{slug}'

const answerOf = (doc: Document, path: string) => doc.paths[path]!.get!.responses['2XX']!.content?.['application/json']?.schema
const variantsOf = (schema: Schema) => schema.oneOf ?? schema.anyOf ?? [schema]
const slugsOf = (schema: Schema) => variantsOf(schema).map(variant => variant.properties!.collection!.const)

/*
 * The OpenAPI document with a read token (KA17, decision 0003 point 16): the content API's collection reads answer
 * each public collection's published entry, so a frontend's types can be written from it (`shade-types`). Without a
 * token the document is as before: an instance's content model is shown only to a token that may read it.
 */
describe('the OpenAPI document with a read token', () => {
  let test: TestDatabase
  let token: string
  let api: ReturnType<typeof createApp>

  beforeAll(async () => {
    test = await createTestDatabase()
    const loaded = await loadEntryProbe(test.db)
    const runtime = testRuntime({}, { redis: memoryRedis() })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test', plugins: async () => loaded })
    api = createApp(runtime)
    const system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const owner = await createTeamMember(system, { email: 'types@example.test', name: 'Types', role: 'editor', password: 'a-long-enough-password' })
    token = (await createApiToken(system, { name: 'Site', kind: 'read', teamMemberId: owner.id })).raw
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
  })

  const openapi = (headers: Record<string, string> = {}) => api.request('/api/v1/openapi.json', { headers })

  it('describes no collection without a token', async () => {
    const response = await openapi()
    expect(response.status).toBe(200)
    const doc = await response.json() as Document
    expect(answerOf(doc, ENTRY)).toBeUndefined()
    expect(answerOf(doc, LIST)).toBeUndefined()
  })

  it('answers each public collection\'s published entry to a read token, and lets no shared cache keep it', async () => {
    const response = await openapi({ authorization: `Bearer ${token}` })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const doc = await response.json() as Document

    const entry = answerOf(doc, ENTRY)!
    expect(slugsOf(entry)).toEqual(expect.arrayContaining([PAGES, POSTS, NOTES]))
    const notes = variantsOf(entry).find(variant => variant.properties!.collection!.const === NOTES)!
    expect(Object.keys(notes.properties!)).toEqual(['id', 'collection', 'data', 'media', 'links', 'publishedAt', 'updatedAt'])
    expect(Object.keys(notes.properties!.data!.properties!)).toEqual(['title', 'rank', 'score', 'price', 'page'])

    const list = answerOf(doc, LIST)!
    expect(Object.keys(list.properties!)).toEqual(['items', 'total', 'page', 'perPage'])
    expect(slugsOf(list.properties!.items!.items!)).toEqual(slugsOf(entry))

    // The document without a token is unchanged by one that was given a token.
    expect(answerOf(await (await openapi()).json() as Document, ENTRY)).toBeUndefined()
  })

  it('refuses a token that is not valid', async () => {
    expect((await openapi({ authorization: 'Bearer not-a-token' })).status).toBe(401)
  })
})
