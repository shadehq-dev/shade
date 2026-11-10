import { createApiToken, SYSTEM_ACTOR_ID } from '@shadestack/core/services'
import * as tables from '@shadestack/core/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withToken } from '../../../src/http/middleware/auth.ts'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'

/** The MCP endpoint's token check (the route itself is mounted behind it in app.ts). */
describe.skipIf(!TEST_DATABASE_URL)('MCP endpoint tokens', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  function app() {
    const runtime = { db: test.db, config: { apiUrl: 'https://admin.example.test', adminUrl: 'https://admin.example.test' }, hooks: { run: async () => {} } } as unknown as Runtime
    return new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .onError(onError)
      .use('/api/mcp', withToken('mcp'))
      .post('/api/mcp', c => c.json({ actor: c.var.ctx.actor?.role }))
  }

  /**
   * A token of `kind` made by the API for a new AI user; with `role: 'editor'` the user is then changed to an editor
   * behind the API's back (the API would revoke the token), as a stale token would be.
   */
  async function tokenFor(role: 'ai' | 'editor', kind: 'mcp' | 'read'): Promise<string> {
    const [user] = await test.db.insert(tables.teamMembers).values({ email: `${role}-${kind}@example.test`, name: role, role: 'ai' }).returning()
    const admin = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'admin', hooks: { run: async () => {} } } as never
    const { raw } = await createApiToken(admin, { name: 'test', kind, userId: user!.id })
    if (role === 'editor') await test.db.$client`update team_members set role = 'editor' where id = ${user!.id}`
    return raw
  }
  const call = (token: string) => app().request('/api/mcp', { method: 'POST', headers: { 'authorization': `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })

  it('lets an AI user in with an mcp token', async () => {
    const response = await call(await tokenFor('ai', 'mcp'))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ actor: 'ai' })
  })

  it('refuses an mcp token of a user who is not an AI user (401)', async () => {
    expect((await call(await tokenFor('editor', 'mcp'))).status).toBe(401)
  })

  it('refuses a read token at the MCP endpoint (401)', async () => {
    expect((await call(await tokenFor('ai', 'read'))).status).toBe(401)
  })
})
