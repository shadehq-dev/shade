import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing.ts'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory.ts'
import type { Counters } from '../../../kernel/ports.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { abandonIdempotent, clientKey, finishIdempotent, hitRateLimit, IDEMPOTENCY_STALE_MS, IDEMPOTENCY_TTL_MS, purgeIdempotencyKeys, RATE_LIMIT_UNAVAILABLE, startIdempotent, verifyHmacSignature } from '../../../kernel/protection/protection.ts'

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

describe('clientKey', () => {
  it('is stable, short, and keyed with its own key derived from the secret, never the secret as is (security review S12)', () => {
    const secret = 'a-secret-that-is-long-enough-for-the-app'
    expect(clientKey(secret, '203.0.113.7')).toBe(clientKey(secret, '203.0.113.7'))
    expect(clientKey(secret, '203.0.113.7')).not.toBe(clientKey(secret, '203.0.113.8'))
    expect(clientKey(secret, '203.0.113.7')).toHaveLength(32)
    expect(clientKey(secret, '203.0.113.7')).not.toBe(createHmac('sha256', secret).update('203.0.113.7').digest('base64url').slice(0, 32))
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

  /** A claim of `key` on POST /checkout: what `startIdempotent` answered `'new'` with. */
  const claim = async (key: string, hash = 'hash-a', now?: Date) => {
    const start = await startIdempotent(test.db, key, 'POST /checkout', hash, now)
    if (start.kind !== 'new') throw new Error(`Expected a claim, got ${start.kind}`)
    return start.claimedAt
  }

  it('runs a keyed request once, replays it, and refuses reuse with another body', async () => {
    const claimedAt = await claim('key-1')
    expect(await startIdempotent(test.db, 'key-1', 'POST /checkout', 'hash-a')).toEqual({ kind: 'processing' })
    await finishIdempotent(test.db, 'key-1', 'POST /checkout', claimedAt, 201, '{"order":"VS-1"}')
    expect(await startIdempotent(test.db, 'key-1', 'POST /checkout', 'hash-a')).toEqual({ kind: 'replay', status: 201, body: '{"order":"VS-1"}' })
    expect(await startIdempotent(test.db, 'key-1', 'POST /checkout', 'hash-b')).toEqual({ kind: 'mismatch' })
    expect(await startIdempotent(test.db, 'key-1', 'POST /other', 'hash-b')).toMatchObject({ kind: 'new' })
  })

  it('frees a key after a failure and forgets keys after a day', async () => {
    await abandonIdempotent(test.db, 'key-2', 'POST /checkout', await claim('key-2'))
    const claimedAt = await claim('key-2')
    await finishIdempotent(test.db, 'key-2', 'POST /checkout', claimedAt, 200, '{}')
    const later = new Date(Date.now() + IDEMPOTENCY_TTL_MS + 60_000)
    expect(await startIdempotent(test.db, 'key-2', 'POST /checkout', 'hash-b', later)).toMatchObject({ kind: 'new' })
  })

  it('claims a key whose row went away between the conflict and the read, so a retry meanwhile does not run too', async () => {
    const first = await claim('key-3')
    // The first request fails and frees its key just after the second one's insert met it.
    const racing = beforeSelect(test.db, () => abandonIdempotent(test.db, 'key-3', 'POST /checkout', first))
    expect(await startIdempotent(racing, 'key-3', 'POST /checkout', 'hash-a')).toMatchObject({ kind: 'new' })
    // The second one holds the key: a third waits for it.
    expect(await startIdempotent(test.db, 'key-3', 'POST /checkout', 'hash-a')).toEqual({ kind: 'processing' })
  })

  it('lets a claim left by a crash be taken over once no client can still be waiting for it', async () => {
    const start = new Date()
    const crashed = await claim('key-4', 'hash-a', start)
    // Within the limit the first request may still be running.
    expect(await startIdempotent(test.db, 'key-4', 'POST /checkout', 'hash-a', new Date(start.getTime() + IDEMPOTENCY_STALE_MS - 1000))).toEqual({ kind: 'processing' })
    // Past it, the same request takes the key over; another body is still refused.
    const later = new Date(start.getTime() + IDEMPOTENCY_STALE_MS + 1000)
    expect(await startIdempotent(test.db, 'key-4', 'POST /checkout', 'hash-b', later)).toEqual({ kind: 'mismatch' })
    const takenOver = await claim('key-4', 'hash-a', later)
    expect(await startIdempotent(test.db, 'key-4', 'POST /checkout', 'hash-a', later)).toEqual({ kind: 'processing' })
    // Had the first request only been slow, its ending changes nothing of the claim that took over.
    await finishIdempotent(test.db, 'key-4', 'POST /checkout', crashed, 201, '{"order":"old"}')
    await abandonIdempotent(test.db, 'key-4', 'POST /checkout', crashed)
    expect(await startIdempotent(test.db, 'key-4', 'POST /checkout', 'hash-a', later)).toEqual({ kind: 'processing' })
    await finishIdempotent(test.db, 'key-4', 'POST /checkout', takenOver, 201, '{"order":"new"}')
    expect(await startIdempotent(test.db, 'key-4', 'POST /checkout', 'hash-a', later)).toEqual({ kind: 'replay', status: 201, body: '{"order":"new"}' })
  })

  it('purges every key stored before the retention period, whatever its route or state, and counts them', async () => {
    const old = new Date('2026-11-01T10:00:00Z')
    const recent = new Date('2026-11-10T10:00:00Z')
    await finishIdempotent(test.db, 'old-done', 'POST /checkout', await claim('old-done', 'hash-a', old), 201, '{}')
    await claim('old-waiting', 'hash-a', old)
    await startIdempotent(test.db, 'old-other-route', 'POST /other', 'hash-a', old)
    await claim('recent', 'hash-a', recent)
    expect(await purgeIdempotencyKeys(test.db, new Date('2026-11-05T00:00:00Z'))).toBe(3)
    // The recent key is still held; the purged ones are free again.
    expect(await startIdempotent(test.db, 'recent', 'POST /checkout', 'hash-a', recent)).toEqual({ kind: 'processing' })
    expect(await startIdempotent(test.db, 'old-done', 'POST /checkout', 'hash-b', recent)).toMatchObject({ kind: 'new' })
    expect(await purgeIdempotencyKeys(test.db, new Date('2026-11-05T00:00:00Z'))).toBe(0)
  })
})

/** `db`, running `first` before each select it makes runs: what another request did in between. */
function beforeSelect(db: DbOrTx, first: () => Promise<unknown>): DbOrTx {
  const delayed = (builder: object): object => new Proxy(builder, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop)
      if (prop === 'then') return (resolve: (value: unknown) => void, reject: (error: unknown) => void) => first().then(() => (target as PromiseLike<unknown>).then(resolve, reject), reject)
      return typeof value === 'function' ? (...args: unknown[]) => delayed((value as (...args: unknown[]) => object).apply(target, args)) : value
    }
  })
  return new Proxy(db, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop)
      if (prop === 'select') return (...args: unknown[]) => delayed((value as (...args: unknown[]) => object).apply(target, args))
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    }
  })
}
