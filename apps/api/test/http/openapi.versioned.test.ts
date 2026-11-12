import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import { testRuntime } from '../testing/runtime.ts'

interface Operation {
  summary: string
  tags: string[]
  parameters?: { name: string, in: string, required: boolean }[]
  requestBody?: { content: Record<string, { schema: unknown }> }
  security?: unknown[]
  responses: Record<string, { description: string, headers?: Record<string, unknown> }>
}
interface Document {
  openapi: string
  info: { title: string, version: string }
  paths: Record<string, Record<string, Operation>>
}

describe.skipIf(!TEST_DATABASE_URL)('the versioned API and its OpenAPI document (decision 0004)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  function app() {
    const runtime = testRuntime()
    // No plugins: the document adds the public and user routes of those that are on (plugin-user-routes.test.ts).
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test', plugins: async () => ({ plugins: [], routes: new Map(), schedules: [] }) })
    return createApp(runtime)
  }

  it('describes the public and visitor routes of v1, from the schemas the routes parse with', async () => {
    const response = await app().request('/api/v1/openapi.json')
    expect(response.status).toBe(200)
    const doc = await response.json() as Document
    expect(doc).toMatchObject({ openapi: '3.1.0', info: { title: 'SHADE API', version: '1' } })

    const site = doc.paths['/api/v1/content/site']!.get!
    expect(site.tags).toEqual(['Content'])
    expect(site.security).toEqual([{ readToken: [] }])
    expect(site.parameters).toEqual([expect.objectContaining({ name: 'locale', in: 'query', required: false })])
    // The server's own answers are described too: 500 with INTERNAL, 503 with UNAVAILABLE and Retry-After.
    expect(Object.keys(site.responses).sort()).toEqual(['2XX', '4XX', '500', '503'])
    expect(site.responses['500']!.description).toContain('INTERNAL')
    expect(site.responses['503']!.headers).toHaveProperty('Retry-After')

    const entry = doc.paths['/api/v1/content/collections/{slug}/{idOrSlug}']!.get!
    expect(entry.parameters?.filter(parameter => parameter.in === 'path').map(parameter => [parameter.name, parameter.required])).toEqual([['slug', true], ['idOrSlug', true]])

    const submit = doc.paths['/api/v1/user/forms/{id}/submit']!.post!
    expect(submit.tags).toEqual(['User'])
    expect(submit.security).toEqual([])
    expect(submit.requestBody?.content['application/json']?.schema).toMatchObject({ type: 'object' })

    // Only v1 is described, not the unversioned aliases nor the plugins' catch-all (their routes are, one by one).
    expect(Object.keys(doc.paths).every(path => path.startsWith('/api/v1/'))).toBe(true)
    expect(Object.keys(doc.paths).some(path => path.startsWith('/api/v1/user/{name}'))).toBe(false)
  })

  it('answers on /api/v1, and the old paths are 404', async () => {
    const api = app()
    expect((await api.request('/api/v1/content/site')).status).toBe(401)
    // The unversioned prefixes are gone (cleanup step 7), and the visitor API's prefix since the user API.
    for (const path of ['/api/public/site', '/api/v1/public/site', '/api/visitor/forms/x/submit', '/api/v1/visitor/forms/x/submit']) expect((await api.request(path, { method: 'POST' })).status).toBe(404)
  })
})
