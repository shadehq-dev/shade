import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createTokenRequestLog, listTokenRequests, TOKEN_REQUESTS_KEPT, writeTokenRequests, type TokenCall } from '../../../../features/team/server/token-requests.ts'
import { captureLog } from '../../../testing/log.ts'

/*
 * A token's recent calls (decision 0006 point 12; KA9): written in batches off the request's path, at most a number per
 * token, listed for admins newest first by status class.
 */

describe.skipIf(!TEST_DATABASE_URL)('token requests', () => {
  let test: TestDatabase
  let tokenId: string
  let otherId: string

  beforeAll(async () => {
    test = await createTestDatabase()
    const [user] = await test.db.insert(tables.teamMembers).values({ email: 'calls@example.org', name: 'Calls', role: 'admin' }).returning()
    const token = (name: string) => ({ userId: user!.id, name, tokenHash: name, prefix: name, kind: 'read' as const })
    const [one, two] = await test.db.insert(tables.apiTokens).values([token('one'), token('two')]).returning()
    tokenId = one!.id
    otherId = two!.id
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.apiTokenRequests)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: role },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const call = (overrides: Partial<TokenCall> = {}): TokenCall => ({
    tokenId,
    at: new Date('2026-11-14T10:00:00Z'),
    method: 'GET',
    route: '/api/v1/content/collections/:slug/entries',
    status: 200,
    durationMs: 12,
    clientKey: 'k'.repeat(32),
    ...overrides
  })

  const rowsOf = (id: string) => test.db.select().from(tables.apiTokenRequests).where(eq(tables.apiTokenRequests.tokenId, id))

  it('writes a token\'s calls with their fields, and skips a token that is gone', async () => {
    const gone = '6f1c2d3e-aaaa-4bbb-8ccc-1234567890ab'
    expect(await writeTokenRequests(test.db, [call(), call({ tokenId: gone })])).toBe(1)
    expect(await rowsOf(tokenId)).toEqual([expect.objectContaining({
      tokenId,
      at: new Date('2026-11-14T10:00:00Z'),
      method: 'GET',
      route: '/api/v1/content/collections/:slug/entries',
      status: 200,
      durationMs: 12,
      clientKey: 'k'.repeat(32)
    })])
  })

  it('keeps at most the newest calls per token, by default 10,000', async () => {
    expect(TOKEN_REQUESTS_KEPT).toBe(10_000)
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 14, 10, minute))
    await writeTokenRequests(test.db, [1, 2, 3].map(minute => call({ at: at(minute) })), 3)
    await writeTokenRequests(test.db, [call({ tokenId: otherId, at: at(0) })], 3)
    await writeTokenRequests(test.db, [4, 5].map(minute => call({ at: at(minute) })), 3)
    expect((await rowsOf(tokenId)).map(row => row.at.getUTCMinutes()).sort()).toEqual([3, 4, 5])
    // Another token's calls are its own.
    expect(await rowsOf(otherId)).toHaveLength(1)
  })

  it('buffers calls and writes them in one batch after a while, or once enough are waiting', async () => {
    const calls = createTokenRequestLog({ db: test.db, flushMs: 60_000, batchRows: 3 })
    calls.record(call())
    calls.record(call())
    // Nothing written on the request's path.
    expect(await rowsOf(tokenId)).toHaveLength(0)
    calls.record(call())
    await calls.flush()
    expect(await rowsOf(tokenId)).toHaveLength(3)

    const timed = createTokenRequestLog({ db: test.db, flushMs: 20, batchRows: 100 })
    timed.record(call())
    await expect.poll(async () => (await rowsOf(tokenId)).length).toBe(4)
  })

  it('writes what waits when the container stops', async () => {
    const calls = createTokenRequestLog({ db: test.db, flushMs: 60_000, batchRows: 100 })
    calls.record(call())
    calls.record(call({ status: 404 }))
    await calls.flush()
    expect((await rowsOf(tokenId)).map(row => row.status).sort()).toEqual([200, 404])
  })

  it('logs a failed write and goes on: recording never throws, the next batch is written', async () => {
    const { lines, restore } = captureLog()
    try {
      const calls = createTokenRequestLog({ db: test.db, flushMs: 60_000, batchRows: 100 })
      // A status outside smallint's range: Postgres refuses the batch.
      calls.record(call({ status: 70_000 }))
      await expect(calls.flush()).resolves.toBeUndefined()
      expect(lines).toContainEqual(expect.objectContaining({ level: 'error', msg: 'could not write tokens\' calls', calls: 1 }))
      calls.record(call())
      await calls.flush()
      expect(await rowsOf(tokenId)).toHaveLength(1)
    } finally {
      restore()
    }
  })

  it('holds a bounded number of calls in memory, dropping the rest with a warning', async () => {
    const { lines, restore } = captureLog()
    try {
      const calls = createTokenRequestLog({ db: test.db, flushMs: 60_000, batchRows: 100, maxBuffered: 2 })
      for (let i = 0; i < 5; i++) calls.record(call())
      await calls.flush()
      expect(await rowsOf(tokenId)).toHaveLength(2)
      expect(lines).toContainEqual(expect.objectContaining({ level: 'warn', msg: 'tokens\' calls dropped: too many waiting to be written', dropped: 3 }))
    } finally {
      restore()
    }
  })

  it('lists a token\'s calls for admins, newest first, by status class and page', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 14, 10, minute))
    await writeTokenRequests(test.db, [
      call({ at: at(1), status: 200 }),
      call({ at: at(2), status: 401 }),
      call({ at: at(3), status: 503, method: 'POST', route: '/api/v1/data/collections/:slug/entries', durationMs: 900 }),
      call({ at: at(4), status: 204 }),
      call({ tokenId: otherId, at: at(5), status: 200 })
    ])
    const all = await listTokenRequests(ctx(), tokenId, {})
    expect(all.total).toBe(4)
    expect(all.items.map(item => item.status)).toEqual([204, 503, 401, 200])
    expect(all.items[1]).toEqual({ id: expect.any(String), at: at(3).toISOString(), method: 'POST', route: '/api/v1/data/collections/:slug/entries', status: 503, durationMs: 900 })
    // The client's hash is never shown.
    expect(all.items[0]).not.toHaveProperty('clientKey')
    expect((await listTokenRequests(ctx(), tokenId, { status: '2xx' })).items.map(item => item.status)).toEqual([204, 200])
    expect((await listTokenRequests(ctx(), tokenId, { status: '4xx' })).items.map(item => item.status)).toEqual([401])
    expect((await listTokenRequests(ctx(), tokenId, { status: '5xx' })).items.map(item => item.status)).toEqual([503])
    const second = await listTokenRequests(ctx(), tokenId, { page: 2, perPage: 3 })
    expect(second).toMatchObject({ total: 4, page: 2, perPage: 3 })
    expect(second.items.map(item => item.status)).toEqual([200])

    await expect(listTokenRequests(ctx('editor'), tokenId, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listTokenRequests(ctx(), 'not-a-token', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(listTokenRequests(ctx(), '6f1c2d3e-aaaa-4bbb-8ccc-1234567890ab', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(listTokenRequests(ctx(), tokenId, { status: '3xx' as never })).rejects.toMatchObject({ code: 'VALIDATION' })
  })
})
