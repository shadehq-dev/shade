import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { describe, expect, it, vi } from 'vitest'
import { INTERACTION_ATTRIBUTE as RUNTIME_ATTRIBUTE } from '@shadestack/interactions/runtime'
import { headData, INTERACTION_ATTRIBUTE, resolvePage, serverIslandPayload, type ResolvedNode } from '@shadestack/render'
import { deferServerIslands } from '@shadestack/client/islands'
import { CONFORMANCE_ISLAND_SECRET, DEFERRED_FIXTURES, FIXTURES, fixtureResult, normalizeHtml, withoutTokens } from '@shadestack/render/conformance'
import Badge from '../testing/fixtures/Badge.astro'
import { applyCacheHeaders } from '../../src/tree/cache.ts'
import PersonalPage from '../testing/fixtures/PersonalPage.astro'
import ShadeHead from '../../src/tree/ShadeHead.astro'
import ShadeServerIsland from '../../src/tree/ShadeServerIsland.astro'
import ShadeTree from '../../src/tree/ShadeTree.astro'

const container = await AstroContainer.create()
// Streaming, as Astro renders a server page: the headers go out before the page's components run.
const streaming = await AstroContainer.create({ streaming: true })

describe('ShadeTree for Astro: the conformance suite (decision 0017)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, async () => {
      const html = await container.renderToString(ShadeTree, { props: { result: fixtureResult(fixture), code: { badge: Badge } } })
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

describe('interactions (decision 0015, editor plan C7)', () => {
  const page = {
    version: 1,
    interactions: [{ tree: 'page', id: 'fade', trigger: { on: 'load' }, targets: ['h'], steps: [{ targets: ['h'], keyframes: [{ offset: 0, opacity: 0 }, { offset: 1, opacity: 1 }], duration: 300, delay: 0, at: 0, easing: 'ease', iterations: 1, direction: 'normal' }], reducedMotion: 'opacity' }]
  }
  const result = resolvePage({ tree: { version: 2, nodes: [{ id: 'h', type: 'element', tag: 'h1', children: [{ id: 't', type: 'text', value: { kind: 'literal', value: { en: '</script>' } } }] }] }, treeId: 'page', locale: 'en', interactionNodes: { page: { h: true } } })

  it('marks what they animate with the attribute the runtime finds it by', () => {
    expect(INTERACTION_ATTRIBUTE).toBe(RUNTIME_ATTRIBUTE)
    expect(result.interactions).toEqual(['page:h'])
  })

  it('writes the page\'s interactions and their runtime only for a page that has some, as JSON nothing can end', async () => {
    const html = await container.renderToString(ShadeTree, { props: { result, interactions: page } })
    const json = /<script type="application\/json" id="shade-interactions"[^>]*>([^<]*)<\/script>/.exec(html)
    expect(json).not.toBeNull()
    expect(JSON.parse(json![1]!)).toMatchObject({ version: 1, interactions: [{ id: 'fade' }] })
    for (const none of [undefined, null, { version: 1, interactions: [] }, { version: 9, interactions: [] }]) {
      expect(await container.renderToString(ShadeTree, { props: { result, interactions: none } })).not.toContain('shade-interactions')
    }
  })
})

describe('deferred server islands', () => {
  // Astro's container can't render `server:defer` (it has no server island map): the island's own request is rendered
  // here directly, as Astro does when the browser asks for it.
  it('render their payload per request, for the visitor the session names', async () => {
    const fixture = FIXTURES.find(entry => entry.name === 'islands')!
    const result = resolvePage({ ...fixture.input, serverIslands: 'defer' })
    const island = result.nodes.find(node => node.kind === 'server-island')!
    expect(island.children).toBeNull()
    const props = { payload: serverIslandPayload(result, island.key)!, attributes: island.attributes, accountApi: { SHADE_API_URL: 'https://admin.example' } }
    expect(normalizeHtml(await container.renderToString(ShadeServerIsland, { props }))).toBe('<shade-island data-shade-island="si"><p>Hello guest</p></shade-island>')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ account: { name: 'Ada', email: 'ada@example.com' } }))))
    try {
      const request = new Request('https://site.example/_server-islands/x', { headers: { cookie: 'shade_account.session_token=abc' } })
      expect(normalizeHtml(await container.renderToString(ShadeServerIsland, { props, request }))).toBe('<shade-island data-shade-island="si"><p>Hello Ada</p></shade-island>')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('sealed server islands (the island route of a static host, plan FK1)', () => {
  for (const fixture of DEFERRED_FIXTURES) {
    it(`${fixture.name}: the placeholders hold their sealed payload, the rest of the page as it is`, async () => {
      const sealed = await deferServerIslands(resolvePage(fixture.input), { SHADE_ISLAND_SECRET: CONFORMANCE_ISLAND_SECRET })
      const html = await container.renderToString(ShadeTree, { props: { result: sealed } })
      expect(normalizeHtml(withoutTokens(html))).toBe(normalizeHtml(fixture.html))
      expect(html).not.toContain('Welcome back')
    })
  }
})

describe('ShadeTree for Astro: what it is given', () => {
  it('leaves out an element whose tag can\'t be written, instead of cutting it short', async () => {
    const nodes = [{ kind: 'element', tag: 'h1><img src=x onerror=alert(1)>', attributes: {}, children: [{ kind: 'text', text: 'x' }] }, { kind: 'element', tag: 'p', attributes: { 'onclick': 'x()', 'a"b': '1', 'title': 'ok' }, children: [] }] as ResolvedNode[]
    expect(normalizeHtml(await container.renderToString(ShadeTree, { props: { result: { nodes } } }))).toBe('<p title="ok"></p>')
  })

  it('sends a page that is the visitor\'s own with no-store when it is the page itself (its fallback)', async () => {
    const island = { id: 'si', type: 'island', render: 'server', children: [] }
    const fixture = FIXTURES.find(entry => entry.name === 'islands')!
    const personal = await container.renderToResponse(ShadeTree, { props: { result: resolvePage({ ...fixture.input, tree: { version: 2, nodes: [island] }, visitor: { name: 'Ada' } }) } })
    expect(personal.headers.get('cache-control')).toBe('private, no-store')
    const shared = await container.renderToResponse(ShadeTree, { props: { result: resolvePage({ ...fixture.input, tree: { version: 2, nodes: [island] }, visitor: null }) } })
    expect(shared.headers.get('cache-control')).toBeNull()
  })
})

describe('applyCacheHeaders', () => {
  const island = { id: 'si', type: 'island', render: 'server', children: [] }
  const fixture = FIXTURES.find(entry => entry.name === 'islands')!
  const input = (visitor: Record<string, string> | null) => ({ ...fixture.input, tree: { version: 2, nodes: [island] }, visitor })

  it('sends a page that is the visitor\'s own with no-store from the page\'s frontmatter, where ShadeTree nested in it can\'t', async () => {
    const personal = await streaming.renderToResponse(PersonalPage, { props: { input: input({ name: 'Ada' }), apply: true } })
    expect(personal.headers.get('cache-control')).toBe('private, no-store')
    expect(await personal.text()).toContain('<main>')
    // ShadeTree's own header, nested in the page, is set while the page streams: too late, so it is lost.
    const nested = await streaming.renderToResponse(PersonalPage, { props: { input: input({ name: 'Ada' }), apply: false } })
    expect(nested.headers.get('cache-control')).toBeNull()
    const shared = await streaming.renderToResponse(PersonalPage, { props: { input: input(null), apply: true } })
    expect(shared.headers.get('cache-control')).toBeNull()
  })

  it('sets the headers cacheHeaders gives, on the response Astro sends', () => {
    const headers = new Headers()
    applyCacheHeaders({ response: { headers } }, { personal: true })
    expect(headers.get('cache-control')).toBe('private, no-store')
    const none = new Headers()
    applyCacheHeaders({ response: { headers: none } }, { personal: false })
    expect([...none.keys()]).toEqual([])
  })
})

describe('ShadeHead', () => {
  it('writes the head data', async () => {
    const html = await container.renderToString(ShadeHead, { props: { head: headData({ title: 'Over <ons>', canonical: 'https://example.org/over' }) } })
    expect(normalizeHtml(html)).toBe('<title>Over &lt;ons&gt;</title><meta content="Over &lt;ons&gt;" property="og:title"><meta content="website" property="og:type"><meta content="https://example.org/over" property="og:url"><link href="https://example.org/over" rel="canonical">')
  })

  it('writes structured data as scripts nothing in them can end', async () => {
    const head = headData({ title: 'x', structuredData: [{ '@type': 'Thing', 'name': '</script><script>alert(1)</script>' }] })
    const html = await container.renderToString(ShadeHead, { props: { head } })
    expect(html).toContain(`<script type="application/ld+json">${head.jsonLd![0]}</script>`)
    expect(html.match(/<script/g)).toHaveLength(1)
  })

  it('leaves out a structured data text that could end its script, whoever made it', async () => {
    const safe = headData({ title: 'x', structuredData: [{ '@type': 'Thing', 'name': 'Voorbeeld' }] }).jsonLd![0]!
    const head = { ...headData({ title: 'x' }), jsonLd: ['{"name":"</script><script>alert(1)</script>"}', '{"a":"&lt;"}', '{"a":">"}', safe] }
    const html = await container.renderToString(ShadeHead, { props: { head } })
    expect(html.match(/<script/g)).toHaveLength(1)
    expect(html).toContain(`<script type="application/ld+json">${safe}</script>`)
    expect(html).not.toContain('alert')
  })
})
