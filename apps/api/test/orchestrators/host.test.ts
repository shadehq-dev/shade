import { describe, expect, it } from 'vitest'
import { createHostAdapter } from '../../src/orchestrators/host.ts'

/*
 * The adapter `host` (decision 0002 point 14; programs host plan steps H5 and H6): shade-programs' API with its token, its
 * refusals kept, and a host that cannot be reached, refuses the token or is not shade-programs told apart.
 */

const TOKEN = 't'.repeat(40)
const PROGRAM_TOKEN = `shd_${'s'.repeat(40)}`
const sample = { at: '2026-11-04T10:00:00.000Z', cpuPercent: 1.5, memoryBytes: 1024, memoryLimitBytes: 4096, pids: 3, netRxBytes: 10, netTxBytes: 20, blockReadBytes: 0, blockWriteBytes: 0 }

/** A stand-in for shade-programs: records each request and answers `answer`. */
function fakeHost(answer: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const asked: { url: URL, init: RequestInit, body: unknown }[] = []
  const fetchImpl = (async (input: string, init: RequestInit) => {
    const url = new URL(input)
    asked.push({ url, init, body: init.body ? JSON.parse(init.body as string) : undefined })
    return answer(url, init)
  }) as unknown as typeof fetch
  return { host: createHostAdapter({ url: 'http://shade-programs:8090/', token: TOKEN, fetchImpl }), asked }
}

const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const program = { name: 'model', status: 'running', desired: 'running', isolation: 'container', restarts: 0 }

describe('the host adapter (decision 0002 point 14)', () => {
  it('speaks shade-programs\' API with the token on every request', async () => {
    const { host, asked } = fakeHost((url) => {
      if (url.pathname === '/v1/programs') return json(asked.at(-1)!.init.method === 'POST' ? 201 : 200, asked.at(-1)!.init.method === 'POST' ? { program } : { programs: [program] })
      if (url.pathname.endsWith('/call')) return json(200, { status: 201, headers: { 'content-type': 'text/plain' }, body: Buffer.from('made').toString('base64') })
      if (url.pathname.includes('/personal-data/')) return json(200, url.pathname.endsWith('/find') ? { records: [{ quote: 1 }] } : { deleted: 1 })
      if (url.pathname === '/v1/programs/model' && asked.at(-1)!.init.method === 'DELETE') return new Response(null, { status: 204 })
      if (url.pathname.endsWith('/logs')) return json(200, { lines: ['2026-11-04T10:00:00.000Z host started'] })
      if (url.pathname.endsWith('/metrics')) return json(200, { samples: [sample] })
      return json(200, { program })
    })
    expect(await host.list()).toEqual([program])
    expect(await host.register({ name: 'model' }, true)).toEqual(program)
    expect(await host.start('model', PROGRAM_TOKEN)).toEqual(program)
    expect(await host.stop('model')).toEqual(program)
    await host.remove('model')
    const answer = await host.call('model', { method: 'POST', path: '/items', headers: { 'content-type': 'text/plain' }, body: new TextEncoder().encode('hi'), timeoutMs: 5000 })
    expect(answer).toEqual({ status: 201, headers: { 'content-type': 'text/plain' }, body: new TextEncoder().encode('made') })
    expect(await host.personalData('model', 'find', { email: 'ann@example.org' })).toEqual({ records: [{ quote: 1 }] })
    expect(await host.personalData('model', 'erase', { accountIds: ['u1'] })).toEqual({ deleted: 1 })
    expect(await host.logs('model', 50)).toEqual(['2026-11-04T10:00:00.000Z host started'])
    expect(await host.metrics('model', '2026-11-04T09:00:00.000Z')).toEqual([sample])
    expect(await host.metrics('model')).toEqual([sample])

    expect(asked.map(({ url, init }) => `${init.method} ${url.pathname}`)).toEqual([
      'GET /v1/programs', 'POST /v1/programs', 'POST /v1/programs/model/start', 'POST /v1/programs/model/stop', 'DELETE /v1/programs/model',
      'POST /v1/programs/model/call', 'POST /v1/programs/model/personal-data/find', 'POST /v1/programs/model/personal-data/erase',
      'GET /v1/programs/model/logs', 'GET /v1/programs/model/metrics', 'GET /v1/programs/model/metrics'
    ])
    // The program's token goes in the start's body, never in the address.
    expect(asked[2]!.body).toEqual({ token: PROGRAM_TOKEN })
    expect(asked.some(({ url }) => url.href.includes(PROGRAM_TOKEN))).toBe(false)
    expect(asked[8]!.url.searchParams.get('lines')).toBe('50')
    expect(asked[9]!.url.searchParams.get('since')).toBe('2026-11-04T09:00:00.000Z')
    expect(asked[10]!.url.search).toBe('')
    for (const { init } of asked) expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`)
    expect(asked[1]!.body).toEqual({ declaration: { name: 'model' }, trusted: true })
    expect(asked[5]!.body).toEqual({ method: 'POST', path: '/items', headers: { 'content-type': 'text/plain' }, body: Buffer.from('hi').toString('base64'), timeoutMs: 5000 })
  })

  it('keeps the host\'s refusals, and tells a host that cannot be reached apart', async () => {
    const refusing = fakeHost(() => json(409, { error: { code: 'CONFLICT', message: 'model is already running' } }))
    await expect(refusing.host.start('model', PROGRAM_TOKEN)).rejects.toMatchObject({ name: 'ProgramHostError', code: 'CONFLICT', message: 'model is already running' })
    const timeout = fakeHost(() => json(504, { error: { code: 'TIMEOUT', message: 'model did not answer within 100 ms' } }))
    await expect(timeout.host.call('model', { method: 'GET', path: '/' })).rejects.toMatchObject({ code: 'TIMEOUT' })

    const wrongToken = fakeHost(() => json(401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }))
    await expect(wrongToken.host.list()).rejects.toMatchObject({ code: 'UNREACHABLE', message: 'it refused SHADE_PROGRAMS_TOKEN' })
    const down = fakeHost(() => Promise.reject(new TypeError('fetch failed')))
    await expect(down.host.list()).rejects.toMatchObject({ code: 'UNREACHABLE', message: 'shade-programs:8090 did not answer' })
    const notHost = fakeHost(() => new Response('<html>', { status: 200 }))
    await expect(notHost.host.list()).rejects.toMatchObject({ code: 'UNREACHABLE', message: expect.stringContaining('without JSON') })
    const odd = fakeHost(() => json(500, { error: { code: 'INTERNAL', message: 'boom' } }))
    await expect(odd.host.list()).rejects.toMatchObject({ code: 'UNREACHABLE', message: 'boom' })
  })

  it('stops reading an answer past 8 MB, chunked or without a length, as a client program may send one', async () => {
    const megabytes = new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024).fill(32))
      }
    })
    const endless = fakeHost(() => new Response(megabytes, { headers: { 'content-type': 'application/json' } }))
    await expect(endless.host.list()).rejects.toMatchObject({ code: 'UNREACHABLE', message: expect.stringContaining('too large') })
  }, 10_000)
})
