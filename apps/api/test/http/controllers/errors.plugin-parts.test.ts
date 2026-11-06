import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadPlugins } from '@shadestack/core/plugins'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/tables'
import { Hono } from 'hono'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import slotProbe from '../../../../../shade/test/testing/fixtures/plugins/slot-probe/plugin'
import { createApp } from '../../../src/bootstrap/app'
import { createRuntime } from '../../../src/bootstrap/runtime'
import type { RedisPorts } from '../../../src/redis/driver'
import { memoryRedis } from '../../testing/redis'
import { loadConfig } from '../../../src/config'
import type { AppEnv } from '../../../src/http/env'
import { onError } from '../../../src/http/errors'
import * as errors from '../../../src/http/controllers/errors'

/*
 * POST /api/errors/plugin-parts (decision 0009): what the admin's error boundaries send when a plugin's widget, panel
 * or settings section fails. The platform plan's rule 5 for a new route: an input schema, a body limit, a rate limit,
 * the session routes' origin check. Not audited: the error log is its own record, and holds no personal data.
 */
const report = { plugin: 'slot-probe', part: 'widget', id: 'broken', name: 'Error', message: 'The slot probe widget is broken on purpose', path: '/' }

describe.skipIf(!TEST_DATABASE_URL)('reports of plugins’ admin parts', () => {
  let test: TestDatabase
  let redis: RedisPorts
  beforeAll(async () => {
    await loadPlugins([slotProbe], { db: {} as never, migrate: false })
  })
  afterAll(async () => {
    await loadPlugins([], { db: {} as never, migrate: false })
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each database.
    redis = memoryRedis()
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The route with its own middleware, as `actor` (a signed-in editor by default). */
  function app(actor: unknown = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' }) {
    const ctx = { db: test.db, actor, via: 'admin', rebuild: { request: () => {}, flush: async () => {} }, hooks: { run: async () => {} } }
    return new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('ctx', ctx as never)
        c.set('runtime', { db: test.db, redis, config: { APP_SECRET: 'x'.repeat(32) } } as never)
        await next()
      })
      .onError(onError)
      .post('/api/errors/plugin-parts', errors.reportLimit, errors.partLimit, errors.reportPart)
  }
  const post = (api: Hono<AppEnv>, data: unknown) =>
    api.request('/api/errors/plugin-parts', { method: 'POST', body: typeof data === 'string' ? data : JSON.stringify(data), headers: { 'content-type': 'application/json' } })

  it('records a part an installed plugin has, as that plugin’s error, and answers 204', async () => {
    expect((await post(app(), report)).status).toBe(204)
    expect(await test.db.select({ source: tables.errorLog.source, scope: tables.errorLog.scope }).from(tables.errorLog)).toEqual([{ source: 'plugin:slot-probe', scope: 'widget broken' }])
  })

  it('refuses anyone not signed in, a plugin acting as itself, parts nobody has and input that is off', async () => {
    expect((await post(app(null), report)).status).toBe(401)
    expect((await post(app({ id: '00000000-0000-0000-0000-000000000000', role: 'plugin', name: 'plugin:slot-probe', plugin: 'slot-probe' }), report)).status).toBe(403)
    expect((await post(app(), { ...report, plugin: 'made-up' })).status).toBe(404)
    expect((await post(app(), { ...report, id: 'facts' })).status).toBe(404)
    expect((await post(app(), { ...report, part: 'page' })).status).toBe(422)
    expect((await post(app(), { ...report, path: 'nope' })).status).toBe(422)
    expect((await post(app(), '{nope')).status).toBe(422)
    expect(await test.db.select().from(tables.errorLog)).toEqual([])
  })

  it('takes at most 16 KB, and 30 reports per account in ten minutes', async () => {
    expect((await post(app(), { ...report, stack: 'x'.repeat(17 * 1024) })).status).toBe(422)
    const api = app()
    for (let index = 0; index < 30; index++) expect((await post(api, report)).status).toBe(204)
    const refused = await post(api, report)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBeTruthy()
    // Another account has its own budget.
    expect((await post(app({ id: '22222222-2222-4222-8222-222222222222', role: 'admin', name: 'Ada' }), report)).status).toBe(204)
  })
})

describe('the route among the admin’s routes', () => {
  let dist: string
  beforeAll(() => {
    dist = mkdtempSync(join(tmpdir(), 'shade-admin-'))
    writeFileSync(join(dist, 'index.html'), '<!DOCTYPE html><html></html>')
  })
  afterAll(() => rmSync(dist, { recursive: true, force: true }))

  it('refuses a report another site’s page sends, before anything is read', async () => {
    // postgres.js connects lazily: the origin check answers before the database is touched.
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', ADMIN_DIST: dist, SHADE_API_URL: 'https://admin.example.test' }))
    const api = createApp(Object.assign(runtime, { siteOrigin: async () => 'https://www.example.test', previewOrigin: async () => 'https://www.example.test' }))
    const response = await api.request('/api/errors/plugin-parts', { method: 'POST', body: JSON.stringify(report), headers: { 'content-type': 'application/json', 'origin': 'https://evil.example' } })
    expect(response.status).toBe(403)
  })
})
