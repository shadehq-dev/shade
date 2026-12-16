import { backgroundWorkStatus, relayOutbox, type ServiceContext } from '@shadestack/core/services'
import { manualClock, type ManualClock } from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import type { LoadedModules } from '@shadestack/core/installed'
import * as tables from '@shadestack/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baseContext } from '../../src/http/context.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { backgroundSchedules, startBackground, startQueues, watchForWorker } from '../../src/bootstrap/worker.ts'
import { memoryRedis } from '../testing/redis.ts'
import { roleRuntime } from '../testing/runtime.ts'
import { registerDataMigration, unregisterDataMigration } from '../../../../shade/kernel/upgrades/data-migrations.ts'

// The relay as it is, unless a test holds it: to see what an announcement while it runs does.
vi.mock('@shadestack/core/services', async (importOriginal) => {
  const services = await importOriginal<typeof import('@shadestack/core/services')>()
  return { ...services, relayOutbox: vi.fn(services.relayOutbox) }
})

/*
 * The worker container role's background work (decision 0004 point 3, decision 0018; module platform design §4.1, §8):
 * the heartbeat it writes, and the admin's clear error, on every screen and once an hour in the error log, when none
 * came in for two minutes. Each container is a runtime on the same memory ports and test clock.
 */

/** One Redis for the instance, shared by its containers. */
function instance(clock: ManualClock): RedisPorts {
  return memoryRedis(clock)
}

/** A container of `role` on the instance's Redis, without modules. */
function container(role: 'admin' | 'worker' | 'all', redis: RedisPorts, clock: ManualClock): Runtime {
  const runtime = roleRuntime(role, { redis, clock })
  const loaded: LoadedModules = { plugins: [], routes: new Map(), schedules: [], migrated: {} }
  return Object.assign(runtime, { plugins: async () => loaded })
}

/** What a signed-in team member's request on `runtime` asks: as an admin, or an editor. */
function asking(runtime: Runtime, role: 'admin' | 'editor'): ServiceContext {
  return { ...baseContext(runtime, 'admin'), actor: { id: '00000000-0000-4000-8000-000000000001', role, name: role } }
}

/** What the admin's screens get from `GET /api/health/worker` on `runtime`, at the clock's time. */
const status = (runtime: Runtime, role: 'admin' | 'editor', clock: ManualClock) => backgroundWorkStatus(asking(runtime, role), { here: runtime.config.runsBackground }, clock.now())

describe('startBackground', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    // These tests' containers run on stub databases: core's own data-migration tasks are not queued here (its own probe is).
    unregisterDataMigration('core:personal-data-index')
    unregisterDataMigration('core:references-index')
    unregisterDataMigration('core:counters')
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the admin a clear error when no worker heartbeat has come in for two minutes', async () => {
    const clock = manualClock(1_000_000)
    const redis = instance(clock)
    const admin = container('admin', redis, clock)
    // No worker yet: the error, with nothing seen.
    expect(await status(admin, 'admin', clock)).toEqual({ running: false })
    const worker = container('worker', redis, clock)
    const stop = await startBackground(worker, { holder: 'worker-1', clock, include: () => false })
    expect(await status(admin, 'admin', clock)).toEqual({ running: true, lastSeenAt: new Date(clock.now()).toISOString(), worker: 'worker-1' })
    // It beats every 10 seconds while it runs.
    await clock.advance(10 * 60_000)
    expect(await status(admin, 'admin', clock)).toMatchObject({ running: true, lastSeenAt: new Date(clock.now()).toISOString() })
    // Stopped: still fine within two minutes, then the error, saying when the last one came in.
    await stop()
    const last = clock.now()
    await clock.advance(119_000)
    expect((await status(admin, 'admin', clock)).running).toBe(true)
    await clock.advance(1_000)
    expect(await status(admin, 'admin', clock)).toEqual({ running: false, lastSeenAt: new Date(last).toISOString(), worker: 'worker-1' })
    // Every team member sees the error; the details are for those who read the error log.
    expect(await status(admin, 'editor', clock)).toEqual({ running: false })
    // Nobody signed in gets nothing.
    await expect(backgroundWorkStatus({ ...baseContext(admin, 'admin'), actor: null }, { here: false })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('never shows the error on the all container role, which runs the background work itself', async () => {
    const clock = manualClock(1_000_000)
    const all = container('all', instance(clock), clock)
    expect(await status(all, 'admin', clock)).toEqual({ running: true })
    expect(await status(all, 'editor', clock)).toEqual({ running: true })
  })

  it('runs kv\'s purge on the worker every 15 minutes, with core\'s other schedules (decision 0013 point 14)', async () => {
    const clock = manualClock(Date.parse('2026-07-01T00:00:00Z'))
    const schedules = await backgroundSchedules(container('worker', instance(clock), clock))
    expect(schedules.find(schedule => schedule.name === 'kv.purge')).toMatchObject({ plugin: undefined, timing: { intervalMs: 15 * 60_000 } })
    expect(schedules.map(schedule => schedule.name)).toEqual(expect.arrayContaining(['retention.purge', 'kv.purge']))
  })

  it('runs a plugin\'s cron schedule on the worker, in its own time zone or else the site\'s (decision 0013 point 13)', async () => {
    const clock = manualClock(Date.parse('2026-07-01T00:00:00Z'))
    const worker = container('worker', instance(clock), clock)
    const ran: string[] = []
    const record = (what: string) => async () => {
      ran.push(`${what} ${new Date(clock.now()).toISOString().slice(11, 16)}`)
    }
    const loaded: LoadedModules = { plugins: [], routes: new Map(), migrated: {}, schedules: [
      { name: 'demo.amsterdam', plugin: 'demo', cron: '0 3 * * *', timeZone: 'Europe/Amsterdam', run: record('amsterdam') },
      { name: 'demo.site', plugin: 'demo', cron: '0 3 * * *', run: record('site') }
    ] }
    // The site's time zone is London: 03:00 there is 02:00 UTC in summer, an hour after Amsterdam's.
    Object.assign(worker, { plugins: async () => loaded, siteTimeZone: async () => 'Europe/London', db: { transaction: async (work: (tx: unknown) => Promise<void>) => work({}) } })
    const stop = await startBackground(worker, { holder: 'worker-1', clock, include: schedule => schedule.plugin === 'demo' })
    await clock.advance(4 * 3_600_000)
    expect(ran).toEqual(['amsterdam 01:00', 'site 02:00'])
    await stop()
  })

  it('relays again when jobs are announced while a relay runs, not 5 seconds later', async () => {
    const clock = manualClock(1_000_000)
    const redis = instance(clock)
    const worker = container('worker', redis, clock)
    vi.mocked(relayOutbox).mockClear()
    // The first relay has read the outbox and is still sending when a commit announces more jobs.
    let finish = () => {}
    const reading = new Promise<void>((resolve) => {
      vi.mocked(relayOutbox).mockImplementationOnce(async () => {
        resolve()
        await new Promise<void>(release => (finish = release))
        return 0
      })
    })
    vi.mocked(relayOutbox).mockImplementation(async () => 0)
    const stop = await startQueues(worker, { holder: 'worker-1', clock })
    await reading
    await redis.ports.messages.publish('queue', { kind: 'outbox' })
    // Delivered (a microtask) while the first relay still runs.
    await new Promise(resolve => setImmediate(resolve))
    expect(relayOutbox).toHaveBeenCalledTimes(1)
    finish()
    // Once more for what the announcement was about, without the clock moving on.
    await vi.waitFor(() => expect(relayOutbox).toHaveBeenCalledTimes(2))
    await stop()
    vi.mocked(relayOutbox).mockReset()
  })

  it('keeps the heartbeat of either worker: one worker of several is enough', async () => {
    const clock = manualClock(1_000_000)
    const redis = instance(clock)
    const admin = container('admin', redis, clock)
    const stops = await Promise.all(['worker-1', 'worker-2'].map(holder => startBackground(container('worker', redis, clock), { holder, clock, include: () => false })))
    await stops[0]!()
    await clock.advance(5 * 60_000)
    expect(await status(admin, 'admin', clock)).toMatchObject({ running: true, worker: 'worker-2' })
    await stops[1]!()
  })
})

describe('the missing worker in the error log (decision 0018)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await test.drop()
  })

  it('records that background work is not running once an hour across the admin containers, never before two minutes', async () => {
    const clock = manualClock(Date.UTC(2026, 9, 22, 9, 30))
    const redis = instance(clock)
    const admins = [container('admin', redis, clock), container('admin', redis, clock)].map(runtime => Object.assign(runtime, { db: test.db }))
    const stops = admins.map((runtime, index) => watchForWorker(runtime, { holder: `admin-${index}`, clock }))
    const logged = () => test.owner.select().from(tables.errorLog)
    // A worker starting beside the admin has two minutes before anything is said.
    await clock.advance(119_000)
    expect(await logged()).toEqual([])
    await clock.advance(1_000)
    await vi.waitFor(async () => expect(await logged()).toHaveLength(1))
    const [entry] = await logged()
    expect(entry).toMatchObject({ source: 'api', scope: 'background work', name: 'NoWorker', count: 1 })
    expect(entry?.message).toContain('Background work is not running: no worker container answers')
    // Checked every minute by both admins, recorded once within the hour, then once more the next hour.
    await clock.advance(20 * 60_000)
    expect((await logged())[0]?.count).toBe(1)
    await clock.advance(60 * 60_000)
    await vi.waitFor(async () => expect((await logged())[0]?.count).toBe(2))
    // A worker answers: nothing more is recorded.
    const worker = Object.assign(container('worker', redis, clock), { db: test.db })
    const stop = await startBackground(worker, { holder: 'worker-1', clock, include: () => false })
    await clock.advance(3 * 60 * 60_000)
    expect((await logged())[0]?.count).toBe(2)
    await stop()
    for (const stopWatching of stops) stopWatching()
  })

  it('queues a background data migration it has not run when it starts, once (decision 0004 point 6.1)', async () => {
    registerDataMigration('worker-probe', { version: 1, run: async () => ({ cursor: null, done: true, processed: 0 }) })
    try {
      const clock = manualClock(Date.UTC(2026, 10, 14, 9, 0))
      const worker = Object.assign(container('worker', instance(clock), clock), { db: test.db })
      const stop = await startBackground(worker, { holder: 'worker-1', clock, include: () => false })
      await stop()
      // Its first batch may have run before the stop: the row and its one job are there either way.
      expect(await test.owner.select({ id: tables.dataMigrationsTable.id, version: tables.dataMigrationsTable.version }).from(tables.dataMigrationsTable)).toEqual([{ id: 'core:worker-probe', version: 1 }])
      expect(await test.owner.select({ queue: tables.queueOutbox.queue }).from(tables.queueOutbox)).toEqual([{ queue: 'data-migrations.run' }])
      // Started again at the same version: nothing new.
      const again = await startBackground(worker, { holder: 'worker-1', clock, include: () => false })
      await again()
      expect(await test.owner.select({ queue: tables.queueOutbox.queue }).from(tables.queueOutbox)).toHaveLength(1)
    } finally {
      unregisterDataMigration('core:worker-probe')
    }
  })
})
