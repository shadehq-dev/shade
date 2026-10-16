import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadecms/shade/db/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../bootstrap/app'
import { createRuntime } from '../bootstrap/runtime'
import { loadConfig } from '../config'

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

describe.skipIf(!TEST_DATABASE_URL)('the versioned API and its OpenAPI document (decision 0039)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32) }))
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test' })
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

    const submit = doc.paths['/api/v1/visitor/forms/{id}/submit']!.post!
    expect(submit.tags).toEqual(['Visitor'])
    expect(submit.security).toEqual([])
    expect(submit.requestBody?.content['application/json']?.schema).toMatchObject({ type: 'object' })

    // Only v1 is described; the unversioned aliases and the plugins' own routes are not.
    expect(Object.keys(doc.paths).every(path => path.startsWith('/api/v1/'))).toBe(true)
    expect(Object.keys(doc.paths).some(path => path.startsWith('/api/v1/visitor/{name}'))).toBe(false)
  })

  it('answers on /api/v1 and on the old paths', async () => {
    const api = app()
    expect((await api.request('/api/v1/content/site')).status).toBe(401)
    // The unversioned prefixes are gone (cleanup step 7).
    for (const path of ['/api/public/site', '/api/v1/public/site', '/api/visitor/analytics/hit']) expect((await api.request(path, { method: 'POST' })).status).toBe(404)
    for (const path of ['/api/v1/visitor/analytics/hit']) {
      expect((await api.request(path, { method: 'POST', body: 'not json', headers: { 'x-forwarded-for': '203.0.113.9' } })).status).toBe(204)
    }
  })
})
