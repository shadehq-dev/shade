import { afterEach, describe, expect, it, vi } from 'vitest'
import { deferredIslands, resolvePage } from '@shadestack/render'
import { DEFERRED_FIXTURES } from '@shadestack/render/conformance'
import { DEFERRED_ENV, deferredAnswers } from '../../render/test/testing/deferred.ts'
import { answerServerIsland, deferServerIslands, islandSecret, serverIslandRoute } from '../src/islands.ts'

const fixture = DEFERRED_FIXTURES[0]!
const sealed = () => deferServerIslands(resolvePage(fixture.input), DEFERRED_ENV)
const options = { secret: DEFERRED_ENV.SHADE_ISLAND_SECRET, accountApi: { SHADE_API_URL: DEFERRED_ENV.SHADE_API_URL } }

describe('the island route (decision 0017)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('answers each placeholder for a signed-in visitor and for nobody, and refuses a changed payload: the conformance suite', async () => {
    expect(await deferredAnswers(fixture, await sealed(), serverIslandRoute(DEFERRED_ENV))).toEqual(fixture.answers)
  })

  it('asks the account API for the session with the visitor\'s cookie, projected to the fields the island reads', async () => {
    const [token] = deferredIslands((await sealed()).nodes)
    const fetcher = vi.fn(async () => Response.json({ account: { id: 'u1', name: 'Sam', email: 'sam@example.com' } }))
    const request = new Request(`https://site.example/shade-island?island=${token}`, { headers: { cookie: 'shade_account.session_token=s; other=1' } })
    const response = await answerServerIsland(request, { ...options, accountApi: { SHADE_API_URL: 'https://api.example', SHADE_ACCOUNT_URL: 'https://accounts.example' }, fetcher: fetcher as unknown as typeof fetch })
    expect(await response.text()).toBe('<p>Welcome back, Sam</p>')
    expect(fetcher).toHaveBeenCalledWith('https://accounts.example/api/v1/account/session', { headers: { cookie: 'shade_account.session_token=s' }, signal: expect.any(AbortSignal) })
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('denies by default: GET only, never for another site, no payload or a long one refused, all with an empty body', async () => {
    const [token] = deferredIslands((await sealed()).nodes)
    const url = `https://site.example/shade-island?island=${token}`
    const cases: [Request, number][] = [
      [new Request(url, { method: 'POST' }), 405],
      [new Request(url, { headers: { 'sec-fetch-site': 'cross-site' } }), 403],
      [new Request(url, { headers: { 'sec-fetch-site': 'same-site' } }), 403],
      [new Request('https://site.example/shade-island'), 400],
      [new Request(`https://site.example/shade-island?island=${'A'.repeat(8_001)}`), 400],
      [new Request('https://site.example/shade-island?island=made-up'), 400]
    ]
    for (const [request, status] of cases) {
      const response = await answerServerIsland(request, options)
      expect(response.status, `${request.method} ${request.headers.get('sec-fetch-site')}`).toBe(status)
      expect(await response.text()).toBe('')
      expect(response.headers.get('cache-control')).toBe('private, no-store')
    }
    expect((await answerServerIsland(new Request(url, { method: 'POST' }), options)).headers.get('allow')).toBe('GET')
  })

  it('answers the site\'s own origin at another address of the same site with CORS and credentials, and no other (plan FK1)', async () => {
    const [token] = deferredIslands((await sealed()).nodes)
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ account: { id: 'u1', name: 'Sam', email: 'sam@example.com' } })))
    const ask = (site: string, origin: string) => new Request(`https://islands.api.example.com/shade-island?island=${token}`, { headers: { 'sec-fetch-site': site, origin, 'cookie': 'shade_account.session_token=s' } })
    const route = serverIslandRoute(DEFERRED_ENV, { siteOrigin: 'https://www.example.com' })
    const answered = await route(ask('same-site', 'https://www.example.com'))
    expect(answered.status).toBe(200)
    expect(await answered.text()).toBe('<p>Welcome back, Sam</p>')
    expect([answered.headers.get('access-control-allow-origin'), answered.headers.get('access-control-allow-credentials'), answered.headers.get('vary'), answered.headers.get('cache-control')])
      .toEqual(['https://www.example.com', 'true', 'origin', 'private, no-store'])
    for (const [site, origin] of [['same-site', 'https://shop.example.com'], ['cross-site', 'https://www.example.com'], ['same-site', 'null']] as const) {
      const response = await route(ask(site, origin))
      expect(response.status, `${site} ${origin}`).toBe(403)
      expect(response.headers.get('access-control-allow-origin')).toBeNull()
    }
    // Without siteOrigin, same-site stays refused.
    expect((await serverIslandRoute(DEFERRED_ENV)(ask('same-site', 'https://www.example.com'))).status).toBe(403)
  })

  it('answers 500 with nothing of why when the site isn\'t set up, and says why in its log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const [token] = deferredIslands((await sealed()).nodes)
    for (const env of [{}, { SHADE_API_URL: 'https://admin.example' }, { SHADE_API_URL: 'https://admin.example', SHADE_ISLAND_SECRET: 'short' }, { SHADE_ISLAND_SECRET: DEFERRED_ENV.SHADE_ISLAND_SECRET }]) {
      const response = await serverIslandRoute(env)(new Request(`https://site.example/shade-island?island=${token}`))
      expect(response.status).toBe(500)
      expect(await response.text()).toBe('')
    }
    expect(log).toHaveBeenCalledWith('[shade] server island:', expect.stringMatching(/SHADE_ISLAND_SECRET|SHADE_API_URL/))
  })

  it('renders for nobody when the account API is away, rather than not at all', async () => {
    const [token] = deferredIslands((await sealed()).nodes)
    const down = vi.fn(async () => {
      throw new Error('down')
    })
    const response = await answerServerIsland(new Request(`https://site.example/shade-island?island=${token}`, { headers: { cookie: 'shade_account.session_token=s' } }), { ...options, fetcher: down as unknown as typeof fetch })
    expect(await response.text()).toBe('<a href="/account">Sign in</a>')
  })
})

describe('islandSecret', () => {
  it('reads SHADE_ISLAND_SECRET, and refuses one missing or shorter than 32 characters', () => {
    expect(islandSecret(DEFERRED_ENV)).toBe(DEFERRED_ENV.SHADE_ISLAND_SECRET)
    expect(() => islandSecret({})).toThrow(/SHADE_ISLAND_SECRET/)
    expect(() => islandSecret({ SHADE_ISLAND_SECRET: 'x'.repeat(31) })).toThrow(/at least 32/)
  })
})
