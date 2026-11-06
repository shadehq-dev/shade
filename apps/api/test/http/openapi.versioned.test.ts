import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app'
import { createRuntime } from '../../src/bootstrap/runtime'
import { loadConfig } from '../../src/config'
import { apiDocument } from '../../src/http/openapi'

// apiDocument unchanged but watched, so the test of failed loads can see they reuse its cached document.
vi.mock('../../src/http/openapi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/http/openapi')>()
  return { ...actual, apiDocument: vi.fn(actual.apiDocument) }
})

interface Operation {
  summary: string
  tags: string[]
  parameters?: { name: string, in: string, required: boolean }[]
  requestBody?: { content: Record<string, { schema: unknown }> }
  security?: unknown[]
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
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }))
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

  it('still describes core\'s routes when the plugins could not be loaded, from one cached document, logged once per failure', async () => {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }))
    const outcomes = ['fail', 'fail', 'load', 'fail'] as const
    let call = 0
    Object.assign(runtime, {
      db: test.db,
      plugins: async () => outcomes[call++] === 'load' ? { plugins: [], routes: new Map(), schedules: [] } : Promise.reject(new Error('A plugin failed to load'))
    })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Only the document's own report counts (serveStatic warns about a missing uploads folder here).
    const reported = () => errors.mock.calls.filter(([message]) => String(message).startsWith('[openapi]')).length
    const described = vi.mocked(apiDocument)
    described.mockClear()
    try {
      const api = createApp(runtime)
      for (let i = 0; i < 2; i++) {
        const response = await api.request('/api/v1/openapi.json')
        expect(response.status).toBe(200)
        expect((await response.json() as Document).paths['/api/v1/content/site']?.get).toBeDefined()
      }
      // Both failures pass the same empty plugins array, so apiDocument's cache hits: one document, not two.
      expect(described.mock.calls[1]![1]).toBe(described.mock.calls[0]![1])
      expect(described.mock.results[1]!.value).toBe(described.mock.results[0]!.value)
      // A failure in a row is logged once; a load that works ends it, so the next failure is logged again.
      expect(reported()).toBe(1)
      expect((await api.request('/api/v1/openapi.json')).status).toBe(200)
      expect(reported()).toBe(1)
      expect((await api.request('/api/v1/openapi.json')).status).toBe(200)
      expect(reported()).toBe(2)
    } finally {
      errors.mockRestore()
    }
  })

  it('answers on /api/v1, and the old paths are 404', async () => {
    const api = app()
    expect((await api.request('/api/v1/content/site')).status).toBe(401)
    // The unversioned prefixes are gone (cleanup step 7), and the visitor API's prefix since the user API.
    for (const path of ['/api/public/site', '/api/v1/public/site', '/api/visitor/forms/x/submit', '/api/v1/visitor/forms/x/submit']) expect((await api.request(path, { method: 'POST' })).status).toBe(404)
  })
})
