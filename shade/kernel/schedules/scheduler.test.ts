import { describe, expect, it, vi } from 'vitest'
import { pluginActor } from '../actor'
import { pluginOfContext, type ServiceContext } from '../context'
import { leasesOn, type LeaseStore } from '../coordination/leases'
import { manualClock, memoryCoordination, type ManualClock } from '../coordination/memory'
import { can } from '../permissions'
import type { Leases } from '../ports'
import { dueMarkTtl, dueTime, Scheduler, SCHEDULE_LEASE_TTL_MS, type ScheduledWork, type SchedulerOptions } from './scheduler'

/*
 * The scheduler (decision 0010 points 16 and 17; plugin platform design §4.5, §4.8, §8), on the memory ports and a
 * test clock: one run per due time across workers, the lease held while a run goes on, plugins that are off skipped,
 * the plugin's own actor, errors reported, and a run whose lease is lost aborted and rolled back. It replaced
 * `startSchedules` (once in kernel/plugins/loader.ts), whose cases are here.
 */

/** A database whose transactions are counted: committed when the work resolves, rolled back when it throws. */
function fakeDatabase() {
  const outcomes: ('committed' | 'rolled back')[] = []
  const db = {
    async transaction(work: (tx: unknown) => Promise<void>) {
      try {
        await work({ inTransaction: true })
        outcomes.push('committed')
      } catch (error) {
        outcomes.push('rolled back')
        throw error
      }
    }
  }
  return { db, outcomes }
}

/** A worker's scheduler on shared leases and clock. */
function worker(clock: ManualClock, leases: Leases, holder: string, options: Partial<SchedulerOptions> = {}) {
  const { db, outcomes } = fakeDatabase()
  const onError = vi.fn()
  const scheduler = new Scheduler({
    leases,
    holder,
    clock,
    contextFactory: () => ({ db }) as unknown as ServiceContext,
    isPluginOn: () => true,
    onError,
    ...options
  })
  return { scheduler, outcomes, onError }
}

/** A promise a test resolves when it wants a run to end. */
function gate() {
  let open: () => void = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

const every = (name: string, intervalMs: number, run: ScheduledWork['run'], plugin?: string): ScheduledWork => ({ name, plugin, timing: { intervalMs }, run })

describe('Scheduler', () => {
  it('runs a schedule once per due time across workers', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const ran: string[] = []
    const workers = ['w1', 'w2', 'w3'].map(holder => worker(clock, leases, holder))
    for (const [index, { scheduler }] of workers.entries()) {
      scheduler.start([every('retention.purge', 1000, async () => {
        ran.push(`w${index + 1}`)
      })])
    }
    await clock.advance(5000)
    // Due at 1, 2, 3, 4 and 5 seconds: five runs in all, whichever worker took each.
    expect(ran).toHaveLength(5)
    expect(workers.flatMap(({ outcomes }) => outcomes)).toEqual(Array(5).fill('committed'))
    await Promise.all(workers.map(({ scheduler }) => scheduler.stop()))
    await clock.advance(5000)
    expect(ran).toHaveLength(5)
  })

  it('runs each due time at the same moment on every worker: a multiple of the interval', () => {
    expect(dueTime(60_000, 125_000)).toBe(120_000)
    expect(dueTime(1000, 1000)).toBe(1000)
    // A due time's mark outlives a late timer, and a frequent schedule keeps few marks.
    expect(dueMarkTtl(100)).toBe(60_000)
    expect(dueMarkTtl(3_600_000)).toBe(7_200_000)
    expect(dueMarkTtl(7 * 86_400_000)).toBe(86_400_000)
  })

  it('skips a tick while the previous run goes on', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    let runs = 0
    let running = 0
    let most = 0
    let current = gate()
    const run = async () => {
      runs++
      running++
      most = Math.max(most, running)
      await current.opened
      running--
    }
    // Two workers: the run on one keeps the other from starting the next due times too (it holds the lease).
    const a = worker(clock, leases, 'w1')
    const b = worker(clock, leases, 'w2')
    a.scheduler.start([every('demo.sync', 1000, run, 'demo')])
    b.scheduler.start([every('demo.sync', 1000, run, 'demo')])
    await clock.advance(3500)
    expect(runs).toBe(1)
    // Held all along, renewed every ten seconds of a long run.
    expect((await leases.holderOf('schedule:demo.sync'))?.holder).toMatch(/^w[12]$/)
    await clock.advance(SCHEDULE_LEASE_TTL_MS * 2)
    expect(runs).toBe(1)
    const ended = current
    current = gate()
    ended.open()
    await clock.advance(1000)
    expect(runs).toBe(2)
    expect(most).toBe(1)
    current.open()
    await Promise.all([a.scheduler.stop(), b.scheduler.stop()])
  })

  it('skips schedules of plugins that are off', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const on = new Set<string>()
    const core = vi.fn(async () => {})
    const plugin = vi.fn(async () => {})
    const { scheduler } = worker(clock, leases, 'w1', { isPluginOn: name => on.has(name) })
    scheduler.start([every('retention.purge', 100, core), every('demo.job', 100, plugin, 'demo')])
    await clock.advance(100)
    // Core's schedules belong to no plugin; the switched-off plugin's waits.
    expect(core).toHaveBeenCalledTimes(1)
    expect(plugin).not.toHaveBeenCalled()
    on.add('demo')
    await clock.advance(100)
    expect(plugin).toHaveBeenCalledTimes(1)
    await scheduler.stop()
  })

  it('aborts a run whose lease is lost, and rolls its transaction back', async () => {
    const clock = manualClock(0)
    const memory = memoryCoordination(clock)
    // The lease's renewals fail from the moment Redis loses it (it expired, or Redis went away).
    let renewals = true
    const base = memory.leases
    const store: LeaseStore = {
      take: async (name, ttlMs, holder) => (await base.acquire(name, ttlMs, holder))?.token ?? null,
      extend: async () => renewals,
      drop: async () => {},
      read: async () => null,
      claim: async (name, ttlMs, holder) => base.once(name, ttlMs, holder)
    }
    const leases = leasesOn(store, clock)
    let seen: AbortSignal | undefined
    const { scheduler, outcomes, onError } = worker(clock, leases, 'w1')
    scheduler.start([every('demo.sync', 60_000, async (_ctx, signal) => {
      seen = signal
      // A run that ignores its signal still commits nothing once the lease is gone.
      await new Promise<void>(resolve => clock.setTimeout(resolve, 25_000))
    }, 'demo')])
    await clock.advance(60_000)
    expect(seen?.aborted).toBe(false)
    renewals = false
    await clock.advance(SCHEDULE_LEASE_TTL_MS)
    expect(seen?.aborted).toBe(true)
    expect(outcomes).toEqual(['rolled back'])
    expect(onError).toHaveBeenCalledWith('demo.sync', expect.objectContaining({ message: 'The lease schedule:demo.sync was lost' }))
    await scheduler.stop()
  })

  it('reports errors with the schedule\'s name and runs again at the next due time', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const run = vi.fn(async () => {
      throw new Error('boom')
    })
    const { scheduler, onError, outcomes } = worker(clock, leases, 'w1')
    scheduler.start([every('demo.failing', 100, run, 'demo')])
    await clock.advance(200)
    expect(run).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledWith('demo.failing', expect.objectContaining({ message: 'boom' }))
    expect(outcomes).toEqual(['rolled back', 'rolled back'])
    // The lease was given back after each run.
    expect(await leases.holderOf('schedule:demo.failing')).toBeNull()
    await scheduler.stop()
  })

  it('hands a plugin\'s schedule its own actor whatever the context factory gives, and core\'s schedules the factory\'s (decision 0008)', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const { db } = fakeDatabase()
    const seen: Record<string, ServiceContext['actor']> = {}
    let made: { plugin: string | null, ctxPlugin: string | undefined, inTransaction: boolean } | undefined
    const admin = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'system' } as const
    const { scheduler } = worker(clock, leases, 'w1', { contextFactory: () => ({ db, actor: admin }) as unknown as ServiceContext })
    scheduler.start([
      every('retention.purge', 100, async (ctx) => {
        seen.core = ctx.actor
      }),
      every('demo.sync', 100, async (ctx) => {
        seen.plugin = ctx.actor
        made = { plugin: pluginOfContext(ctx), ctxPlugin: ctx.plugin, inTransaction: (ctx.db as unknown as { inTransaction?: boolean }).inTransaction === true }
      }, 'demo')
    ])
    await clock.advance(100)
    await scheduler.stop()
    expect(seen.core).toEqual(admin)
    expect(seen.plugin).toEqual(pluginActor('demo'))
    // A context core made for the plugin (so actAsPlugin takes it), on the run's transaction.
    expect(made).toEqual({ plugin: 'demo', ctxPlugin: 'demo', inTransaction: true })
    expect(can(seen.plugin, 'users.manage')).toBe(false)
    expect(can(seen.plugin, 'site.read')).toBe(false)
  })

  it('stops: no new runs, and a run in progress gets its time before it is aborted and rolled back', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const slow = gate()
    let quick = 0
    let aborted: AbortSignal | undefined
    const { scheduler, outcomes, onError } = worker(clock, leases, 'w1', { stopWaitMs: 5000 })
    scheduler.start([
      every('demo.quick', 1000, async () => {
        quick++
      }),
      every('demo.slow', 1000, async (_ctx, signal) => {
        aborted = signal
        await Promise.race([slow.opened, new Promise(resolve => signal.addEventListener('abort', resolve))])
      })
    ])
    await clock.advance(1000)
    expect(quick).toBe(1)
    let stopped = false
    const stopping = scheduler.stop().then(() => {
      stopped = true
    })
    await clock.advance(4000)
    expect(stopped).toBe(false)
    expect(aborted?.aborted).toBe(false)
    await clock.advance(1000)
    await stopping
    expect(aborted?.aborted).toBe(true)
    expect(quick).toBe(1)
    expect(outcomes).toEqual(['committed', 'rolled back'])
    // A stop is no error.
    expect(onError).not.toHaveBeenCalled()
    expect(await leases.holderOf('schedule:demo.slow')).toBeNull()
  })

  it('refuses cron schedules until they are built, and a name given twice', () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const { scheduler } = worker(clock, leases, 'w1')
    const cron = { name: 'demo.cron', timing: { cron: { expression: '0 3 * * *', minute: '0', hour: '3', dayOfMonth: '*', month: '*', dayOfWeek: '*' }, timeZone: 'Europe/Amsterdam' }, run: async () => {} }
    expect(() => scheduler.start([cron])).toThrow('cron schedules are not built yet')
    expect(() => scheduler.start([every('a', 100, async () => {}), every('a', 100, async () => {})])).toThrow('Schedule a is there twice')
  })
})
