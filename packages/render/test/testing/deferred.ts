import { expect, vi } from 'vitest'
import { deferredIslands } from '../../src/defer.ts'
import type { RenderResult } from '../../src/resolve.ts'
import { CONFORMANCE_ISLAND_SECRET, normalizeHtml, type DeferredFixture } from '../../src/conformance/index.ts'

/** The island route's environment in the deferred fixtures' tests: the suite's secret, a made-up API. */
export const DEFERRED_ENV = { SHADE_ISLAND_SECRET: CONFORMANCE_ISLAND_SECRET, SHADE_API_URL: 'https://admin.example' }

const ask = (token: string, headers: Record<string, string> = {}) => new Request(`https://site.example/shade-island?island=${encodeURIComponent(token)}`, { headers: { 'sec-fetch-site': 'same-origin', ...headers } })

/**
 * What a renderer's island route answers for a deferred fixture (`DEFERRED_FIXTURES`): for each of the fixture's
 * visitors (the account API's session faked for them), each placeholder's answer, in page order, as `answers` holds them.
 * Each answer is checked to be HTML that is never cached; a payload with one character changed is checked to be refused.
 */
export async function deferredAnswers(fixture: DeferredFixture, result: Pick<RenderResult, 'nodes'>, route: (request: Request) => Promise<Response>): Promise<DeferredFixture['answers']> {
  const tokens = deferredIslands(result.nodes)
  const out: DeferredFixture['answers'] = []
  try {
    for (const { visitor } of fixture.answers) {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(visitor ? { account: { id: 'u1', ...visitor } } : null)))
      const html: string[] = []
      for (const token of tokens) {
        const response = await route(ask(token, visitor ? { cookie: 'shade_account.session_token=s' } : {}))
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
        expect(response.headers.get('cache-control')).toBe('private, no-store')
        html.push(normalizeHtml(await response.text()))
      }
      out.push({ visitor, html })
    }
    const token = tokens[0]!
    const at = Math.floor(token.length / 2)
    const tampered = token.slice(0, at) + (token[at] === 'A' ? 'B' : 'A') + token.slice(at + 1)
    const refused = await route(ask(tampered))
    expect(refused.status).toBe(400)
    expect(await refused.text()).toBe('')
  } finally {
    vi.unstubAllGlobals()
  }
  return out
}
