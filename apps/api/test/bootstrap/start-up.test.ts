import { describe, expect, it } from 'vitest'
import { startUp } from '../../src/bootstrap/start-up.ts'

/*
 * The order server.ts starts in (review: the API app as host): start-up, the role's background work, then following
 * restart requests. A restart asked for while the container starts is for it; a stop while the background work is
 * still starting waits for it to have started, then stops it.
 */

/** A promise and the function that settles it. */
function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => void (resolve = done))
  return { promise, resolve }
}

const settle = () => new Promise<void>(done => setImmediate(done))

function setup() {
  const order: string[] = []
  const started = deferred()
  const roleWork = deferred<() => Promise<void>>()
  let stopping = false
  let now = 1_000
  let followedSince: Date | undefined
  const startup = startUp({
    start: async () => {
      order.push('start')
      // Reading the packages, migrations and the rest take time.
      now += 5_000
      await started.promise
    },
    startRoleWork: () => {
      order.push('role work starting')
      return roleWork.promise
    },
    started: () => void order.push('started'),
    followRestarts: async (since) => {
      followedSince = since
      order.push('following restarts')
    },
    stopping: () => stopping,
    now: () => new Date(now)
  })
  return {
    startup,
    order,
    started,
    roleWork,
    stop: () => void (stopping = true),
    get followedSince() {
      return followedSince
    }
  }
}

describe('startUp', () => {
  it('follows restart requests made since before start-up read the packages', async () => {
    const run = setup()
    run.started.resolve()
    run.roleWork.resolve(async () => {})
    await run.startup.done
    expect(run.order).toEqual(['start', 'role work starting', 'started', 'following restarts'])
    // Taken before start-up began, not after it ended: a request made meanwhile restarts this container too.
    expect(run.followedSince?.getTime()).toBe(1_000)
  })

  it('stops background work that was still starting when the stop came, once it has started', async () => {
    const run = setup()
    run.started.resolve()
    await settle()
    expect(run.order).toEqual(['start', 'role work starting'])
    // SIGTERM while the worker is still starting its queues and processes.
    run.stop()
    let stopped = false
    const stopping = run.startup.stopRoleWork()
    await settle()
    expect(stopped).toBe(false)
    run.roleWork.resolve(async () => void (stopped = true))
    await stopping
    expect(stopped).toBe(true)
    await run.startup.done
    // Nothing more starts once the stop came.
    expect(run.order).toEqual(['start', 'role work starting'])
  })

  it('starts no background work when the stop came during start-up', async () => {
    const run = setup()
    run.stop()
    await run.startup.stopRoleWork()
    run.started.resolve()
    await run.startup.done
    expect(run.order).toEqual(['start'])
  })

  it('treats a failure during a stop as the stop, and any other as start-up failing', async () => {
    const failing = (stopping: boolean) => startUp({
      start: async () => {
        throw new Error('the pool was closed')
      },
      startRoleWork: async () => async () => {},
      started: () => {},
      followRestarts: async () => {},
      stopping: () => stopping
    })
    await expect(failing(true).done).resolves.toBeUndefined()
    await expect(failing(false).done).rejects.toThrow('the pool was closed')
  })
})
