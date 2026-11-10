import { manualClock, memoryCoordination, SAFETY_REREAD_MS } from '@shadestack/core/services'
import { describe, expect, it } from 'vitest'
import { followRestartRequests } from '../../src/bootstrap/restart.ts'

/*
 * Restart requests (decision 0007) through the `restart` message instead of a check every 5 seconds (decision 0003
 * point 3; plugin platform design §4.7): the row stays the request, a message makes each container check it at once,
 * a lost one is caught by the 60-second check, and Redis coming back makes it check at once. On a real Redis and
 * Postgres: `apps/api/src/redis/messages.test.ts`.
 */

const settle = () => new Promise<void>(resolve => setImmediate(resolve))

function setup() {
  const clock = manualClock()
  const ports = memoryCoordination(clock)
  const startedAt = new Date(clock.now())
  /** The latest request's time, as `latestRestartRequest` reads it from Postgres. */
  let latest: Date | null = new Date(clock.now() - 60_000)
  let checks = 0
  let restarts = 0
  const follower = followRestartRequests({
    messages: ports.messages,
    clock,
    startedAt,
    latest: async () => {
      checks++
      return latest
    },
    onRequest: () => void restarts++
  })
  return {
    clock,
    ports,
    follower,
    request: () => void (latest = new Date(clock.now() + 1)),
    get checks() {
      return checks
    },
    get restarts() {
      return restarts
    }
  }
}

describe('following restart requests', () => {
  it('restarts at once when a request is announced, and ignores one made before this process started', async () => {
    const run = setup()
    await run.follower.ready
    expect(run.restarts).toBe(0)
    run.request()
    await run.ports.messages.publish('restart', { kind: 'requested' })
    await settle()
    expect(run.restarts).toBe(1)
    // Once: a second message changes nothing.
    await run.ports.messages.publish('restart', { kind: 'requested' })
    await settle()
    expect(run.restarts).toBe(1)
    await run.follower.stop()
  })

  it('changes nothing for a forged message: the row is the request', async () => {
    const run = setup()
    await run.follower.ready
    const before = run.checks
    await run.ports.messages.publish('restart', { kind: 'requested' })
    await settle()
    expect(run.checks).toBe(before + 1)
    expect(run.restarts).toBe(0)
    await run.follower.stop()
  })

  it('catches a request whose message was lost within 60 seconds', async () => {
    const run = setup()
    await run.follower.ready
    run.request()
    await run.clock.advance(SAFETY_REREAD_MS - 1)
    expect(run.restarts).toBe(0)
    await run.clock.advance(1)
    expect(run.restarts).toBe(1)
    await run.follower.stop()
  })

  it('checks at once when Redis comes back', async () => {
    const run = setup()
    await run.follower.ready
    run.request()
    run.ports.reconnect()
    await settle()
    await settle()
    expect(run.restarts).toBe(1)
    await run.follower.stop()
  })
})
