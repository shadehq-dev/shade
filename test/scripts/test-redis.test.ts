import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { configuredTestRedisUrl, ensureTestRedis, TEST_REDIS_CONTAINER_URL, testRedisUrl } from '../../scripts/test-redis.mjs'

/** A checkout with this .env, or none. */
function checkout(env?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'shade-test-redis-'))
  if (env !== undefined) writeFileSync(join(dir, '.env'), env)
  return dir
}

describe('the test Redis (scripts/test-redis.mjs)', () => {
  it('is SHADE_TEST_REDIS_URL from the environment, before the checkout\'s .env, as it is whatever the slot', () => {
    const dir = checkout('SHADE_TEST_REDIS_URL=redis://from-file:6379\n')
    expect(configuredTestRedisUrl({ SHADE_TEST_REDIS_URL: 'redis://from-env:6379/2' }, dir)).toBe('redis://from-env:6379/2')
    expect(testRedisUrl(5, { SHADE_TEST_REDIS_URL: 'redis://from-env:6379/2' }, dir)).toBe('redis://from-env:6379/2')
  })

  it('else SHADE_TEST_REDIS_URL from the checkout\'s .env', () => {
    const dir = checkout('SHADE_TEST_REDIS_URL=redis://from-file:6379\n')
    expect(configuredTestRedisUrl({ SHADE_TEST_REDIS_URL: '' }, dir)).toBe('redis://from-file:6379')
    expect(testRedisUrl(5, {}, dir)).toBe('redis://from-file:6379')
  })

  it('else the test container\'s database of the slot, so checkouts side by side never meet', () => {
    const dir = checkout()
    expect(configuredTestRedisUrl({}, dir)).toBeUndefined()
    expect(testRedisUrl(0, {}, dir)).toBe(`${TEST_REDIS_CONTAINER_URL}/0`)
    expect(testRedisUrl(8, {}, dir)).toBe('redis://:shade@localhost:6380/8')
  })

  it('starts no container when a Redis is configured', () => {
    expect(ensureTestRedis({ SHADE_TEST_REDIS_URL: 'redis://elsewhere:6379' }, checkout())).toBeUndefined()
  })
})
