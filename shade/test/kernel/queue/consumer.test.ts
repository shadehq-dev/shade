import { describe, expect, it, vi } from 'vitest'
import { defineModule } from '../../../kernel/module.ts'
import { registerModules, setModuleSwitch } from '../../../kernel/module-switch.ts'
import { setMaintenance } from '../../../kernel/maintenance.ts'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory.ts'
import type { QueuedJob } from '../../../kernel/ports.ts'
import { QUEUE_POLL_MS, QUEUE_POSTPONE_MAX_MS, QUEUE_VISIBILITY_MS, QueueConsumer, QueueHandBack, retryDelay, type ConsumedQueue } from '../../../kernel/queue/consumer.ts'
import { OutboundFailure } from '../../../kernel/outbound-errors.ts'

// The parts these tests tag are the parts of switchable modules of the same name.
registerModules([defineModule({ name: 'forms', parts: ['forms'], always: false, switch: true })])

/*
 * The queue consumer (decision 0013 point 15) on the memory queue and a test clock: jobs run and are acked, a failing
 * job comes back after a growing wait and gives up past its retries, a try that takes too long counts as failed, a
 * queue runs at most its concurrency, and stopping waits for the jobs under way.
 */

function setup(overrides: Partial<ConsumedQueue> = {}, options: { stopWaitMs?: number } = {}) {
  const clock = manualClock()
  const ports = memoryCoordination(clock)
  const handled: unknown[] = []
  const settled: QueuedJob[] = []
  const errors: unknown[] = []
  const queue: ConsumedQueue = {
    name: 'test.jobs',
    concurrency: 2,
    retries: 2,
    backoffMs: 1000,
    timeoutMs: 5000,
    handle: async (job) => {
      handled.push(job.payload)
    },
    giveUp: async () => {},
    ...overrides
  }
  const consumer = new QueueConsumer({ queue: ports.queue, consumer: 'w1', clock, random: () => 0, onSettled: async job => void settled.push(job), onError: (_name, error) => void errors.push(error), ...options })
  return { clock, ports, handled, settled, errors, queue, consumer }
}

describe('the queue consumer (decision 0013 point 15)', () => {
  it('runs each job once, acks it and says it is done', async () => {
    const { clock, ports, handled, settled, errors, queue, consumer } = setup()
    await ports.queue.add('test.jobs', { n: 1 })
    consumer.start([queue])
    await clock.advance(0)
    expect(handled).toEqual([{ n: 1 }])
    expect(settled.map(job => job.payload)).toEqual([{ n: 1 }])
    expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
    // A job added later is claimed at the next poll, or at once when woken.
    await ports.queue.add('test.jobs', { n: 2 })
    await clock.advance(QUEUE_POLL_MS)
    expect(handled).toEqual([{ n: 1 }, { n: 2 }])
    await ports.queue.add('test.jobs', { n: 3 })
    consumer.wake()
    await clock.advance(0)
    expect(handled).toHaveLength(3)
    expect(errors).toEqual([])
    await consumer.stop()
  })

  it('leaves the jobs of a feature that is switched off waiting, and runs them when it is on (decision 0003 point 20.5)', async () => {
    const { clock, ports, handled, queue, consumer } = setup({ feature: 'forms' })
    await ports.queue.add('test.jobs', { n: 1 })
    setModuleSwitch(['forms'])
    try {
      consumer.start([queue])
      await clock.advance(QUEUE_POLL_MS * 2)
      expect(handled).toEqual([])
      expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 1, delayed: 0, claimed: 0 })
      setModuleSwitch([])
      await clock.advance(QUEUE_POLL_MS)
      expect(handled).toEqual([{ n: 1 }])
    } finally {
      setModuleSwitch([])
      await consumer.stop()
    }
  })

  it('claims a queue only while its `claimsHere` says so, and claims nothing when it can\'t tell', async () => {
    let here: boolean | Error = false
    const { clock, ports, handled, errors, queue, consumer } = setup({ claimsHere: async () => {
      if (here instanceof Error) throw here
      return here
    } })
    await ports.queue.add('test.jobs', { n: 1 })
    consumer.start([queue])
    await clock.advance(QUEUE_POLL_MS * 2)
    expect(handled).toEqual([])
    here = new Error('Redis is not answering')
    await clock.advance(QUEUE_POLL_MS)
    expect(handled).toEqual([])
    expect(errors).toEqual([here])
    expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 1, delayed: 0, claimed: 0 })
    here = true
    await clock.advance(QUEUE_POLL_MS)
    expect(handled).toEqual([{ n: 1 }])
    await consumer.stop()
  })

  it('claims nothing in maintenance mode: every queue\'s jobs stay in place until it ends (decision 0004 point 14.8)', async () => {
    const { clock, ports, handled, queue, consumer } = setup()
    await ports.queue.add('test.jobs', { n: 1 })
    setMaintenance({ on: true, message: null, since: null, by: null })
    try {
      consumer.start([queue])
      await clock.advance(QUEUE_POLL_MS * 2)
      expect(handled).toEqual([])
      expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 1, delayed: 0, claimed: 0 })
      setMaintenance()
      await clock.advance(QUEUE_POLL_MS)
      expect(handled).toEqual([{ n: 1 }])
    } finally {
      setMaintenance()
      await consumer.stop()
    }
  })

  it('leaves the jobs of a paused feature waiting too, and runs them once it is resumed (decision 0003 point 20.6)', async () => {
    const { clock, ports, handled, queue, consumer } = setup({ feature: 'forms' })
    await ports.queue.add('test.jobs', { n: 1 })
    setModuleSwitch([], ['forms'])
    try {
      consumer.start([queue])
      await clock.advance(QUEUE_POLL_MS * 2)
      expect(handled).toEqual([])
      setModuleSwitch([])
      await clock.advance(QUEUE_POLL_MS)
      expect(handled).toEqual([{ n: 1 }])
    } finally {
      setModuleSwitch([])
      await consumer.stop()
    }
  })

  it('tries a failing job again after 1, 2, 4… times the backoff, then gives it up with its last error', async () => {
    let tries = 0
    const gaveUp: { payload: unknown, error: unknown }[] = []
    const { clock, ports, settled, queue, consumer } = setup({
      handle: async () => {
        tries++
        throw new Error(`try ${tries}`)
      },
      giveUp: async (job, error) => void gaveUp.push({ payload: job.payload, error })
    })
    await ports.queue.add('test.jobs', { n: 1 })
    consumer.start([queue])
    await clock.advance(0)
    expect(tries).toBe(1)
    expect(await ports.queue.depth('test.jobs')).toMatchObject({ delayed: 1 })
    // The second try when it comes due, 1 s later (not at the next poll); the third 2 s after it.
    await clock.advance(999)
    expect(tries).toBe(1)
    await clock.advance(1)
    expect(tries).toBe(2)
    await clock.advance(1999)
    expect(tries).toBe(2)
    await clock.advance(1)
    expect(tries).toBe(3)
    // Past its two retries: given up, acked and done, never tried again.
    expect(gaveUp).toEqual([{ payload: { n: 1 }, error: new Error('try 3') }])
    expect(settled).toHaveLength(1)
    await clock.advance(QUEUE_POLL_MS * 4)
    expect(tries).toBe(3)
    expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
    expect(retryDelay(60_000, 1, () => 0)).toBe(60_000)
    expect(retryDelay(60_000, 4, () => 0)).toBe(480_000)
    // Capped at an hour, with up to 20 % jitter on top.
    expect(retryDelay(60_000, 20, () => 0)).toBe(3_600_000)
    expect(retryDelay(60_000, 1, () => 0.5)).toBe(66_000)
    await consumer.stop()
  })

  it('puts a job that met an open breaker back until its time, its try not counted, for at most a day (decision 0018 point 13)', async () => {
    const tries: number[] = []
    const gaveUp: unknown[] = []
    let open = true
    const { clock, ports, settled, queue, consumer } = setup({
      retries: 1,
      handle: async (job) => {
        tries.push(job.attempt)
        // Wrapped by the work that called out, as a plugin's code may.
        if (open) throw new Error('the delivery could not go out', { cause: new OutboundFailure('open', 'hooks.example.com', 'open', clock.now() + 30_000) })
      },
      giveUp: async (_job, error) => void gaveUp.push(error)
    })
    await ports.queue.add('test.jobs', { n: 1 })
    consumer.start([queue])
    await clock.advance(0)
    // Waits until the breaker's time, as often as it takes, never using up its single retry.
    for (let i = 0; i < 5; i++) await clock.advance(30_000)
    expect(tries).toEqual([1, 1, 1, 1, 1, 1])
    expect(gaveUp).toEqual([])
    expect(settled).toEqual([])
    open = false
    await clock.advance(30_000)
    expect(tries.at(-1)).toBe(1)
    expect(settled).toHaveLength(1)

    // After a day of waiting, tries count again: a host gone for good still ends in giveUp.
    open = true
    tries.length = 0
    await ports.queue.add('test.jobs', { n: 2 })
    consumer.wake()
    await clock.advance(0)
    await clock.advance(QUEUE_POSTPONE_MAX_MS)
    await clock.advance(QUEUE_POLL_MS * 20)
    expect(tries.at(-1)).toBe(2)
    expect(gaveUp).toHaveLength(1)
    await consumer.stop()
  })

  it('gives a job its handler hands back to the queue after the delay asked, as often as it takes, its try never counted (decision 0004 point 6.1)', async () => {
    const tries: number[] = []
    const gaveUp: unknown[] = []
    let handBack = true
    const { clock, ports, settled, queue, consumer } = setup({
      retries: 1,
      handle: async (job) => {
        tries.push(job.attempt)
        if (handBack) throw new QueueHandBack(10_000, 'Another container has the newer version')
      },
      giveUp: async (_job, error) => void gaveUp.push(error)
    })
    await ports.queue.add('test.jobs', { n: 1 })
    consumer.start([queue])
    await clock.advance(0)
    expect(tries).toEqual([1])
    // Not again before the delay, then once per delay, many more times than its retries.
    await clock.advance(5_000)
    expect(tries).toEqual([1])
    for (let i = 0; i < 5; i++) await clock.advance(10_000)
    expect(tries).toEqual([1, 1, 1, 1, 1, 1])
    expect(gaveUp).toEqual([])
    expect(settled).toEqual([])
    handBack = false
    await clock.advance(10_000)
    expect(tries.at(-1)).toBe(1)
    expect(settled).toHaveLength(1)
    expect(gaveUp).toEqual([])
    await consumer.stop()
  })

  it('counts a try past its time as failed, its signal aborted', async () => {
    let signal: AbortSignal | null = null
    const { clock, ports, queue, consumer } = setup({
      retries: 0,
      handle: async (_job, given) => {
        signal = given
        await new Promise(() => {})
      },
      giveUp: vi.fn(async () => {})
    })
    await ports.queue.add('test.jobs', { n: 1 })
    consumer.start([queue])
    await clock.advance(0)
    expect(signal!.aborted).toBe(false)
    await clock.advance(5000)
    expect(signal!.aborted).toBe(true)
    expect(queue.giveUp).toHaveBeenCalledWith(expect.objectContaining({ payload: { n: 1 } }), new Error('It did not finish within 5 seconds'))
    await consumer.stop()
  })

  it('runs at most its concurrency at once, and claims more as places free up', async () => {
    const release: (() => void)[] = []
    const { clock, ports, handled, queue, consumer } = setup({
      handle: async (job) => {
        handled.push(job.payload)
        await new Promise<void>(resolve => void release.push(resolve))
      }
    })
    for (const n of [1, 2, 3]) await ports.queue.add('test.jobs', { n })
    consumer.start([queue])
    await clock.advance(0)
    expect(handled).toEqual([{ n: 1 }, { n: 2 }])
    release.shift()!()
    await clock.advance(0)
    expect(handled).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }])
    // Stopping waits for the jobs under way.
    let stopped = false
    const stopping = consumer.stop().then(() => void (stopped = true))
    await clock.advance(0)
    expect(stopped).toBe(false)
    for (const done of release.splice(0)) done()
    await stopping
    expect(stopped).toBe(true)
  })

  it('gives a job not done by the stop deadline back to its queue at once, its signal aborted and its try not counted (decision 0004 point 13.3)', async () => {
    let signal: AbortSignal | null = null
    const { clock, ports, settled, errors, queue, consumer } = setup({
      handle: async (_job, given) => {
        signal = given
        // A handler that ignores its signal: the job is given back all the same.
        await new Promise(() => {})
      },
      giveUp: vi.fn(async () => {})
    }, { stopWaitMs: 2000 })
    const id = await ports.queue.add('test.jobs', { n: 1 })
    consumer.start([queue])
    await clock.advance(0)
    let stopped = false
    const stopping = consumer.stop().then(() => void (stopped = true))
    await clock.advance(1999)
    expect(stopped).toBe(false)
    expect(signal!.aborted).toBe(false)
    await clock.advance(1)
    await stopping
    expect(signal!.aborted).toBe(true)
    // Back in the queue now, not once its claim runs out, with the same attempt; neither settled nor given up.
    expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 1, delayed: 0, claimed: 0 })
    expect(await ports.queue.claim('test.jobs', 'w2', { max: 1, visibilityMs: QUEUE_VISIBILITY_MS })).toEqual([expect.objectContaining({ id, attempt: 1, payload: { n: 1 } })])
    expect(settled).toEqual([])
    expect(queue.giveUp).not.toHaveBeenCalled()
    expect(errors).toEqual([])
  })

  it('acks a job only once it is recorded: one whose record failed comes back, never acked and forgotten', async () => {
    let failSettle = 1
    const { clock, ports, handled, settled, errors, queue } = setup()
    const consumer = new QueueConsumer({
      queue: ports.queue,
      consumer: 'w1',
      clock,
      onSettled: async (job) => {
        if (failSettle-- > 0) throw new Error('Postgres went away')
        settled.push(job)
      },
      onError: (_name, error) => void errors.push(error)
    })
    await ports.queue.add('test.jobs', { n: 1 })
    consumer.start([queue])
    await clock.advance(0)
    expect(handled).toEqual([{ n: 1 }])
    expect(errors).toEqual([new Error('Postgres went away')])
    // Still claimed: the record of it is not written, so it is not acked either.
    expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 0, delayed: 0, claimed: 1 })
    // Its claim runs out: it comes back as a next try, and this time it is recorded and acked.
    await clock.advance(QUEUE_VISIBILITY_MS + QUEUE_POLL_MS)
    expect(settled).toMatchObject([{ payload: { n: 1 }, attempt: 2 }])
    expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
    await consumer.stop()
  })

  it('gives up a job claimed again past its last try without running it: its tries stopped the worker', async () => {
    const gaveUp: unknown[] = []
    const { clock, ports, handled, settled, queue, consumer } = setup({ retries: 1, giveUp: async (_job, error) => void gaveUp.push(error) })
    await ports.queue.add('test.jobs', { n: 1 })
    // Two workers died with it: claimed twice, never acked.
    for (const worker of ['w0', 'w9']) {
      expect(await ports.queue.claim('test.jobs', worker, { max: 1, visibilityMs: QUEUE_VISIBILITY_MS })).toHaveLength(1)
      await clock.advance(QUEUE_VISIBILITY_MS)
    }
    consumer.start([queue])
    await clock.advance(0)
    expect(handled).toEqual([])
    expect(gaveUp).toEqual([new Error('It stopped its worker on its last try')])
    expect(settled).toMatchObject([{ attempt: 3 }])
    expect(await ports.queue.depth('test.jobs')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
    await consumer.stop()
  })

  it('refuses a queue whose try lasts as long as a claim', () => {
    const { queue, consumer } = setup({ timeoutMs: QUEUE_VISIBILITY_MS })
    expect(() => consumer.start([queue])).toThrow(/longer than a claim lasts/)
  })
})

describe('the queue consumer metrics (decision 0018 point 11.4)', () => {
  it('counts jobs done, retried and given up per queue', async () => {
    const { metrics } = await import('../../../kernel/metrics.ts')
    const { clock, ports, queue, consumer } = setup({
      name: 'test.metrics',
      retries: 1,
      handle: async (job) => {
        if ((job.payload as { fail?: boolean }).fail) throw new Error('no')
      }
    })
    await ports.queue.add('test.metrics', { n: 1 })
    await ports.queue.add('test.metrics', { fail: true })
    consumer.start([queue])
    await clock.advance(0)
    await clock.advance(1000)
    await consumer.stop()
    const text = await metrics.render()
    expect(text).toContain('shade_queue_jobs_total{queue="test.metrics",outcome="done"} 1\n')
    expect(text).toContain('shade_queue_jobs_total{queue="test.metrics",outcome="retried"} 1\n')
    expect(text).toContain('shade_queue_jobs_total{queue="test.metrics",outcome="gave_up"} 1\n')
  })
})
