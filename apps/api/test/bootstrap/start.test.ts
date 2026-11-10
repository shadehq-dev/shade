import { createDb } from '@shadestack/core/db'
import { describe, expect, it } from 'vitest'
import { createRedisPorts } from '../../src/redis/driver.ts'
import { checkDatabase, checkRedis } from '../../src/bootstrap/start.ts'

describe('checkDatabase', () => {
  it('says what to check, without the password, when the database cannot be reached', async () => {
    // Port 1: nothing listens, the connection is refused at once.
    const url = 'postgres://shade:secret@127.0.0.1:1/shade'
    const db = createDb(url, { max: 1 })
    try {
      const error = await checkDatabase(db, url).then(() => null, (cause: unknown) => cause as Error)
      expect(error?.message).toContain('Cannot reach the database at postgres://shade:***@127.0.0.1:1/shade')
      expect(error?.message).toContain('Check DATABASE_URL')
      expect(error?.message).not.toContain('secret')
    } finally {
      await db.$client.end()
    }
  })
})

describe('checkRedis', () => {
  it('refuses to start when Redis does not answer, saying what to check, without the password', async () => {
    // Port 1: nothing listens.
    const url = 'redis://:secret@127.0.0.1:1'
    const redis = createRedisPorts(url, { onError: () => {} })
    try {
      const error = await checkRedis(redis, url, 3000).then(() => null, (cause: unknown) => cause as Error)
      expect(error?.message).toContain('Cannot reach Redis at redis://:***@127.0.0.1:1')
      expect(error?.message).toContain('Check REDIS_URL')
      expect(error?.message).toContain('docker compose up -d redis')
      expect(error?.message).not.toContain('secret')
    } finally {
      await redis.close()
    }
  })
})
