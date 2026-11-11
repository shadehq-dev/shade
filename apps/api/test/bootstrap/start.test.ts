import { createDb, type Database } from '@shadestack/core/db'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { createLifecycle } from '../../src/bootstrap/lifecycle.ts'
import { readJournal } from '../../src/bootstrap/migrations.ts'
import { createRedisPorts } from '../../src/redis/driver.ts'
import { checkDatabase, checkRedis, waitForMigrations } from '../../src/bootstrap/start.ts'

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

describe('waitForMigrations', () => {
  const MIGRATIONS = fileURLToPath(new URL('../../../../shade/kernel/db/migrations', import.meta.url))
  const config = { MIGRATIONS_DIR: MIGRATIONS }
  /** A database whose drizzle table holds these rows, which may change while the container waits. */
  const dbWith = (rows: () => { created_at: string }[]) => ({ $client: { unsafe: async () => rows() } }) as unknown as Database
  const allApplied = async () => (await readJournal(MIGRATIONS)).map(entry => ({ created_at: String(entry.when) }))

  it('is ready at once when every migration of the image is applied', async () => {
    const all = await allApplied()
    const lifecycle = createLifecycle()
    await waitForMigrations({ db: dbWith(() => all), lifecycle, config }, { waitMs: 1000 })
    expect(lifecycle.migrations).toBe('applied')
  })

  it('says not ready while it waits, and is ready once the admin has migrated', async () => {
    const all = await allApplied()
    let applied: { created_at: string }[] = []
    const lifecycle = createLifecycle()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const waiting = waitForMigrations({ db: dbWith(() => applied), lifecycle, config }, { waitMs: 60_000, everyMs: 20 })
      await new Promise(resolve => setTimeout(resolve, 80))
      expect(lifecycle.migrations).toBe('waiting')
      applied = all
      await waiting
      expect(lifecycle.migrations).toBe('applied')
    } finally {
      info.mockRestore()
    }
  })

  it('gives up with what to do after the deadline', async () => {
    const lifecycle = createLifecycle()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const error = await waitForMigrations({ db: dbWith(() => []), lifecycle, config }, { waitMs: 50, everyMs: 20 }).then(() => null, (cause: unknown) => cause as Error)
      expect(error?.message).toContain('is missing')
      expect(error?.message).toContain('0000_baseline')
      expect(error?.message).toContain('MIGRATE_ON_START')
    } finally {
      info.mockRestore()
    }
  })

  it('stops waiting when the container is told to stop', async () => {
    const lifecycle = createLifecycle()
    lifecycle.stopping = true
    await waitForMigrations({ db: dbWith(() => []), lifecycle, config }, { waitMs: 60_000 })
  })
})
