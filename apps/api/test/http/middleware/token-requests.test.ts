import { clientKey, createApiToken, type TokenCall } from '@shadestack/core/services'
import * as tables from '@shadestack/core/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withSession, withToken } from '../../../src/http/middleware/auth.ts'
import { recordTokenRequests } from '../../../src/http/middleware/token-requests.ts'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'

/*
 * Each answered call of a token is handed to the runtime's buffer of tokens' calls (decision 0006 point 12; KA9): the
 * route's pattern, never the path or the query; the client's keyed hash, never the IP; nothing for a call without a
 * token, and the request never fails because of it.
 */

const SECRET = 'x'.repeat(32)
const IP = '203.0.113.7'

describe.skipIf(!TEST_DATABASE_URL)('recording tokens\' calls', () => {
  let test: TestDatabase
  let read: { id: string, raw: string }
  let automation: { id: string, raw: string }

  beforeAll(async () => {
    test = await createTestDatabase()
    const [admin] = await test.db.insert(tables.teamMembers).values({ email: 'calls@example.test', name: 'Admin', role: 'admin' }).returning()
    const ctx = { db: test.db, actor: { id: admin!.id, role: 'admin', name: 'Admin' }, via: 'admin', hooks: { run: async () => {} } } as never
    const made = await createApiToken(ctx, { name: 'site', kind: 'read' })
    read = { id: made.token.id, raw: made.raw }
    const script = await createApiToken(ctx, { name: 'script', kind: 'automation', actions: ['media.read'], expiresAt: new Date(Date.now() + 86_400_000).toISOString() })
    automation = { id: script.token.id, raw: script.raw }
  })
  afterAll(async () => {
    await test.drop()
  })

  function app(record: (call: TokenCall) => void) {
    const runtime = {
      db: test.db,
      config: { APP_SECRET: SECRET, apiUrl: 'https://admin.example.test', adminUrl: 'https://admin.example.test' },
      hooks: { run: async () => {} },
      reportError: async () => {},
      tokenRequests: { record, flush: async () => {} }
    } as unknown as Runtime
    return new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .use(recordTokenRequests())
      .onError(onError)
      .get('/api/v1/content/items/:id', withToken('read'), c => c.json({ ok: true }))
      .get('/api/v1/content/missing/:id', withToken('read'), () => {
        throw new Error('boom')
      })
      .get('/api/forms/:id', withSession({ tokens: true }), c => c.json({ ok: true }))
      .get('/open', c => c.json({ ok: true }))
  }

  it('hands each call of a token over with its fields, never the IP, the path or the query', async () => {
    const calls: TokenCall[] = []
    const response = await app(call => void calls.push(call)).request('/api/v1/content/items/6f1c2d3e-aaaa-4bbb-8ccc-1234567890ab?email=eva@example.org', {
      headers: { 'authorization': `Bearer ${read.raw}`, 'x-forwarded-for': IP }
    })
    expect(response.status).toBe(200)
    expect(calls).toEqual([{
      tokenId: read.id,
      at: expect.any(Date),
      method: 'GET',
      route: '/api/v1/content/items/:id',
      status: 200,
      durationMs: expect.any(Number),
      clientKey: clientKey(SECRET, IP)
    }])
    expect(JSON.stringify(calls)).not.toMatch(/203\.0\.113|6f1c2d3e|eva@example|shd_/)
  })

  it('records a failed call\'s status, and an automation token\'s call on the admin API', async () => {
    const calls: TokenCall[] = []
    const server = app(call => void calls.push(call))
    expect((await server.request('/api/v1/content/missing/1', { headers: { authorization: `Bearer ${read.raw}` } })).status).toBe(500)
    expect((await server.request('/api/forms/1', { headers: { authorization: `Bearer ${automation.raw}` } })).status).toBe(200)
    expect(calls.map(call => [call.tokenId, call.route, call.status])).toEqual([
      [read.id, '/api/v1/content/missing/:id', 500],
      [automation.id, '/api/forms/:id', 200]
    ])
    expect(calls[0]!.clientKey).toBeNull()
  })

  it('records nothing without a token, or for a token it refused', async () => {
    const calls: TokenCall[] = []
    const server = app(call => void calls.push(call))
    expect((await server.request('/open')).status).toBe(200)
    expect((await server.request('/api/v1/content/items/1', { headers: { authorization: 'Bearer shd_unknown' } })).status).toBe(401)
    expect(calls).toEqual([])
  })

  it('never fails a request when recording fails', async () => {
    const response = await app(() => {
      throw new Error('the buffer broke')
    }).request('/api/v1/content/items/1', { headers: { authorization: `Bearer ${read.raw}` } })
    expect(response.status).toBe(200)
  })
})
