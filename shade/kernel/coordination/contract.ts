import { getEventListeners } from 'node:events'
import { describe, expect, it } from 'vitest'
import type { CoordinationPorts, ShadeMessage } from '../ports.ts'
import { BREAKER_FIRST_OPEN_MS, BREAKER_JITTER, BREAKER_MAX_OPEN_MS } from './breakers.ts'

/*
 * The contract every implementation of the ports for work in flight keeps (decision 0007 point 3; module platform
 * design §4.2, §4.5, §8): run on the memory ports (`leases.test.ts`, unit) and on the Redis driver
 * (`apps/api/src/redis/driver.test.ts`, in the db project). For tests only.
 *
 * Times are a few hundred milliseconds: on Redis they pass for real (its keys expire on the server), on the memory
 * ports a test clock moves.
 */

/** One implementation, fresh for a case. */
interface CoordinationHarness {
  ports: CoordinationPorts
  /** Lets `ms` pass: real time on Redis, the test clock on the memory ports. */
  wait(ms: number): Promise<void>
  /** Drops the connection messages arrive on, as a network failure would, and lets it come back. */
  reconnect(): Promise<void>
  /** As if Redis restarted and kept nothing (the deploy template's Valkey keeps no data on disk): every key is gone. */
  restart(): Promise<void>
  /** Closes connections and removes what the case stored. */
  close?(): Promise<void>
}

/** The base time to live of the cases when an implementation names none (the memory ports, whose clock is the test's). */
const DEFAULT_TTL_MS = 400

/** Waits (in real time) until `check` passes, for what arrives asynchronously (messages). */
async function eventually(check: () => void | Promise<void>, timeoutMs = 3000): Promise<void> {
  const until = Date.now() + timeoutMs
  for (;;) {
    try {
      await check()
      return
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }
}

/**
 * Registers the contract's cases for one implementation; `make` gives a fresh one for each case. `TTL` is the cases'
 * base time to live, and every wait scales with it. An implementation on a real clock names a long one: a stall of the
 * event loop or of its server longer than a third of it would expire a lease between two renewals, and the case would
 * fail for a reason that is not the contract's.
 */
export function coordinationContract(name: string, make: () => CoordinationHarness | Promise<CoordinationHarness>, TTL = DEFAULT_TTL_MS): void {
  const run = (test: (harness: CoordinationHarness) => Promise<void>) => async () => {
    const harness = await make()
    try {
      await test(harness)
    } finally {
      await harness.close?.()
    }
  }

  describe(`the leases of ${name}`, () => {
    it('gives a lease to one holder at a time', run(async ({ ports: { leases } }) => {
      const holders = ['a', 'b', 'c', 'd', 'e']
      const taken = await Promise.all(holders.map(holder => leases.acquire('schedule:purge', TTL, holder)))
      expect(taken.filter(Boolean)).toHaveLength(1)
      expect((await leases.holderOf('schedule:purge'))?.holder).toBe(holders[taken.findIndex(Boolean)])
      expect(await leases.acquire('schedule:purge', TTL, 'f')).toBeNull()
      // Another name is another lease; a holder's name may contain ':'.
      expect(await leases.acquire('schedule:other', TTL, 'worker:1')).not.toBeNull()
      expect((await leases.holderOf('schedule:other'))?.holder).toBe('worker:1')
      expect(await leases.holderOf('schedule:none')).toBeNull()
    }))

    it('lets another holder take over after the lease expires', run(async ({ ports: { leases }, wait }) => {
      expect(await leases.acquire('process:x', TTL, 'a')).not.toBeNull()
      await wait(TTL / 2)
      expect(await leases.acquire('process:x', TTL, 'b')).toBeNull()
      await wait(TTL)
      expect(await leases.holderOf('process:x')).toBeNull()
      const taken = await leases.acquire('process:x', TTL, 'b')
      expect(taken).not.toBeNull()
      const holder = await leases.holderOf('process:x')
      expect(holder?.holder).toBe('b')
      expect(Math.abs(holder!.expiresAt - taken!.expiresAt)).toBeLessThan(TTL / 2)
    }))

    it('renews and releases only for the holder', run(async ({ ports: { leases }, wait }) => {
      const a = (await leases.acquire('job', TTL, 'a'))!
      await wait(TTL * 0.6)
      const before = a.expiresAt
      expect(await a.renew()).toBe(true)
      expect(a.expiresAt).toBeGreaterThanOrEqual(before)
      await wait(TTL * 0.6)
      // Renewed: still a's, past its first time to live.
      expect(await leases.acquire('job', TTL, 'b')).toBeNull()
      await wait(TTL * 1.5)
      const b = (await leases.acquire('job', TTL, 'b'))!
      expect(b).not.toBeNull()
      // a lost it: it can neither extend nor give up b's lease.
      expect(await a.renew()).toBe(false)
      await a.release()
      expect((await leases.holderOf('job'))?.holder).toBe('b')
      await b.release()
      expect(b.lost.aborted).toBe(true)
      expect(await leases.holderOf('job')).toBeNull()
      expect(await leases.acquire('job', TTL, 'c')).not.toBeNull()
    }))

    it('raises the fencing token on every new holder', run(async ({ ports: { leases }, wait }) => {
      const a = (await leases.acquire('fenced', TTL, 'a'))!
      await a.release()
      const b = (await leases.acquire('fenced', TTL, 'b'))!
      expect(b.token).toBeGreaterThan(a.token)
      await wait(TTL * 1.5)
      const c = (await leases.acquire('fenced', TTL, 'c'))!
      expect(c.token).toBeGreaterThan(b.token)
      expect(Number.isInteger(c.token)).toBe(true)
    }))

    it('raises the fencing token past every earlier one after Redis restarted and kept nothing', run(async ({ ports: { leases }, restart }) => {
      const a = (await leases.acquire('fenced', TTL, 'a'))!
      await a.release()
      await restart()
      const b = (await leases.acquire('fenced', TTL, 'b'))!
      expect(b.token).toBeGreaterThan(a.token)
      expect(Number.isSafeInteger(b.token)).toBe(true)
    }))

    it('aborts lost when a renewal fails', run(async ({ ports: { leases }, wait }) => {
      const a = (await leases.acquire('lost', TTL, 'a'))!
      await wait(TTL * 1.5)
      expect(await leases.acquire('lost', TTL, 'b')).not.toBeNull()
      expect(a.lost.aborted).toBe(false)
      expect(await a.renew()).toBe(false)
      expect(a.lost.aborted).toBe(true)

      // `hold` renews on its own until its signal aborts, then gives the lease up.
      const stop = new AbortController()
      const held = (await leases.hold('held', TTL, 'a', stop.signal))!
      expect(held).not.toBeNull()
      await wait(TTL * 2.5)
      expect(held.lost.aborted).toBe(false)
      expect(await leases.acquire('held', TTL, 'b')).toBeNull()
      stop.abort()
      expect(held.lost.aborted).toBe(true)
      await wait(1)
      let taken = null
      await eventually(async () => expect(taken ??= await leases.acquire('held', TTL, 'b')).not.toBeNull())
      // Nothing to hold when it is taken, or when the signal already aborted.
      expect(await leases.hold('held', TTL, 'c', new AbortController().signal)).toBeNull()
      expect(await leases.hold('free', TTL, 'c', AbortSignal.abort())).toBeNull()
    }))

    it('holds again a lease whose key still holds the holder\'s value, and never one taken over or run out', run(async ({ ports: { leases }, wait }) => {
      const stop = new AbortController()
      const first = (await leases.acquire('resumed', TTL, 'a'))!
      // A renewal that went unanswered: the lease is lost to its holder, the key still says a.
      const again = (await leases.resume('resumed', TTL, 'a', first.token, stop.signal))!
      expect(again.token).toBe(first.token)
      await wait(TTL * 2.5)
      expect(again.lost.aborted).toBe(false)
      expect((await leases.holderOf('resumed'))?.holder).toBe('a')
      // Another holder's token, or a's after b took over, is not this key's value.
      expect(await leases.resume('resumed', TTL, 'b', first.token, stop.signal)).toBeNull()
      stop.abort()
      await eventually(async () => expect(await leases.holderOf('resumed')).toBeNull())
      expect(await leases.resume('resumed', TTL, 'a', first.token, new AbortController().signal)).toBeNull()
      expect(await leases.acquire('resumed', TTL, 'b')).not.toBeNull()
      expect(await leases.resume('resumed', TTL, 'a', first.token, new AbortController().signal)).toBeNull()
    }))

    it('leaves no listener on a signal kept across many leases', run(async ({ ports: { leases } }) => {
      const kept = new AbortController()
      for (let round = 0; round < 12; round++) {
        const held = (await leases.hold('kept', TTL, 'a', kept.signal))!
        await held.release()
      }
      // Each lease's give-up went with it: past ten, Node would warn of a leak (MaxListenersExceededWarning).
      expect(getEventListeners(kept.signal, 'abort')).toHaveLength(0)
      expect(await leases.holderOf('kept')).toBeNull()
    }))

    it('marks a due time once across holders, until it expires', run(async ({ ports: { leases }, wait }) => {
      const taken = await Promise.all(['a', 'b', 'c', 'd'].map(holder => leases.once('schedule:purge:1000', TTL, holder)))
      expect(taken.filter(Boolean)).toHaveLength(1)
      expect(await leases.once('schedule:purge:1000', TTL, 'e')).toBe(false)
      // Another due time is another mark, and a mark is not a lease of the same name.
      expect(await leases.once('schedule:purge:2000', TTL, 'b')).toBe(true)
      expect(await leases.acquire('schedule:purge:1000', TTL, 'b')).not.toBeNull()
      await wait(TTL * 1.5)
      expect(await leases.once('schedule:purge:1000', TTL, 'e')).toBe(true)
    }))
  })

  describe(`the queue of ${name}`, () => {
    it('gives each job to one consumer, and forgets it once acked', run(async ({ ports: { queue } }) => {
      const id = await queue.add('mail', { to: 'a@example.test', n: 1.5, list: [] })
      expect(await queue.depth('mail')).toEqual({ ready: 1, delayed: 0, claimed: 0 })
      const [job, ...rest] = await queue.claim('mail', 'c1', { max: 10, visibilityMs: 60_000 })
      expect(rest).toEqual([])
      expect(job).toMatchObject({ id, queue: 'mail', payload: { to: 'a@example.test', n: 1.5, list: [] }, attempt: 1 })
      expect(job!.enqueuedAt).toBeGreaterThan(0)
      expect(await queue.claim('mail', 'c2', { max: 10, visibilityMs: 60_000 })).toEqual([])
      expect(await queue.depth('mail')).toEqual({ ready: 0, delayed: 0, claimed: 1 })
      await queue.ack('mail', id)
      expect(await queue.depth('mail')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
      // Acking twice, or an unknown job, changes nothing.
      await queue.ack('mail', id)
      await queue.ack('mail', 'unknown')
    }))

    it('claims at most max jobs, oldest first', run(async ({ ports: { queue } }) => {
      for (const n of [1, 2, 3]) await queue.add('q', { n })
      expect((await queue.claim('q', 'c1', { max: 2, visibilityMs: 60_000 })).map(job => job.payload)).toEqual([{ n: 1 }, { n: 2 }])
      expect((await queue.claim('q', 'c1', { max: 2, visibilityMs: 60_000 })).map(job => job.payload)).toEqual([{ n: 3 }])
    }))

    it('gives a job nobody acked to another consumer after its visibility time', run(async ({ ports: { queue }, wait }) => {
      const id = await queue.add('q', { n: 1 })
      expect(await queue.claim('q', 'c1', { max: 1, visibilityMs: TTL })).toHaveLength(1)
      expect(await queue.claim('q', 'c2', { max: 1, visibilityMs: TTL })).toEqual([])
      await wait(TTL * 1.5)
      const [again] = await queue.claim('q', 'c2', { max: 1, visibilityMs: TTL })
      expect(again).toMatchObject({ id, attempt: 2 })
      await queue.ack('q', id)
      expect(await queue.depth('q')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
    }))

    it('counts a claim that ran out as a try: a job that stops its worker each time ends', run(async ({ ports: { queue }, wait }) => {
      const id = await queue.add('q', { n: 1 })
      expect(await queue.claim('q', 'c1', { max: 1, visibilityMs: TTL })).toMatchObject([{ id, attempt: 1 }])
      await wait(TTL * 1.5)
      expect(await queue.claim('q', 'c2', { max: 1, visibilityMs: TTL })).toMatchObject([{ id, attempt: 2 }])
      await wait(TTL * 1.5)
      const [again] = await queue.claim('q', 'c1', { max: 1, visibilityMs: TTL })
      expect(again).toMatchObject({ id, attempt: 3, payload: { n: 1 } })
      // A retry counts on from there.
      await queue.retry('q', again!, 0)
      expect(await queue.claim('q', 'c1', { max: 1, visibilityMs: TTL })).toMatchObject([{ id, attempt: 4 }])
    }))

    it('keeps working after Redis restarted and kept nothing', run(async ({ ports: { queue }, restart }) => {
      await queue.add('q', { n: 1 })
      expect(await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })).toHaveLength(1)
      await restart()
      // The job claimed before is gone with Redis (the outbox sends it again); a job added now runs.
      const id = await queue.add('q', { n: 2 })
      expect(await queue.depth('q')).toEqual({ ready: 1, delayed: 0, claimed: 0 })
      expect(await queue.claim('q', 'c1', { max: 5, visibilityMs: 60_000 })).toMatchObject([{ id, payload: { n: 2 } }])
      await queue.ack('q', id)
      expect(await queue.depth('q')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
      // A queue never added to since is claimed from too.
      await restart()
      expect(await queue.claim('q', 'c1', { max: 5, visibilityMs: 60_000 })).toEqual([])
    }))

    it('holds a delayed job until it is due, and retries with the attempt raised', run(async ({ ports: { queue }, wait }) => {
      const id = await queue.add('q', { n: 1 }, { delayMs: TTL })
      expect(await queue.depth('q')).toEqual({ ready: 0, delayed: 1, claimed: 0 })
      expect(await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })).toEqual([])
      await wait(TTL * 1.5)
      const [job] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      expect(job).toMatchObject({ id, attempt: 1 })
      await queue.retry('q', job!, TTL)
      expect(await queue.depth('q')).toEqual({ ready: 0, delayed: 1, claimed: 0 })
      expect(await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })).toEqual([])
      await wait(TTL * 1.5)
      const [retried] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      expect(retried).toMatchObject({ id, attempt: 2, payload: { n: 1 }, enqueuedAt: job!.enqueuedAt })
    }))

    it('postpones a job without raising its attempt, and keeps when that began through later retries', run(async ({ ports: { queue }, wait }) => {
      const id = await queue.add('q', { n: 1 })
      const [job] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      expect(job!.postponedSince).toBeUndefined()
      await queue.postpone('q', job!, TTL)
      expect(await queue.depth('q')).toEqual({ ready: 0, delayed: 1, claimed: 0 })
      await wait(TTL * 1.5)
      const [postponed] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      expect(postponed).toMatchObject({ id, attempt: 1, payload: { n: 1 } })
      const since = postponed!.postponedSince!
      expect(since).toBeGreaterThan(0)
      // Postponed again: the first time stays.
      await queue.postpone('q', postponed!, TTL)
      await wait(TTL * 1.5)
      const [again] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      expect(again).toMatchObject({ id, attempt: 1, postponedSince: since })
      await queue.retry('q', again!, TTL)
      await wait(TTL * 1.5)
      const [retried] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      expect(retried).toMatchObject({ id, attempt: 2, postponedSince: since })
    }))

    it('gives a released job back at once, its attempt and dedupe key kept (decision 0004 point 13.3)', run(async ({ ports: { queue } }) => {
      const id = await queue.add('q', { n: 1 }, { dedupeKey: 'order-8' })
      const [job] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      await queue.release('q', job!)
      expect(await queue.add('q', { n: 2 }, { dedupeKey: 'order-8' })).toBe(id)
      const [again] = await queue.claim('q', 'c2', { max: 1, visibilityMs: 60_000 })
      expect(again).toMatchObject({ id, attempt: 1, payload: { n: 1 }, enqueuedAt: job!.enqueuedAt })
      expect(again!.postponedSince).toBeUndefined()
      expect(await queue.depth('q')).toEqual({ ready: 0, delayed: 0, claimed: 1 })
    }))

    it('gives a released job back after a delay when asked, its attempt and dedupe key kept (decision 0004 point 6.1)', run(async ({ ports: { queue }, wait }) => {
      const id = await queue.add('q', { n: 1 }, { dedupeKey: 'task-1' })
      const [job] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      await queue.release('q', job!, TTL)
      expect(await queue.add('q', { n: 2 }, { dedupeKey: 'task-1' })).toBe(id)
      expect(await queue.depth('q')).toEqual({ ready: 0, delayed: 1, claimed: 0 })
      expect(await queue.claim('q', 'c2', { max: 1, visibilityMs: 60_000 })).toEqual([])
      await wait(TTL * 1.5)
      const [again] = await queue.claim('q', 'c2', { max: 1, visibilityMs: 60_000 })
      expect(again).toMatchObject({ id, attempt: 1, payload: { n: 1 }, enqueuedAt: job!.enqueuedAt })
      expect(again!.postponedSince).toBeUndefined()
    }))

    it('keeps one job per dedupe key until it is acked', run(async ({ ports: { queue } }) => {
      const id = await queue.add('q', { n: 1 }, { dedupeKey: 'order-7' })
      expect(await queue.add('q', { n: 2 }, { dedupeKey: 'order-7' })).toBe(id)
      expect(await queue.depth('q')).toEqual({ ready: 1, delayed: 0, claimed: 0 })
      const [job] = await queue.claim('q', 'c1', { max: 5, visibilityMs: 60_000 })
      expect(await queue.add('q', { n: 3 }, { dedupeKey: 'order-7' })).toBe(id)
      await queue.ack('q', job!.id)
      expect(await queue.add('q', { n: 4 }, { dedupeKey: 'order-7' })).not.toBe(id)
      await expect(queue.add('q', {}, { dedupeKey: 'two\nlines' })).rejects.toThrow('one line')
    }))

    it('tells whether it holds the job added under a dedupe key: until it is acked, and not after Redis restarted', run(async ({ ports: { queue }, restart }) => {
      expect(await queue.holds('q', 'order-9')).toBe(false)
      await queue.add('q', { n: 1 }, { dedupeKey: 'order-9' })
      expect(await queue.holds('q', 'order-9')).toBe(true)
      expect(await queue.holds('other', 'order-9')).toBe(false)
      const [job] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      await queue.retry('q', job!, 60_000)
      expect(await queue.holds('q', 'order-9')).toBe(true)
      await restart()
      expect(await queue.holds('q', 'order-9')).toBe(false)
      await queue.add('q', { n: 2 }, { dedupeKey: 'order-10' })
      const [again] = await queue.claim('q', 'c1', { max: 1, visibilityMs: 60_000 })
      await queue.ack('q', again!.id)
      expect(await queue.holds('q', 'order-10')).toBe(false)
    }))
  })

  describe(`the messages of ${name}`, () => {
    it('tells every subscriber of a channel, and no one after they unsubscribe', run(async ({ ports: { messages } }) => {
      const first: ShadeMessage[] = []
      const second: ShadeMessage[] = []
      const roles: ShadeMessage[] = []
      const stopFirst = await messages.subscribe('packages', message => first.push(message))
      await messages.subscribe('packages', message => second.push(message))
      await messages.subscribe('roles', message => roles.push(message))
      await messages.publish('packages', { kind: 'switched', version: '3' })
      await eventually(() => expect([first, second]).toEqual([[{ kind: 'switched', version: '3' }], [{ kind: 'switched', version: '3' }]]))
      expect(roles).toEqual([])
      await stopFirst()
      await messages.publish('packages', { kind: 'installed' })
      await eventually(() => expect(second).toHaveLength(2))
      expect(second[1]).toEqual({ kind: 'installed' })
      expect(first).toHaveLength(1)
    }))

    it('carries only kind and version: a message says re-read, never the truth', run(async ({ ports: { messages } }) => {
      const got: ShadeMessage[] = []
      await messages.subscribe('site', message => got.push(message))
      await messages.publish('site', { kind: 'changed', siteUrl: 'https://evil.example' } as ShadeMessage)
      await eventually(() => expect(got).toEqual([{ kind: 'changed' }]))
      // Kept: a message of the wrong shape on purpose, which the port must refuse.
      await expect(messages.publish('site', { version: '1' } as unknown as ShadeMessage)).rejects.toThrow('re-read')
    }))

    it('runs onReconnect after a lost connection, and still delivers afterwards', run(async ({ ports: { messages }, reconnect }) => {
      const got: ShadeMessage[] = []
      let reconnected = 0
      await messages.subscribe('restart', message => got.push(message), () => reconnected++)
      expect(reconnected).toBe(0)
      await reconnect()
      await eventually(() => expect(reconnected).toBe(1))
      await messages.publish('restart', { kind: 'requested' })
      await eventually(() => expect(got).toEqual([{ kind: 'requested' }]))
    }))
  })

  describe(`the counters of ${name}`, () => {
    /*
     * `resetAt` is when the window ends as the implementation reports it: on Redis the key's time left (PTTL) added to
     * the clock of the process when the reply arrives, so hits of one window may differ by the latency of their
     * replies (a few ms, more on a loaded machine). The window itself is one: the counts say so, and a later hit must
     * not push its end out. `SPREAD` is what the reports may differ by, well under the `TTL / 2` a moved end would show.
     */
    const SPREAD = TTL / 4

    it('counts every hit of a burst once, in a fixed window', run(async ({ ports: { counters } }) => {
      // A long window, so a burst slowed by a loaded machine still falls in it.
      const hits = await Promise.all(Array.from({ length: 20 }, () => counters.hit('sign-in:203.0.113.7', { limit: 5, windowMs: 60_000 })))
      // One window: had a second one started during the burst, a count would repeat.
      expect(hits.map(hit => hit.count).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
      expect(hits.filter(hit => hit.allowed)).toHaveLength(5)
      const ends = hits.map(hit => hit.resetAt)
      expect(Math.min(...ends)).toBeGreaterThan(0)
      expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(SPREAD)
    }))

    it('ends a window where its first hit put it: a later hit does not move it', run(async ({ ports: { counters }, wait }) => {
      const first = await counters.hit('sign-in:203.0.113.8', { limit: 5, windowMs: TTL })
      expect(first).toMatchObject({ count: 1, allowed: true })
      await wait(TTL / 2)
      const second = await counters.hit('sign-in:203.0.113.8', { limit: 5, windowMs: TTL })
      expect(second.count).toBe(2)
      // A counter that set a new expiry on each hit would report an end `TTL / 2` later.
      expect(Math.abs(second.resetAt - first.resetAt)).toBeLessThanOrEqual(SPREAD)
      await wait(TTL)
      expect(await counters.hit('sign-in:203.0.113.8', { limit: 5, windowMs: TTL })).toMatchObject({ count: 1, allowed: true })
    }))

    it('reads a counter without counting, and reads 0 once its window ended', run(async ({ ports: { counters }, wait }) => {
      expect(await counters.peek('sign-in:203.0.113.9')).toBe(0)
      await counters.hit('sign-in:203.0.113.9', { limit: 5, windowMs: TTL })
      await counters.hit('sign-in:203.0.113.9', { limit: 5, windowMs: TTL })
      expect(await counters.peek('sign-in:203.0.113.9')).toBe(2)
      expect(await counters.peek('sign-in:203.0.113.9')).toBe(2)
      await wait(TTL * 1.5)
      expect(await counters.peek('sign-in:203.0.113.9')).toBe(0)
    }))

    it('starts a counter again when it is reset', run(async ({ ports: { counters } }) => {
      await counters.hit('k', { limit: 1, windowMs: 60_000 })
      expect(await counters.hit('k', { limit: 1, windowMs: 60_000 })).toMatchObject({ count: 2, allowed: false })
      await counters.reset('k')
      expect(await counters.hit('k', { limit: 1, windowMs: 60_000 })).toMatchObject({ count: 1, allowed: true })
    }))

    it('lists the counters under a prefix, and not those whose window ended', run(async ({ ports: { counters }, wait }) => {
      await counters.hit('listed:a:one', { limit: 5, windowMs: TTL })
      await counters.hit('listed:b:two', { limit: 5, windowMs: 60_000 })
      await counters.hit('other:c', { limit: 5, windowMs: 60_000 })
      expect((await counters.keys('listed:')).sort()).toEqual(['listed:a:one', 'listed:b:two'])
      await wait(TTL * 1.5)
      expect(await counters.keys('listed:')).toEqual(['listed:b:two'])
    }))
  })

  describe(`the breakers of ${name}`, () => {
    /*
     * The open times are SHADE's (30 seconds and up), too long to wait for on Redis: these cases check what opens,
     * what closes and the times given. The probe and the doubling are run with a test clock on the memory ports
     * (`shade/test/kernel/coordination/breakers.test.ts`).
     */
    const fail = { ok: false, probe: false, note: 'timeout' }
    const answer = { ok: true, probe: false }
    /** The open time, measured from when it opened (each implementation's own clock). */
    const opensFor = (view: { retryAt: number | null, since: number | null }, wait = BREAKER_FIRST_OPEN_MS) => {
      const time = view.retryAt! - view.since!
      expect(time).toBeGreaterThanOrEqual(wait)
      expect(time).toBeLessThanOrEqual(Math.round(wait * (1 + BREAKER_JITTER)))
    }

    it('opens at five failures that are half the calls or more, and then refuses until its time', run(async ({ ports: { breakers } }) => {
      for (let i = 0; i < 6; i++) await breakers.record('email:smtp.example.org', answer)
      for (let i = 0; i < 5; i++) expect(await breakers.record('email:smtp.example.org', fail)).toMatchObject({ state: 'closed', opened: false })
      // Five of eleven is less than half: still closed. The sixth failure makes it half.
      const opened = await breakers.record('email:smtp.example.org', fail)
      expect(opened).toMatchObject({ state: 'open', opened: true })
      opensFor(opened)
      expect(await breakers.admit('email:smtp.example.org', 10_000)).toEqual({ allowed: false, retryAt: opened.retryAt })
      // A call that went out before it opened and fails late changes nothing.
      expect(await breakers.record('email:smtp.example.org', fail)).toMatchObject({ state: 'open', retryAt: opened.retryAt, opened: false })
      // Other keys are their own.
      expect(await breakers.admit('package:shop:smtp.example.org', 10_000)).toEqual({ allowed: true, probe: false })
    }))

    it('never opens on answers, and closes on one', run(async ({ ports: { breakers } }) => {
      for (let i = 0; i < 20; i++) expect(await breakers.record('webhooks:hooks.example.com', answer)).toMatchObject({ state: 'closed' })
      for (let i = 0; i < 5; i++) await breakers.record('webhooks:down.example.com', fail)
      expect((await breakers.admit('webhooks:down.example.com', 10_000)).allowed).toBe(false)
      expect(await breakers.record('webhooks:down.example.com', answer)).toEqual({ state: 'closed', retryAt: null, since: null, opened: false })
      expect(await breakers.admit('webhooks:down.example.com', 10_000)).toEqual({ allowed: true, probe: false })
    }))

    it('stays open as long as a 429 asks, up to five minutes', run(async ({ ports: { breakers } }) => {
      let last = await breakers.record('email:api.brevo.com', { ...fail, note: '429', retryAfterMs: 120_000 })
      for (let i = 0; i < 4; i++) last = await breakers.record('email:api.brevo.com', { ...fail, note: '429', retryAfterMs: 120_000 })
      expect(last.state).toBe('open')
      expect(last.retryAt! - last.since!).toBe(120_000)
      for (let i = 0; i < 5; i++) last = await breakers.record('email:smtp.example.com:587', { ...fail, note: '429', retryAfterMs: 3_600_000 })
      expect(last.retryAt! - last.since!).toBe(BREAKER_MAX_OPEN_MS)
    }))

    it('lists the breakers that are not closed, and lets "Try now" make the next call the probe', run(async ({ ports: { breakers } }) => {
      expect(await breakers.list()).toEqual([])
      for (let i = 0; i < 5; i++) await breakers.record('email:smtp.example.org', { ...fail, note: '503' })
      await breakers.record('webhooks:hooks.example.com', fail)
      const [listed, ...rest] = await breakers.list()
      expect(rest).toEqual([])
      expect(listed).toMatchObject({ key: 'email:smtp.example.org', state: 'open', lastFailure: '503' })
      expect(listed!.retryAt - listed!.since).toBeGreaterThanOrEqual(BREAKER_FIRST_OPEN_MS)
      expect(await breakers.reset('webhooks:hooks.example.com')).toBe(false)
      expect(await breakers.reset('email:smtp.example.org')).toBe(true)
      expect(await breakers.list()).toMatchObject([{ key: 'email:smtp.example.org', state: 'half-open', since: listed!.since }])
      expect(await breakers.admit('email:smtp.example.org', 10_000)).toEqual({ allowed: true, probe: true })
      await breakers.record('email:smtp.example.org', { ...answer, probe: true })
      expect(await breakers.list()).toEqual([])
    }))

    it('keeps at most a group\'s limit of keys, dropping the least used', run(async ({ ports: { breakers } }) => {
      const group = { name: 'package:shop', limit: 2 }
      for (let i = 0; i < 5; i++) await breakers.record('package:shop:a.example.com', { ...fail, group })
      expect((await breakers.admit('package:shop:a.example.com', 10_000)).allowed).toBe(false)
      await breakers.record('package:shop:b.example.com', { ...answer, group })
      await breakers.record('package:shop:c.example.com', { ...answer, group })
      // a was used least recently: forgotten, so it no longer refuses.
      expect(await breakers.admit('package:shop:a.example.com', 10_000)).toEqual({ allowed: true, probe: false })
    }))
  })

  describe(`the cache of ${name}`, () => {
    it('keeps a value for its time to live, and never without one', run(async ({ ports: { cache }, wait }) => {
      await cache.set('openapi', { paths: { '/a': 1 } }, TTL)
      expect(await cache.get('openapi')).toEqual({ paths: { '/a': 1 } })
      expect(await cache.get('missing')).toBeNull()
      await wait(TTL * 1.5)
      expect(await cache.get('openapi')).toBeNull()
      await expect(cache.set('forever', 1, 0)).rejects.toThrow('time to live')
      await cache.set('gone', 'x', 60_000)
      await cache.delete('gone')
      expect(await cache.get('gone')).toBeNull()
    }))

    it('gives a single-use value once', run(async ({ ports: { cache } }) => {
      await cache.set('ticket', { session: 's1', hash: 'h' }, 60_000)
      const taken = await Promise.all([cache.take('ticket'), cache.take('ticket')])
      expect(taken.filter(Boolean)).toEqual([{ session: 's1', hash: 'h' }])
      expect(await cache.get('ticket')).toBeNull()
    }))

    it('keeps at most a group\'s limit of values, dropping the oldest written', run(async ({ ports: { cache } }) => {
      const group = { name: 'package:shop', limit: 2 }
      await cache.set('package:shop:a', 1, 60_000, { group })
      await cache.set('package:shop:b', 2, 60_000, { group })
      // Written again: now the newest.
      await cache.set('package:shop:a', 3, 60_000, { group })
      await cache.set('package:shop:c', 4, 60_000, { group })
      await cache.set('other', 'kept', 60_000)
      expect(await cache.get('package:shop:b')).toBeNull()
      expect(await cache.get('package:shop:a')).toBe(3)
      expect(await cache.get('package:shop:c')).toBe(4)
      // A value deleted from its group gives its place back.
      await cache.delete('package:shop:a', { group: group.name })
      await cache.set('package:shop:d', 5, 60_000, { group })
      expect(await cache.get('package:shop:c')).toBe(4)
      expect(await cache.get('package:shop:d')).toBe(5)
      expect(await cache.get('other')).toBe('kept')
    }))
  })
}
