import type { Database } from '@shadestack/core/db'
import { setMaintenanceForced } from '@shadestack/core/installed'
import { setMaintenance } from '@shadestack/core/testing'
import { describe, expect, it, vi } from 'vitest'
import { createLifecycle, type Lifecycle } from '../../src/bootstrap/lifecycle.ts'
import { READINESS_KEPT_MS, readinessOf } from '../../src/bootstrap/readiness.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'

/** A database whose `select 1` answers, fails or never ends; counts the asks. */
function fakeDb(behaviour: 'up' | 'down' | 'hangs') {
  const asked = vi.fn()
  const client = (async () => {
    asked()
    if (behaviour === 'down') throw new Error('connect ECONNREFUSED postgres://user:secret@db:5432/shade')
    if (behaviour === 'hangs') await new Promise(() => {})
    return []
  }) as unknown as Database['$client']
  return { db: { $client: client } as Database, asked }
}

interface Options {
  db?: 'up' | 'down' | 'hangs'
  redis?: boolean
  lifecycle?: Partial<Lifecycle>
  now?: () => number
}

function readiness(options: Options = {}) {
  const { db, asked } = fakeDb(options.db ?? 'up')
  const lifecycle = { ...createLifecycle(), ...options.lifecycle }
  const redis = { healthy: async () => options.redis ?? true } as unknown as RedisPorts
  return { check: readinessOf({ db, redis, lifecycle }, options.now), asked, lifecycle }
}

describe('readinessOf', () => {
  it('is ready when Postgres and Redis answer, the migrations are applied and the container runs', async () => {
    expect(await readiness().check()).toEqual({ ok: true, checks: { redis: 'up', database: 'up', started: 'up', migrations: 'up', running: 'up', maintenance: 'off' } })
  })

  it.each<[string, Options, Record<string, string>]>([
    ['Redis is down', { redis: false }, { redis: 'down' }],
    ['Postgres does not answer', { db: 'down' }, { database: 'down' }],
    ['migrations are missing', { lifecycle: { migrations: 'waiting' } }, { migrations: 'down' }],
    ['start-up is going on', { lifecycle: { starting: true } }, { started: 'down' }],
    ['the container is stopping', { lifecycle: { stopping: true } }, { running: 'down' }]
  ])('is not ready when %s, naming only that check', async (_name, options, down) => {
    const answer = await readiness(options).check()
    expect(answer.ok).toBe(false)
    expect(answer.checks).toEqual({ redis: 'up', database: 'up', started: 'up', migrations: 'up', running: 'up', maintenance: 'off', ...down })
    // Names and statuses only: no address, no error text.
    expect(JSON.stringify(answer)).not.toMatch(/secret|ECONNREFUSED|postgres:/)
  })

  it('stays ready in maintenance mode, saying so (decision 0004 point 14.9), and with SHADE_MAINTENANCE=true asks neither Postgres nor Redis', async () => {
    setMaintenance({ on: true, message: null, since: null, by: null })
    try {
      expect(await readiness().check()).toEqual({ ok: true, checks: { redis: 'up', database: 'up', started: 'up', migrations: 'up', running: 'up', maintenance: 'on' } })
      setMaintenanceForced(true)
      const forced = readiness({ db: 'down', redis: false })
      expect(await forced.check()).toEqual({ ok: true, checks: { started: 'up', migrations: 'up', running: 'up', maintenance: 'on' } })
      expect(forced.asked).not.toHaveBeenCalled()
    } finally {
      setMaintenance()
      setMaintenanceForced(false)
    }
  })

  it('gives up on a Postgres that takes more than a second', async () => {
    vi.useFakeTimers()
    try {
      const pending = readiness({ db: 'hangs' }).check()
      await vi.advanceTimersByTimeAsync(1001)
      expect((await pending).checks.database).toBe('down')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the outside answers for two seconds, but reads stopping fresh', async () => {
    let time = 0
    const { check, asked, lifecycle } = readiness({ now: () => time })
    await Promise.all([check(), check(), check()])
    expect(asked).toHaveBeenCalledTimes(1)
    lifecycle.stopping = true
    expect((await check()).ok).toBe(false)
    expect(asked).toHaveBeenCalledTimes(1)
    time = READINESS_KEPT_MS
    await check()
    expect(asked).toHaveBeenCalledTimes(2)
  })

  // A probe during start-up met a Redis not connected yet, and its answer kept the container at 503 for two seconds
  // after start-up was done (performance review, 14 November 2026: ready at 1.0 s, /health 200 at 2.4 s).
  it('keeps no outside answer asked during start-up', async () => {
    const { db, asked } = fakeDb('up')
    const lifecycle = { ...createLifecycle(), starting: true }
    let connected = false
    const redis = { healthy: async () => connected } as unknown as RedisPorts
    const check = readinessOf({ db, redis, lifecycle }, () => 0)
    expect((await check()).checks).toMatchObject({ redis: 'down', started: 'down' })
    connected = true
    lifecycle.starting = false
    expect((await check()).ok).toBe(true)
    // Once started, the answer is kept again.
    await check()
    expect(asked).toHaveBeenCalledTimes(2)
  })
})
