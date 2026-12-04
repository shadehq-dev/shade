import { describe, expect, it, vi } from 'vitest'
import { moduleActor } from '../../../kernel/actor.ts'
import { moduleOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { leasesOn, type LeaseStore } from '../../../kernel/coordination/leases.ts'
import { manualClock, memoryCoordination, type ManualClock } from '../../../kernel/coordination/memory.ts'
import { can } from '../../../kernel/permissions.ts'
import type { Leases } from '../../../kernel/ports.ts'
import { recordSpans } from '../../testing/trace.ts'
import { defineModule } from '../../../kernel/module.ts'
import { registerModules, setModuleSwitch } from '../../../kernel/module-switch.ts'
import { setMaintenance } from '../../../kernel/maintenance.ts'
import { parseCron } from '../../../kernel/schedules/cron.ts'
import { OutboundFailure } from '../../../kernel/outbound-errors.ts'
import { dueMarkTtl, dueTime, Scheduler, SCHEDULE_LEASE_TTL_MS, type ScheduledWork, type SchedulerOptions } from '../../../kernel/schedules/scheduler.ts'

// The parts these tests tag are the parts of switchable modules of the same name.
registerModules([defineModule({ name: 'webhooks', parts: ['webhooks'], always: false, switch: true })])

/*
 * The scheduler (decision 0013 points 12 and 13; module platform design §4.5, §4.8, §8), on the memory ports and a
 * test clock: one run per due time across workers, the lease held while a run goes on, modules that are off skipped,
 * the module's own actor, errors reported, and a run whose lease is lost aborted and rolled back. It replaced
 * `startSchedules` (once in kernel/modules/loader.ts), whose cases are here.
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
    isInstalledModuleOn: () => true,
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

  it('says how each run ended, for the plugin\'s health, and not the due times it skipped', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const onRun = vi.fn()
    const { scheduler } = worker(clock, leases, 'w1', { onRun })
    let fail = false
    scheduler.start([every('demo.sync', 1000, async () => {
      if (fail) throw new Error('the provider did not answer')
    }, 'demo')])
    await clock.advance(1000)
    expect(onRun).toHaveBeenLastCalledWith('demo.sync', { ok: true, at: 1000 })
    fail = true
    await clock.advance(1000)
    expect(onRun).toHaveBeenLastCalledWith('demo.sync', { ok: false, at: 2000 })
    expect(onRun).toHaveBeenCalledTimes(2)
    // Another worker's due time: no run here, so nothing to say.
    await leases.once('schedule:demo.sync:3000', 60_000, 'w2')
    await clock.advance(1000)
    expect(onRun).toHaveBeenCalledTimes(2)
    await scheduler.stop()
  })

  it('says a run that met an open breaker waited, without an error (decision 0018 point 13.8)', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const onRun = vi.fn()
    const { scheduler, onError } = worker(clock, leases, 'w1', { onRun })
    scheduler.start([every('demo.sync', 1000, async () => {
      throw new Error('could not sync', { cause: new OutboundFailure('open', 'api.example.com', 'open', clock.now() + 30_000) })
    }, 'demo')])
    await clock.advance(1000)
    expect(onRun).toHaveBeenLastCalledWith('demo.sync', { ok: true, waited: true, at: 1000 })
    expect(onError).not.toHaveBeenCalled()
    await scheduler.stop()
  })

  it('runs each schedule in a span of its own trace, with the schedule and the plugin (decision 0018 point 11.3)', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const recording = recordSpans()
    try {
      const { scheduler } = worker(clock, leases, 'w1')
      scheduler.start([every('demo.sync', 1000, async () => {}, 'demo'), every('retention.purge', 1000, async () => {})])
      await clock.advance(1000)
      await scheduler.stop()
      const named = recording.spans.filter(span => span.name.startsWith('schedule'))
      expect(named.map(span => [span.name, span.attributes, span.options.root]).sort()).toEqual([
        ['schedule demo.sync', { schedule: 'demo.sync', plugin: 'demo' }, true],
        ['schedule retention.purge', { schedule: 'retention.purge', plugin: undefined }, true]
      ])
    } finally {
      recording.restore()
    }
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
    const { scheduler } = worker(clock, leases, 'w1', { isInstalledModuleOn: name => on.has(name) })
    scheduler.start([every('retention.purge', 100, core), every('demo.job', 100, plugin, 'demo')])
    await clock.advance(100)
    // Core's schedules belong to no module; the switched-off module's waits.
    expect(core).toHaveBeenCalledTimes(1)
    expect(plugin).not.toHaveBeenCalled()
    on.add('demo')
    await clock.advance(100)
    expect(plugin).toHaveBeenCalledTimes(1)
    await scheduler.stop()
  })

  it('skips schedules of a core feature that is switched off, and runs them again when it is on (decision 0003 point 20.5)', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const core = vi.fn(async () => {})
    const hook = vi.fn(async () => {})
    const { scheduler } = worker(clock, leases, 'w1')
    scheduler.start([every('retention.purge', 100, core), { ...every('webhooks.tidy', 100, hook), feature: 'webhooks' }])
    setModuleSwitch(['webhooks'])
    try {
      await clock.advance(100)
      expect(core).toHaveBeenCalledTimes(1)
      expect(hook).not.toHaveBeenCalled()
      setModuleSwitch([])
      await clock.advance(100)
      expect(hook).toHaveBeenCalledTimes(1)
    } finally {
      setModuleSwitch([])
      await scheduler.stop()
    }
  })

  it('skips the due times of a feature that is paused too, until it is resumed (decision 0003 point 20.6)', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const hook = vi.fn(async () => {})
    const { scheduler } = worker(clock, leases, 'w1')
    scheduler.start([{ ...every('webhooks.tidy', 100, hook), feature: 'webhooks' }])
    setModuleSwitch([], ['webhooks'])
    try {
      await clock.advance(100)
      expect(hook).not.toHaveBeenCalled()
      setModuleSwitch([])
      await clock.advance(100)
      expect(hook).toHaveBeenCalledTimes(1)
    } finally {
      setModuleSwitch([])
      await scheduler.stop()
    }
  })

  it('skips every due time in maintenance mode, core\'s and the plugins\', without catching up (decision 0004 point 14.8)', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const core = vi.fn(async () => {})
    const plugin = vi.fn(async () => {})
    const { scheduler } = worker(clock, leases, 'w1')
    scheduler.start([every('retention.purge', 100, core), { ...every('probe.sync', 100, plugin), plugin: 'probe' }])
    setMaintenance({ on: true, message: null, since: null, by: null })
    try {
      await clock.advance(300)
      expect(core).not.toHaveBeenCalled()
      expect(plugin).not.toHaveBeenCalled()
      setMaintenance()
      await clock.advance(100)
      expect(core).toHaveBeenCalledTimes(1)
      expect(plugin).toHaveBeenCalledTimes(1)
    } finally {
      setMaintenance()
      await scheduler.stop()
    }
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

  it('hands a plugin\'s schedule its own actor whatever the context factory gives, and core\'s schedules the factory\'s (decision 0011)', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const { db } = fakeDatabase()
    const seen: Record<string, ServiceContext['actor']> = {}
    let made: { plugin: string | null, ctxModule: string | undefined, inTransaction: boolean } | undefined
    const admin = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'system' } as const
    const { scheduler } = worker(clock, leases, 'w1', { contextFactory: () => ({ db, actor: admin }) as unknown as ServiceContext })
    scheduler.start([
      every('retention.purge', 100, async (ctx) => {
        seen.core = ctx.actor
      }),
      every('demo.sync', 100, async (ctx) => {
        seen.plugin = ctx.actor
        made = { plugin: moduleOfContext(ctx), ctxModule: ctx.plugin, inTransaction: (ctx.db as unknown as { inTransaction?: boolean }).inTransaction === true }
      }, 'demo')
    ])
    await clock.advance(100)
    await scheduler.stop()
    expect(seen.core).toEqual(admin)
    expect(seen.plugin).toEqual(moduleActor('demo'))
    // A context core made for the module (so actAsModule takes it), on the run's transaction.
    expect(made).toEqual({ plugin: 'demo', ctxModule: 'demo', inTransaction: true })
    expect(can(seen.plugin, 'team.manage')).toBe(false)
    expect(can(seen.plugin, 'content.read')).toBe(false)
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

  it('removes a schedule while it runs: no new due time, its run in progress called off and rolled back, no error (decision 0011 point 20)', async () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const onRun = vi.fn()
    const { scheduler, outcomes, onError } = worker(clock, leases, 'w1', { onRun })
    let runs = 0
    let aborted: AbortSignal | undefined
    const slow = every('weather.refresh', 1000, async (_ctx, signal) => {
      runs++
      aborted = signal
      await new Promise(resolve => signal.addEventListener('abort', resolve))
    }, 'weather')
    scheduler.start([slow, every('demo.quick', 1000, async () => {})])
    await clock.advance(1000)
    expect(runs).toBe(1)
    await scheduler.remove(['weather.refresh', 'not.running'])
    expect(aborted?.aborted).toBe(true)
    expect(scheduler.names()).toEqual(['demo.quick'])
    await clock.advance(5000)
    expect(runs).toBe(1)
    // Called off: rolled back, and neither an error nor a run for its health.
    expect(outcomes.filter(outcome => outcome === 'rolled back')).toHaveLength(1)
    expect(onError).not.toHaveBeenCalled()
    expect(onRun.mock.calls.filter(([name]) => name === 'weather.refresh')).toEqual([])
    expect(await leases.holderOf('schedule:weather.refresh')).toBeNull()
    // Started again with another timing: the new one runs, the old timer is gone.
    scheduler.start([every('weather.refresh', 2000, async () => {
      runs++
    }, 'weather')])
    await clock.advance(4000)
    expect(runs).toBe(3)
    await scheduler.stop()
  })

  it('removes a cron schedule while its timer waits for the time zone, setting no new timer', async () => {
    const clock = manualClock(Date.parse('2026-07-01T00:00:00Z'))
    const { leases } = memoryCoordination(clock)
    let zone: () => void = () => {}
    const reading = new Promise<string>(resolve => (zone = () => resolve('UTC')))
    let runs = 0
    const { scheduler } = worker(clock, leases, 'w1', { timeZone: () => reading })
    scheduler.start([{ name: 'weather.report', plugin: 'weather', timing: { cron: parseCron('* * * * *') }, run: async () => void runs++ }])
    await scheduler.remove(['weather.report'])
    zone()
    await clock.advance(5 * 60_000)
    expect(runs).toBe(0)
    await scheduler.stop()
  })

  it('refuses a name given twice, and a time zone it does not know', () => {
    const clock = manualClock(0)
    const { leases } = memoryCoordination(clock)
    const { scheduler } = worker(clock, leases, 'w1')
    expect(() => scheduler.start([at('demo.cron', '0 3 * * *', async () => {}, 'Mars/Olympus')])).toThrow('Schedule demo.cron: "Mars/Olympus" is not a time zone SHADE knows')
    expect(() => scheduler.start([every('a', 100, async () => {}), at('a', '* * * * *', async () => {})])).toThrow('Schedule a is there twice')
  })
})

/** A cron schedule, in `timeZone` or the instance's. */
const at = (name: string, expression: string, run: ScheduledWork['run'], timeZone?: string, plugin?: string): ScheduledWork => ({ name, plugin, timing: { cron: parseCron(expression), timeZone }, run })
const minute = (time: number) => new Date(time).toISOString().slice(0, 16)

describe('Scheduler: cron schedules (decision 0013 point 13)', () => {
  it('runs a cron schedule once per due time across workers, in its time zone', async () => {
    const clock = manualClock(Date.parse('2026-10-23T00:00:00Z'))
    const { leases } = memoryCoordination(clock)
    const ran: string[] = []
    const workers = ['w1', 'w2', 'w3'].map(holder => worker(clock, leases, holder))
    for (const { scheduler } of workers) {
      scheduler.start([at('demo.report', '0 3 * * *', async () => {
        ran.push(minute(clock.now()))
      }, 'Europe/Amsterdam', 'demo')])
    }
    await clock.advance(3 * 86_400_000)
    // 03:00 in Amsterdam: 01:00 UTC in summer time, 02:00 UTC from 25 October. Once each, whichever worker took it.
    expect(ran).toEqual(['2026-10-23T01:00', '2026-10-24T01:00', '2026-10-25T02:00'])
    expect(workers.flatMap(({ outcomes }) => outcomes)).toEqual(Array(3).fill('committed'))
    // The same due-time mark as an interval schedule's: the due time in milliseconds.
    expect(await leases.once(`schedule:demo.report:${Date.parse('2026-10-25T02:00:00Z')}`, 60_000, 'w4')).toBe(false)
    await Promise.all(workers.map(({ scheduler }) => scheduler.stop()))
    await clock.advance(86_400_000)
    expect(ran).toHaveLength(3)
  }, 30_000)

  it('runs once on the night the clocks go back, and at the jump on the night they go forward', async () => {
    const clock = manualClock(Date.parse('2026-10-24T12:00:00Z'))
    const { leases } = memoryCoordination(clock)
    const ran: string[] = []
    const { scheduler } = worker(clock, leases, 'w1')
    scheduler.start([at('demo.night', '30 2 * * *', async () => {
      ran.push(minute(clock.now()))
    }, 'Europe/Amsterdam')])
    await clock.advance(2 * 86_400_000)
    // 02:30 happens twice on 25 October: the first time only (CEST, 00:30 UTC).
    expect(ran).toEqual(['2026-10-25T00:30', '2026-10-26T01:30'])
    await scheduler.stop()

    const spring = manualClock(Date.parse('2026-03-28T12:00:00Z'))
    const { scheduler: second } = worker(spring, memoryCoordination(spring).leases, 'w1')
    const sprung: string[] = []
    second.start([at('demo.night', '30 2 * * *', async () => {
      sprung.push(minute(spring.now()))
    }, 'Europe/Amsterdam')])
    await spring.advance(2 * 86_400_000)
    // 02:30 doesn't exist on 29 March: it runs at 03:00 CEST (01:00 UTC), the first minute after it.
    expect(sprung).toEqual(['2026-03-29T01:00', '2026-03-30T00:30'])
    await second.stop()
  }, 30_000)

  it('skips a cron due time while the previous run goes on, and aborts a run whose lease is lost', async () => {
    const clock = manualClock(Date.parse('2026-10-22T10:00:00Z'))
    // A lease store whose renewals fail from the moment Redis loses the lease.
    let renewals = true
    let tokens = 0
    const kept = new Map<string, { value: string, until: number }>()
    const live = (name: string) => {
      const entry = kept.get(name)
      return entry && entry.until > clock.now() ? entry : undefined
    }
    const leases = leasesOn({
      take: async (name, ttlMs, holder) => {
        if (live(name)) return null
        const token = ++tokens
        kept.set(name, { value: `${holder}:${token}`, until: clock.now() + ttlMs })
        return token
      },
      extend: async (name, value, ttlMs) => {
        if (!renewals || live(name)?.value !== value) return false
        kept.set(name, { value, until: clock.now() + ttlMs })
        return true
      },
      drop: async (name, value) => {
        if (live(name)?.value === value) kept.delete(name)
      },
      read: async (name) => {
        const entry = live(name)
        return entry ? { value: entry.value, ttlMs: entry.until - clock.now() } : null
      },
      claim: async (name, ttlMs, holder) => {
        if (live(name)) return false
        kept.set(name, { value: holder, until: clock.now() + ttlMs })
        return true
      }
    }, clock)
    let runs = 0
    const slow = gate()
    let seen: AbortSignal | undefined
    const a = worker(clock, leases, 'w1')
    const b = worker(clock, leases, 'w2')
    for (const { scheduler } of [a, b]) {
      scheduler.start([at('demo.sync', '* * * * *', async (_ctx, signal) => {
        runs++
        seen = signal
        await Promise.race([slow.opened, new Promise(resolve => signal.addEventListener('abort', resolve))])
      }, 'UTC', 'demo')])
    }
    await clock.advance(5 * 60_000)
    // Due every minute; the first run holds the lease, so the next four are skipped on both workers.
    expect(runs).toBe(1)
    expect((await leases.holderOf('schedule:demo.sync'))?.holder).toMatch(/^w[12]$/)
    // Its lease is lost: the run is aborted and rolled back, and a later due time runs again.
    renewals = false
    await clock.advance(SCHEDULE_LEASE_TTL_MS + 60_000)
    expect(seen?.aborted).toBe(true)
    expect([...a.outcomes, ...b.outcomes]).toContain('rolled back')
    expect(runs).toBe(2)
    slow.open()
    await Promise.all([a.scheduler.stop(), b.scheduler.stop()])
  }, 30_000)

  it('follows the instance\'s time zone for a cron schedule that names none, from the next due time on', async () => {
    const clock = manualClock(Date.parse('2026-07-01T00:00:00Z'))
    const { leases } = memoryCoordination(clock)
    let zone = 'Europe/Amsterdam'
    const ran: string[] = []
    const { scheduler, onError } = worker(clock, leases, 'w1', { timeZone: async () => zone })
    scheduler.start([at('demo.daily', '0 3 * * *', async () => {
      ran.push(minute(clock.now()))
    })])
    await clock.advance(10 * 3_600_000)
    expect(ran).toEqual(['2026-07-01T01:00'])
    // At 10:00 UTC the site moves to New York: 03:00 there is 07:00 UTC. Nothing runs for the time that just passed.
    zone = 'America/New_York'
    await clock.advance(86_400_000)
    expect(ran).toEqual(['2026-07-01T01:00', '2026-07-02T07:00'])
    // A time zone that can't be read is reported, and the schedule waits for one that can.
    zone = 'Mars/Olympus'
    await clock.advance(60_000)
    expect(onError).toHaveBeenCalledWith('demo.daily', expect.objectContaining({ message: expect.stringContaining('is not a time zone SHADE knows') }))
    zone = 'UTC'
    await clock.advance(86_400_000)
    expect(ran.at(-1)).toBe('2026-07-03T03:00')
    await scheduler.stop()
  }, 30_000)
})
