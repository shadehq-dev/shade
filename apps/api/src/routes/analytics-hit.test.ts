import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadecms/shade/db/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../bootstrap/app'
import { loadConfig } from '../config'
import { createRuntime } from '../bootstrap/runtime'

describe.skipIf(!TEST_DATABASE_URL)('analytics hit route', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The real app, on the test database (the rate limiter and the counter use it). */
  function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32) }))
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test' })
    return createApp(runtime)
  }

  it('answers 204 whatever the body, as decision 0012 says', async () => {
    const api = app()
    for (const body of ['not json', '', '{"path":"/"}', '{"path":42}']) {
      const res = await api.request('/api/v1/visitor/analytics/hit', { method: 'POST', body, headers: { 'content-type': 'text/plain', 'user-agent': 'Mozilla/5.0', 'x-forwarded-for': '203.0.113.9' } })
      expect(res.status).toBe(204)
    }
  })

  it('serves the script other sites include, loadable from any origin (decision 0041)', async () => {
    const response = await app().request('/api/v1/visitor/analytics/script.js')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/javascript')
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(await response.text()).toContain('/api/v1/visitor/analytics/hit')
  })
})
