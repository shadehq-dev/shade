import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing.ts'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory.ts'
import type { Counters } from '../../../kernel/ports.ts'
import { abandonIdempotent, finishIdempotent, hitRateLimit, IDEMPOTENCY_TTL_MS, RATE_LIMIT_UNAVAILABLE, startIdempotent, verifyHmacSignature } from '../../../kernel/protection/protection.ts'

describe('verifyHmacSignature', () => {
  const body = '{"id":"tr_123"}'
  const hex = createHmac('sha256', 'secret').update(body).digest('hex')
  const base64 = createHmac('sha256', 'secret').update(body).digest('base64')

  it('accepts hex, prefixed hex and base64 signatures of the raw body', () => {
    expect(verifyHmacSignature('secret', body, hex)).toBe(true)
    expect(verifyHmacSignature('secret', body, `sha256=${hex}`)).toBe(true)
    expect(verifyHmacSignature('secret', body, base64)).toBe(true)
  })

  it('rejects other bodies, other secrets, garbage and empty secrets', () => {
    expect(verifyHmacSignature('secret', `${body} `, hex)).toBe(false)
    expect(verifyHmacSignature('other', body, hex)).toBe(false)
    expect(verifyHmacSignature('secret', body, 'nope')).toBe(false)
    expect(verifyHmacSignature('', body, createHmac('sha256', '').update(body).digest('hex'))).toBe(false)
  })
})

/*
 * Rate limits count on the counters port (decision 0003 point 3): here the memory ports, which keep the contract the
 * Redis driver keeps (kernel/coordination/contract.ts); on Valkey itself in apps/api/src/routes/rate-limits.test.ts.
 */
describe('rate limits', () => {
  let counters: Counters
  beforeEach(() => {
    counters = memoryCoordination().counters
  })

  it('counts requests per window and starts afresh once the previous window has passed', async () => {
    const now = new Date('2026-10-09T12:00:10Z')
    const results = []
    for (let i = 0; i < 4; i++) results.push(await hitRateLimit(counters, 'login:a', 3, 60_000, now))
    expect(results.map(result => result.allowed)).toEqual([true, true, true, false])
    expect(results.map(result => result.remaining)).toEqual([2, 1, 0, 0])
    expect(results[0]!.resetAt.toISOString()).toBe('2026-10-09T12:01:00.000Z')

    expect((await hitRateLimit(counters, 'login:b', 3, 60_000, now)).allowed).toBe(true) // another client
    expect((await hitRateLimit(counters, 'login:a', 3, 60_000, new Date('2026-10-09T12:02:05Z'))).remaining).toBe(2)
  })

  it('allows no double burst at the edge of a window: the previous window still counts, fading out', async () => {
    const hit = (at: string) => hitRateLimit(counters, 'login:edge', 3, 60_000, new Date(`2026-10-09T${at}Z`))
    for (let i = 0; i < 3; i++) expect((await hit('12:00:59')).allowed).toBe(true)
    // A second later the three are still almost a full window's worth.
    expect((await hit('12:01:01')).allowed).toBe(false)
    // Two thirds into the next window a third of them still count: 3 x 1/3 + 2 (this window) = 3, allowed.
    expect((await hit('12:01:40')).allowed).toBe(true)
    expect((await hit('12:01:41')).allowed).toBe(false)
  })

  it('never lets concurrent requests past the limit', async () => {
    const now = new Date()
    const results = await Promise.all(Array.from({ length: 20 }, () => hitRateLimit(counters, 'burst:a', 5, 60_000, now)))
    expect(results.filter(result => result.allowed)).toHaveLength(5)
  })

  it('keeps each window two windows long on the counters, so the previous one is still there to weigh', async () => {
    const clock = manualClock(Date.parse('2026-10-09T12:00:30Z'))
    const ports = memoryCoordination(clock)
    const hit = () => hitRateLimit(ports.counters, 'login:kept', 3, 60_000, new Date(clock.now()))
    for (let i = 0; i < 3; i++) await hit()
    // Its first hit was half a window in. A second before the next window ends (a window and a half later, past an
    // expiry of one window) its three hits are still there, faded to 3/60 of a hit: 1 + 0.05 leaves 1, not 2.
    await clock.advance(89_000)
    expect(await ports.counters.peek(`login:kept:${Math.floor(Date.parse('2026-10-09T12:00:00Z') / 60_000)}`)).toBe(3)
    expect(await hit()).toMatchObject({ allowed: true, remaining: 1 })
  })

  it('refuses as UNAVAILABLE, counting nothing, without the counters or while they fail (fails closed)', async () => {
    await expect(hitRateLimit(undefined, 'login:none', 3, 60_000)).rejects.toMatchObject({ code: 'UNAVAILABLE', message: RATE_LIMIT_UNAVAILABLE })
    const broken: Counters = {
      hit: async () => { throw new Error('Redis is not connected (reconnecting)') },
      peek: async () => 0,
      reset: async () => {}
    }
    await expect(hitRateLimit(broken, 'login:down', 3, 60_000)).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  })
})

describe.skipIf(!TEST_DATABASE_URL)('idempotency keys', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('runs a keyed request once, replays it, and refuses reuse with another body', async () => {
    expect(await startIdempotent(test.db, 'key-1', 'POST /checkout', 'hash-a')).toEqual({ kind: 'new' })
    expect(await startIdempotent(test.db, 'key-1', 'POST /checkout', 'hash-a')).toEqual({ kind: 'processing' })
    await finishIdempotent(test.db, 'key-1', 'POST /checkout', 201, '{"order":"VS-1"}')
    expect(await startIdempotent(test.db, 'key-1', 'POST /checkout', 'hash-a')).toEqual({ kind: 'replay', status: 201, body: '{"order":"VS-1"}' })
    expect(await startIdempotent(test.db, 'key-1', 'POST /checkout', 'hash-b')).toEqual({ kind: 'mismatch' })
    expect(await startIdempotent(test.db, 'key-1', 'POST /other', 'hash-b')).toEqual({ kind: 'new' })
  })

  it('frees a key after a failure and forgets keys after a day', async () => {
    await startIdempotent(test.db, 'key-2', 'POST /checkout', 'hash-a')
    await abandonIdempotent(test.db, 'key-2', 'POST /checkout')
    expect(await startIdempotent(test.db, 'key-2', 'POST /checkout', 'hash-a')).toEqual({ kind: 'new' })

    await finishIdempotent(test.db, 'key-2', 'POST /checkout', 200, '{}')
    const later = new Date(Date.now() + IDEMPOTENCY_TTL_MS + 60_000)
    expect(await startIdempotent(test.db, 'key-2', 'POST /checkout', 'hash-b', later)).toEqual({ kind: 'new' })
  })
})
