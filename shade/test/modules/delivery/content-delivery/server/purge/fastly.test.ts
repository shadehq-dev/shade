import { beforeEach, describe, expect, it } from 'vitest'
import { FASTLY_KEYS_PER_CALL, FASTLY_MAX_URL_CALLS, fastly } from '../../../../../../modules/delivery/content-delivery/server/purge/fastly.ts'
import type { PurgeRequest } from '../../../../../../modules/delivery/content-delivery/server/purge/index.ts'
import { useBreakers } from '../../../../../../kernel/breaker.ts'
import type { OutboundRequest, OutboundSeams } from '../../../../../../kernel/outbound.ts'

/*
 * The Fastly driver against Fastly's documented purge API (decision 0016 point 11.5), on a fake Fastly at the network's
 * seam: https://www.fastly.com/documentation/reference/api/purging/ (the endpoints, `Fastly-Key`, at most 256 keys a
 * batch), https://github.com/fastly/fastly-js/blob/main/docs/PurgeApi.md (a URL without its scheme) and
 * https://www.fastly.com/documentation/reference/api/ (429 over a limit; 401 for a token that no longer works).
 */

const SERVICE = 'SU1Z0isxPaozGVKXdv0eY'
const TOKEN = 'fastly-token-purge-select-and-all-0123'

interface Call { method: string, url: string, headers: Record<string, string>, body: string | null }
const calls: Call[] = []
let answers: { status: number, body?: unknown }[] = []

const seams: OutboundSeams = {
  resolve: async () => ['151.101.1.57'],
  send: async (url: URL, request: OutboundRequest) => {
    calls.push({ method: request.method, url: url.toString(), headers: Object.fromEntries(request.headers.entries()), body: request.body ? new TextDecoder().decode(request.body) : null })
    const answer = answers.shift() ?? { status: 200, body: { status: 'ok', id: '108-1391560174-974124' } }
    return new Response(answer.body === undefined ? '' : JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
  }
}

const purge = (request: Partial<PurgeRequest>) => fastly.purge({ cdnId: SERVICE, url: null, token: TOKEN }, { hosts: [], tags: [], urls: [], ...request }, seams)

describe('the Fastly purge driver (decision 0016 point 11.5)', () => {
  beforeEach(() => {
    useBreakers(null)
    calls.length = 0
    answers = []
  })

  it('purges everything on the service with purge_all, a hard purge with the Fastly-Key header and no body', async () => {
    expect(await purge({ hosts: ['www.example.org'], tags: ['shade-routes'], urls: ['https://www.example.org/a'] })).toEqual({ ok: true, status: 200 })
    // purge_all clears the tags and URLs too, so it goes alone.
    expect(calls).toEqual([{ method: 'POST', url: `https://api.fastly.com/service/${SERVICE}/purge_all`, headers: expect.objectContaining({ 'fastly-key': TOKEN }), body: null }])
    // A hard purge: never Fastly-Soft-Purge, whose stale copies erasure doesn't allow; never a bearer token.
    expect(calls[0]!.headers).not.toHaveProperty('fastly-soft-purge')
    expect(calls[0]!.headers).not.toHaveProperty('authorization')
  })

  it('purges surrogate keys in a JSON body, at most 256 a call', async () => {
    const tags = Array.from({ length: FASTLY_KEYS_PER_CALL + 4 }, (_, index) => `tag-${index}`)
    answers = [{ status: 200, body: { 'tag-0': '108-1391560174-974124' } }, { status: 200, body: {} }]
    expect(await purge({ tags })).toEqual({ ok: true, status: 200 })
    expect(calls.map(call => [call.method, call.url, call.headers['content-type'], call.headers['fastly-key']])).toEqual(Array(2).fill(['POST', `https://api.fastly.com/service/${SERVICE}/purge`, 'application/json', TOKEN]))
    expect(calls.map(call => (JSON.parse(call.body!) as { surrogate_keys: string[] }).surrogate_keys)).toEqual([tags.slice(0, 256), tags.slice(256)])
  })

  it('purges each URL by its host and path without the scheme, one a call; past the limit, the service whole', async () => {
    expect(await purge({ tags: ['shade-purge-test'], urls: ['https://media.example.org/media/2026/11/a.jpg', 'https://media.example.org/media/b%20c.webp?w=320'] })).toEqual({ ok: true, status: 200 })
    expect(calls.map(call => [call.method, call.url, call.body])).toEqual([
      ['POST', `https://api.fastly.com/service/${SERVICE}/purge`, JSON.stringify({ surrogate_keys: ['shade-purge-test'] })],
      ['POST', 'https://api.fastly.com/purge/media.example.org/media/2026/11/a.jpg', null],
      ['POST', 'https://api.fastly.com/purge/media.example.org/media/b%20c.webp?w=320', null]
    ])
    expect(calls.every(call => call.headers['fastly-key'] === TOKEN)).toBe(true)

    calls.length = 0
    const urls = Array.from({ length: FASTLY_MAX_URL_CALLS + 1 }, (_, index) => `https://media.example.org/media/${index}.jpg`)
    expect(await purge({ urls })).toEqual({ ok: true, status: 200 })
    expect(calls.map(call => call.url)).toEqual([`https://api.fastly.com/service/${SERVICE}/purge_all`])
  })

  it('answers a refused token, a rate limit, an unknown service and an outage in SHADE’s words, and stops at the first failure', async () => {
    answers = [{ status: 401, body: { msg: 'Provided credentials are missing or invalid' } }]
    expect(await purge({ tags: ['a'], urls: ['https://www.example.org/a'] })).toEqual({ ok: false, error: 'token', status: 401 })
    expect(calls).toHaveLength(1)
    answers = [{ status: 403 }]
    expect(await purge({ hosts: ['www.example.org'] })).toMatchObject({ ok: false, error: 'token', status: 403 })
    answers = [{ status: 429, body: { msg: 'Rate limit exceeded' } }]
    expect(await purge({ tags: ['a'] })).toMatchObject({ ok: false, error: 'limited', status: 429 })
    answers = [{ status: 404, body: { msg: 'Record not found' } }]
    expect(await purge({ tags: ['a'] })).toMatchObject({ ok: false, error: 'rejected', status: 404 })
    answers = [{ status: 503 }]
    expect(await purge({ tags: ['a'] })).toMatchObject({ ok: false, error: 'answered', status: 503 })
    answers = [{ status: 302 }]
    expect(await purge({ tags: ['a'] })).toMatchObject({ ok: false, error: 'redirect', status: 302 })
  })

  it('refuses a target without a service id without calling out', async () => {
    expect(await fastly.purge({ cdnId: null, url: null, token: TOKEN }, { hosts: ['www.example.org'], tags: [], urls: [] }, seams)).toEqual({ ok: false, error: 'rejected', status: null })
    expect(calls).toEqual([])
  })
})
