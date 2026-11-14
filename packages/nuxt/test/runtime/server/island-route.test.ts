import { afterEach, describe, expect, it, vi } from 'vitest'
import { deferServerIslands } from '../../../src/index.ts'
import { resolvePage, type RenderResult } from '@shadestack/render'
import { DEFERRED_FIXTURES } from '@shadestack/render/conformance'
import { DEFERRED_ENV, deferredAnswers } from '../../../../render/test/testing/deferred.ts'

// Nitro's own handlers, as the route imports them: an event here is just the request.
vi.mock('h3', () => ({
  defineEventHandler: (handler: unknown) => handler,
  toWebRequest: (event: { request: Request }) => event.request
}))

type Handler = (event: { request: Request }) => Promise<Response>
const { default: handler } = await import('../../../src/runtime/server/island-route.ts') as unknown as { default: Handler }
const route = (request: Request) => handler({ request })

describe('the module\'s island route (decision 0017)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('answers each deferred island for the visitor asking: the cookie and the fetch metadata reach the route, the environment is read when asked', async () => {
    // The route was built before the environment was set: it reads it on each request.
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fixture = DEFERRED_FIXTURES[0]!
    const unsealed = JSON.parse(JSON.stringify(await deferServerIslands(resolvePage(fixture.input), DEFERRED_ENV))) as RenderResult
    const asked = new Request('https://site.example/shade-island?island=x', { headers: { 'sec-fetch-site': 'same-origin' } })
    expect((await route(asked)).status).toBe(500)
    expect(log).toHaveBeenCalled()

    for (const [name, value] of Object.entries(DEFERRED_ENV)) vi.stubEnv(name, value)
    expect(await deferredAnswers(fixture, unsealed, route)).toEqual(fixture.answers)
  })

  it('refuses another site, and anything but GET', async () => {
    for (const [name, value] of Object.entries(DEFERRED_ENV)) vi.stubEnv(name, value)
    const crossSite = await route(new Request('https://site.example/shade-island?island=x', { headers: { 'sec-fetch-site': 'cross-site' } }))
    expect(crossSite.status).toBe(403)
    expect(await crossSite.text()).toBe('')
    const post = await route(new Request('https://site.example/shade-island?island=x', { method: 'POST' }))
    expect(post.status).toBe(405)
    expect(post.headers.get('cache-control')).toBe('private, no-store')
    expect((await route(new Request('https://site.example/shade-island'))).status).toBe(400)
  })
})
