import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../db/testing'
import { abandonIdempotent, finishIdempotent, hitRateLimit, IDEMPOTENCY_TTL_MS, startIdempotent, verifyHmacSignature } from './protection'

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

describe.skipIf(!TEST_DATABASE_URL)('rate limits and idempotency keys', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('counts requests per fixed window and starts again in the next one', async () => {
    const now = new Date('2026-10-09T12:00:10Z')
    const results = []
    for (let i = 0; i < 4; i++) results.push(await hitRateLimit(test.db, 'login:a', 3, 60_000, now))
    expect(results.map(result => result.allowed)).toEqual([true, true, true, false])
    expect(results.map(result => result.remaining)).toEqual([2, 1, 0, 0])
    expect(results[0]!.resetAt.toISOString()).toBe('2026-10-09T12:01:00.000Z')

    expect((await hitRateLimit(test.db, 'login:b', 3, 60_000, now)).allowed).toBe(true) // another client
    expect((await hitRateLimit(test.db, 'login:a', 3, 60_000, new Date('2026-10-09T12:01:05Z'))).remaining).toBe(2)
  })

  it('never lets concurrent requests past the limit', async () => {
    const now = new Date()
    const results = await Promise.all(Array.from({ length: 20 }, () => hitRateLimit(test.db, 'burst:a', 5, 60_000, now)))
    expect(results.filter(result => result.allowed)).toHaveLength(5)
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
