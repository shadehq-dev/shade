import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { describe, expect, it, vi } from 'vitest'
import { headData, resolvePage } from '@shadecms/render'
import { FIXTURES, normalizeHtml } from '@shadecms/render/conformance'
import ShadeHead from './ShadeHead.astro'
import ShadeServerIsland from './ShadeServerIsland.astro'
import ShadeTree from './ShadeTree.astro'
import { visitorProjection } from './visitor'

const container = await AstroContainer.create()

describe('ShadeTree for Astro: the conformance suite (decision 0063)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, async () => {
      const html = await container.renderToString(ShadeTree, { props: { result: resolvePage(fixture.input) } })
      expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
    })
  }

  it('writes a client island\'s data after it as JSON nothing can end', async () => {
    const fixture = FIXTURES.find(entry => entry.name === 'islands')!
    const html = await container.renderToString(ShadeTree, { props: { result: resolvePage({ ...fixture.input, entry: { note: '</script><script>alert(1)</script>' } }) } })
    const data = /<script type="application\/json" data-shade-island-data[^>]*>([^<]*)<\/script>/.exec(html)
    expect(data).not.toBeNull()
    expect(JSON.parse(data![1]!)).toMatchObject({ key: 'ci', state: { count: 2, open: false } })
  })
})

describe('deferred server islands', () => {
  // Astro's container can't render `server:defer` (it has no server island map): the island's own request is rendered
  // here directly, as Astro does when the browser asks for it.
  it('render their payload per request, for the visitor the session names', async () => {
    const fixture = FIXTURES.find(entry => entry.name === 'islands')!
    const island = resolvePage({ ...fixture.input, serverIslands: 'defer' }).nodes.find(node => node.kind === 'server-island')!
    expect(island.children).toBeNull()
    const props = { payload: island.payload!, attributes: island.attributes, visitorApi: { SHADE_API_URL: 'https://cms.example' } }
    expect(normalizeHtml(await container.renderToString(ShadeServerIsland, { props }))).toBe('<shade-island data-shade-island="si"><p>Hello guest</p></shade-island>')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: { name: 'Ada', email: 'ada@example.com' } }))))
    try {
      const request = new Request('https://site.example/_server-islands/x', { headers: { cookie: 'shade_visitor.session_token=abc' } })
      expect(normalizeHtml(await container.renderToString(ShadeServerIsland, { props, request }))).toBe('<shade-island data-shade-island="si"><p>Hello Ada</p></shade-island>')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('ShadeHead', () => {
  it('writes the head data', async () => {
    const html = await container.renderToString(ShadeHead, { props: { head: headData({ title: 'Over <ons>', canonical: 'https://example.org/over' }) } })
    expect(normalizeHtml(html)).toBe('<title>Over &lt;ons&gt;</title><meta content="Over &lt;ons&gt;" property="og:title"><meta content="website" property="og:type"><meta content="https://example.org/over" property="og:url"><link href="https://example.org/over" rel="canonical">')
  })
})

describe('visitorProjection', () => {
  const session = (user: unknown) => vi.fn(async () => new Response(JSON.stringify({ user })))

  it('gives a deferred server island only the allowed fields it reads', async () => {
    const fetcher = session({ id: 'v1', name: 'Ada', email: 'ada@example.com', phone: '06' })
    const api = { SHADE_API_URL: 'https://cms.example' }
    expect(await visitorProjection(api, 'shade_visitor.session=x', ['name', 'phone'], fetcher as unknown as typeof fetch)).toEqual({ name: 'Ada' })
    expect(await visitorProjection(api, 'shade_visitor.session=x', ['*'], fetcher as unknown as typeof fetch)).toEqual({ name: 'Ada', email: 'ada@example.com' })
    expect(fetcher).toHaveBeenCalledWith('https://cms.example/api/v1/visitor/auth/get-session', { headers: { cookie: 'shade_visitor.session=x' } })
  })

  it('is nobody without a session, or when the API can\'t say', async () => {
    const api = { SHADE_API_URL: 'https://cms.example' }
    expect(await visitorProjection(api, '', ['name'])).toBeNull()
    const down = vi.fn(async () => {
      throw new Error('down')
    })
    expect(await visitorProjection(api, 'shade_visitor.session=x', ['name'], down as unknown as typeof fetch)).toBeNull()
    expect(await visitorProjection(api, 'shade_visitor.session=x', ['name'], session(null) as unknown as typeof fetch)).toBeNull()
  })
})
