import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { astroCli, createBuildQueue, tokenMatches } from './runner.mjs'

describe('the site runner', () => {
  it('builds one at a time, and once more for any number of requests during a build', async () => {
    let builds = 0
    let release: () => void = () => {}
    const queue = createBuildQueue({
      build: () => {
        builds++
        return new Promise<void>((resolve) => {
          release = resolve
        })
      }
    })
    const first = queue.request()
    expect(queue.busy).toBe(true)
    // Three publishes while the first build runs: one more build, not three.
    void queue.request()
    void queue.request()
    const last = queue.request()
    release()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(builds).toBe(2)
    release()
    await Promise.all([first, last])
    expect(builds).toBe(2)
    expect(queue.busy).toBe(false)
    expect(queue.state.builds).toBe(2)
  })

  it('records a failed build and carries on with the next', async () => {
    let fail = true
    const errors: unknown[] = []
    const queue = createBuildQueue({ build: async () => {
      if (fail) throw new Error('The CMS did not answer')
    }, onError: error => void errors.push(error) })
    await queue.request()
    expect(queue.state).toMatchObject({ builds: 0, failures: 1, lastError: 'The CMS did not answer' })
    fail = false
    await queue.request()
    expect(queue.state).toMatchObject({ builds: 1, failures: 1, lastError: null })
    expect(errors).toHaveLength(1)
  })

  it('only takes the rebuild token it was given', () => {
    expect(tokenMatches('secret-token', 'secret-token')).toBe(true)
    expect(tokenMatches('secret-tokeN', 'secret-token')).toBe(false)
    expect(tokenMatches('short', 'secret-token')).toBe(false)
    expect(tokenMatches(undefined, 'secret-token')).toBe(false)
    expect(tokenMatches('anything', '')).toBe(false)
  })

  it('finds the Astro CLI of the site', () => {
    const site = fileURLToPath(new URL('..', import.meta.url))
    expect(astroCli(site)).toBe(join(site, 'node_modules', 'astro', 'bin', 'astro.mjs'))
  })
})
