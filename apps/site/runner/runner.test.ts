import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { astroCli, createBuildQueue, healthOf, reportBuild, serverOf, tokenMatches } from './runner.mjs'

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

  it('answers /health with 503 after a failed build, so the container shows unhealthy', () => {
    expect(healthOf({ builds: 0, lastError: null }, true).status).toBe(200)
    expect(healthOf({ builds: 3, lastError: null }, false)).toMatchObject({ status: 200, body: { ok: true } })
    expect(healthOf({ builds: 3, lastError: 'astro build exited with 1' }, false)).toMatchObject({ status: 503, body: { ok: false } })
  })

  it('reports each build to the CMS with the read token, and never throws', async () => {
    const calls: { url: string, init: RequestInit }[] = []
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response('{}', { status: 200 })
    }) as unknown as typeof globalThis.fetch
    expect(await reportBuild({ apiUrl: 'https://cms.example.org/', token: 'shd_x', fetch }, { ok: false, error: 'boom', startedAt: '2026-10-11T10:00:00.000Z' })).toBe(true)
    expect(calls[0]!.url).toBe('https://cms.example.org/api/v1/content/deploys/report')
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer shd_x')
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ ok: false, error: 'boom', startedAt: '2026-10-11T10:00:00.000Z' })
    // Without an API address or token there is nothing to report; a CMS that is down is not an error.
    expect(await reportBuild({ token: 'shd_x', fetch }, { ok: true, startedAt: '2026-10-11T10:00:00.000Z' })).toBe(false)
    const down = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof globalThis.fetch
    expect(await reportBuild({ apiUrl: 'https://cms.example.org', token: 'shd_x', fetch: down }, { ok: true, startedAt: '2026-10-11T10:00:00.000Z' })).toBe(false)
  })

  it('finds the server of the previous build after a restart, so it starts without waiting for a new one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'runner-'))
    try {
      expect(serverOf(join(dir, 'current'))).toBeNull()
      await mkdir(join(dir, 'current', 'server'), { recursive: true })
      await writeFile(join(dir, 'current', 'server', 'entry.mjs'), '')
      expect(serverOf(join(dir, 'current'))).toBe(join(dir, 'current', 'server', 'entry.mjs'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
