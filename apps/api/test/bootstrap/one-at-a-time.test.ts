import { describe, expect, it } from 'vitest'
import { oneAtATime } from '../../src/bootstrap/one-at-a-time.ts'

/** A promise and the functions that settle it. */
function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

describe('oneAtATime (the untrusted plugins\' reloads, decision 0011)', () => {
  it('starts a call only after the one before it settled, in the order of the calls', async () => {
    const log: string[] = []
    const gates = { first: deferred(), second: deferred() }
    const run = oneAtATime(async (name: 'first' | 'second') => {
      log.push(`start ${name}`)
      await gates[name].promise
      log.push(`end ${name}`)
      return name
    })
    const first = run('first')
    const second = run('second')
    // The second is let through first: it still waits for the first.
    gates.second.resolve()
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(log).toEqual(['start first'])
    gates.first.resolve()
    expect(await Promise.all([first, second])).toEqual(['first', 'second'])
    expect(log).toEqual(['start first', 'end first', 'start second', 'end second'])
  })

  it('runs the next call after one that failed, and gives each caller its own outcome', async () => {
    const run = oneAtATime(async (fail: boolean) => {
      if (fail) throw new Error('failed')
      return 'ok'
    })
    const failed = run(true)
    const next = run(false)
    await expect(failed).rejects.toThrow('failed')
    expect(await next).toBe('ok')
  })
})
