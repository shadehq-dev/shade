import { beforeEach, describe, expect, it } from 'vitest'
import type { PurgeRequest } from '../../../../../../modules/delivery/content-delivery/server/purge/index.ts'
import { netlify } from '../../../../../../modules/delivery/content-delivery/server/purge/netlify.ts'
import { useBreakers } from '../../../../../../kernel/breaker.ts'
import type { OutboundRequest, OutboundSeams } from '../../../../../../kernel/outbound.ts'

/*
 * The Netlify driver against Netlify's documented purge API (decision 0016 point 11.5), on a fake Netlify at the
 * network's seam: https://docs.netlify.com/platform/caching/ (POST /api/v1/purge with `site_id` and `cache_tags`; the
 * whole site without them; 429 past twice every 5 seconds), https://open-api.netlify.com/ (`purgeCache`: 202, 404 for
 * an unknown site) and https://docs.netlify.com/api/get-started/ (`Authorization: Bearer` with a personal access
 * token).
 */

const SITE = '3970e0fe-8564-4903-9a55-c5f8de49fb8b'
const TOKEN = 'nfp_personal-access-token-0123456789'

interface Call { method: string, url: string, headers: Record<string, string>, body: unknown }
const calls: Call[] = []
let answers: { status: number, body?: unknown }[] = []

const seams: OutboundSeams = {
  resolve: async () => ['75.2.60.5'],
  send: async (url: URL, request: OutboundRequest) => {
    calls.push({ method: request.method, url: url.toString(), headers: Object.fromEntries(request.headers.entries()), body: request.body ? JSON.parse(new TextDecoder().decode(request.body)) : null })
    const answer = answers.shift() ?? { status: 202 }
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status })
  }
}

const purge = (request: Partial<PurgeRequest>) => netlify.purge({ cdnId: SITE, url: null, token: TOKEN }, { hosts: [], tags: [], urls: [], ...request }, seams)

describe('the Netlify purge driver (decision 0016 point 11.5)', () => {
  beforeEach(() => {
    useBreakers(null)
    calls.length = 0
    answers = []
  })

  it('purges the whole site with site_id alone, on Netlify’s fixed host with a bearer token; 202 is done', async () => {
    expect(await purge({ hosts: ['www.example.org'], tags: ['shade-routes'] })).toEqual({ ok: true, status: 202 })
    // The whole site clears the tags too, so it goes alone.
    expect(calls).toEqual([{ method: 'POST', url: 'https://api.netlify.com/api/v1/purge', headers: expect.objectContaining({ 'authorization': `Bearer ${TOKEN}`, 'content-type': 'application/json' }), body: { site_id: SITE } }])
  })

  it('purges cache tags with cache_tags', async () => {
    expect(await purge({ tags: ['shade-routes', 'shade-purge-test'] })).toEqual({ ok: true, status: 202 })
    expect(calls.map(call => call.body)).toEqual([{ site_id: SITE, cache_tags: ['shade-routes', 'shade-purge-test'] }])
  })

  it('purges the whole site for a deleted file’s URL, which Netlify can’t purge alone (erasure)', async () => {
    expect(await purge({ urls: ['https://media.example.org/media/2026/11/a.jpg'] })).toEqual({ ok: true, status: 202 })
    expect(calls.map(call => call.body)).toEqual([{ site_id: SITE }])
  })

  it('sends nothing when nothing is to be purged: an empty cache_tags would purge nothing anyway', async () => {
    expect(await purge({})).toEqual({ ok: true, status: null })
    expect(calls).toEqual([])
  })

  it('answers a refused token, an unknown site, its rate limit and an outage in SHADE’s words', async () => {
    answers = [{ status: 401, body: { code: 401, message: 'Access Denied' } }]
    expect(await purge({ tags: ['a'] })).toEqual({ ok: false, error: 'token', status: 401 })
    answers = [{ status: 404, body: { code: 404, message: 'Not Found' } }]
    expect(await purge({ tags: ['a'] })).toMatchObject({ ok: false, error: 'rejected', status: 404 })
    answers = [{ status: 429 }]
    expect(await purge({ hosts: ['www.example.org'] })).toMatchObject({ ok: false, error: 'limited', status: 429 })
    answers = [{ status: 500 }]
    expect(await purge({ tags: ['a'] })).toMatchObject({ ok: false, error: 'answered', status: 500 })
  })

  it('refuses a target without a site id without calling out', async () => {
    expect(await netlify.purge({ cdnId: null, url: null, token: TOKEN }, { hosts: ['www.example.org'], tags: [], urls: [] }, seams)).toEqual({ ok: false, error: 'rejected', status: null })
    expect(calls).toEqual([])
  })
})
