import { describe, expect, it } from 'vitest'
import type { Messages } from '../../../kernel/ports.ts'
import { announce, follow, SAFETY_REREAD_MS, type RereadCause } from '../../../kernel/coordination/follow.ts'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory.ts'

/*
 * Messages replacing polling (decision 0007 point 3; module platform design §4.7, §8), on the memory ports with a test
 * clock: a message makes a follower re-read at once, a lost one is caught by the 60-second safety re-read, and a
 * reconnect makes it re-read at once. `apps/api/src/redis/messages.test.ts` runs the containers' followers on a
 * real Redis and Postgres.
 */

/** Lets messages and re-reads settle. */
const settle = () => new Promise<void>(resolve => setImmediate(resolve))

/** "Postgres" and one container's copy of it in memory, kept by a follower. */
function setup() {
  const clock = manualClock()
  const ports = memoryCoordination(clock)
  const truth = { value: 1 }
  const container = { value: 1, causes: [] as RereadCause['by'][] }
  const follower = follow({
    messages: ports.messages,
    channels: ['packages', 'roles'],
    clock,
    reread: async (cause) => {
      container.causes.push(cause.by)
      container.value = truth.value
    }
  })
  return { clock, ports, truth, container, follower }
}

describe('a container following messages', () => {
  it('re-reads at once when another container announces a change', async () => {
    const { ports, truth, container, follower } = setup()
    await follower.ready
    container.causes.length = 0
    truth.value = 2
    announce({ messages: ports.messages }, 'packages', 'switched')
    await settle()
    expect(container.value).toBe(2)
    expect(container.causes).toEqual(['message'])
    await follower.stop()
  })

  it('re-reads once after subscribing, for what changed before it listened', async () => {
    const { truth, container, follower } = setup()
    truth.value = 5
    await follower.ready
    expect(container.value).toBe(5)
    expect(container.causes).toEqual(['subscribed'])
    await follower.stop()
  })

  it('ignores channels it does not follow', async () => {
    const { ports, truth, container, follower } = setup()
    await follower.ready
    container.causes.length = 0
    truth.value = 3
    announce({ messages: ports.messages }, 'site', 'changed')
    await settle()
    expect(container.value).toBe(1)
    expect(container.causes).toEqual([])
    await follower.stop()
  })

  it('catches a lost message with the safety re-read after 60 seconds', async () => {
    const { clock, truth, container, follower } = setup()
    await follower.ready
    // Changed in Postgres, but the message never came (Redis was down when it was sent).
    truth.value = 4
    await clock.advance(SAFETY_REREAD_MS - 1)
    expect(container.value).toBe(1)
    await clock.advance(1)
    expect(container.value).toBe(4)
    expect(container.causes.at(-1)).toBe('safety')
    // And again every 60 seconds.
    truth.value = 6
    await clock.advance(SAFETY_REREAD_MS)
    expect(container.value).toBe(6)
    await follower.stop()
  })

  it('re-reads at once after a reconnect, for the messages it may have missed', async () => {
    const { ports, truth, container, follower } = setup()
    await follower.ready
    container.causes.length = 0
    truth.value = 7
    ports.reconnect()
    await settle()
    await settle()
    expect(container.value).toBe(7)
    // Two channels, one connection: their onReconnect calls make one re-read, at most one more after it.
    expect(container.causes.filter(cause => cause === 'reconnect').length).toBeGreaterThanOrEqual(1)
    expect(container.causes.length).toBeLessThanOrEqual(2)
    await follower.stop()
  })

  it('never re-reads twice at once: what comes in meanwhile makes one more run', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    let active = 0
    let most = 0
    let runs = 0
    const gates: (() => void)[] = []
    const follower = follow({
      messages: ports.messages,
      channels: ['roles'],
      clock,
      reread: async () => {
        runs++
        most = Math.max(most, ++active)
        await new Promise<void>(resolve => gates.push(resolve))
        active--
      }
    })
    await settle()
    // The re-read after subscribing is running; three messages arrive meanwhile.
    for (let i = 0; i < 3; i++) await ports.messages.publish('roles', { kind: 'changed' })
    await settle()
    expect(runs).toBe(1)
    gates.shift()!()
    await settle()
    expect(runs).toBe(2)
    gates.shift()!()
    await follower.ready
    await settle()
    expect(runs).toBe(2)
    expect(most).toBe(1)
    await follower.stop()
  })

  it('keeps following after a re-read fails, and reports the failure', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    const errors: unknown[] = []
    let fail = true
    let reads = 0
    const follower = follow({
      messages: ports.messages,
      channels: ['site'],
      clock,
      onError: error => errors.push(error),
      reread: async () => {
        reads++
        if (fail) throw new Error('Postgres is away')
      }
    })
    await follower.ready
    expect(errors).toHaveLength(1)
    fail = false
    await ports.messages.publish('site', { kind: 'changed' })
    await settle()
    expect(reads).toBe(2)
    expect(errors).toHaveLength(1)
    await follower.stop()
  })

  it('tries a failed subscription again at the safety re-read', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    let refuse = true
    const flaky: Messages = {
      publish: (channel, message) => ports.messages.publish(channel, message),
      subscribe: async (channel, handler, onReconnect) => {
        if (refuse) throw new Error('Redis is away')
        return ports.messages.subscribe(channel, handler, onReconnect)
      }
    }
    const causes: string[] = []
    const follower = follow({ messages: flaky, channels: ['restart'], clock, onError: () => {}, reread: async cause => void causes.push(cause.by) })
    await follower.ready
    expect(causes).toEqual([])
    refuse = false
    await clock.advance(SAFETY_REREAD_MS)
    expect(causes).toEqual(['safety'])
    await ports.messages.publish('restart', { kind: 'requested' })
    await settle()
    expect(causes).toEqual(['safety', 'message'])
    await follower.stop()
  })

  it('stops: no more re-reads from messages or the clock', async () => {
    const { clock, ports, container, follower } = setup()
    await follower.ready
    await follower.stop()
    container.causes.length = 0
    await ports.messages.publish('packages', { kind: 'switched' })
    await clock.advance(SAFETY_REREAD_MS * 2)
    expect(container.causes).toEqual([])
  })
})

describe('announcing a change', () => {
  it('never fails or waits for the change that was made: Postgres holds it, the safety re-read follows', async () => {
    const failing: Messages = {
      publish: () => Promise.reject(new Error('Redis is away')),
      subscribe: () => Promise.reject(new Error('Redis is away'))
    }
    expect(() => announce({ messages: failing }, 'roles', 'changed')).not.toThrow()
    expect(() => announce({}, 'roles', 'changed')).not.toThrow()
    const broken = Object.defineProperty({}, 'messages', {
      get: () => {
        throw new Error('no Redis')
      }
    })
    expect(() => announce(broken, 'roles', 'changed')).not.toThrow()
    await settle()
  })
})
