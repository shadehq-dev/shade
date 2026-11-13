import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootPageInteractions } from '@shadestack/interactions/runtime'
import { headData, resolvePage, type ResolvedCode, type ResolvedNode } from '@shadestack/render'
import { DEFERRED_FIXTURES, FIXTURES, fixtureResult, normalizeHtml, withoutTokens } from '@shadestack/render/conformance'
import { DEFERRED_ENV, deferredAnswers } from '../../render/test/testing/deferred.ts'
import { deferServerIslands, serverIslandRoute } from '../src/index.ts'
import { bound, el, lit, text, tree } from '../../render/src/test-helpers.ts'
import { reactProps } from '../src/nodes.tsx'
import { ShadeServerIslands } from '../src/island.tsx'
import { ShadeJsonLd, shadeMetadata, shadeNoStore, ShadeTree } from '../src/tree.tsx'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('@shadestack/interactions/runtime', () => ({ bootPageInteractions: vi.fn(() => () => {}) }))

/** The conformance suite's code component `badge` (decision 0021) in React. */
function Badge({ node, slots }: { node: ResolvedCode, slots: Record<string, ReactNode> }) {
  return (
    <div className="badge" data-tone={String(node.props.tone ?? '')}>
      <strong>{String(node.props.label ?? '')}</strong>
      {slots.children}
    </div>
  )
}

describe('ShadeTree for Next.js: the conformance suite (decision 0017)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, () => {
      const html = renderToStaticMarkup(<ShadeTree result={fixtureResult(fixture)} code={{ badge: Badge }} />)
      expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
    })
  }
})

describe('ShadeTree for Next.js: the conformance suite, deferred server islands (decision 0017)', () => {
  for (const fixture of DEFERRED_FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, async () => {
      const result = await deferServerIslands(resolvePage(fixture.input), DEFERRED_ENV)
      expect(normalizeHtml(withoutTokens(renderToStaticMarkup(<ShadeTree result={result} />)))).toBe(fixture.html)
      expect(await deferredAnswers(fixture, result, serverIslandRoute(DEFERRED_ENV))).toEqual(fixture.answers)
    })
  }

  it('gives the islands\' loader the site\'s basePath, the origin\'s root without one', async () => {
    const result = await deferServerIslands(resolvePage(DEFERRED_FIXTURES[0]!.input), DEFERRED_ENV)
    const loaderOf = (page: ReactElement) => (page.props as { children: ReactElement[] }).children.find(child => child?.type === ShadeServerIslands)!.props as { base: string }
    expect(loaderOf(ShadeTree({ result, basePath: '/docs' }) as ReactElement).base).toBe('/docs')
    expect(loaderOf(ShadeTree({ result }) as ReactElement).base).toBe('')
  })
})

describe('ShadeTree for Next.js: what it is given', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('leaves out an element whose tag can\'t be written, instead of throwing or writing it', () => {
    const nodes = [{ kind: 'element', tag: 'h1><img src=x onerror=alert(1)>', attributes: {}, children: [{ kind: 'text', text: 'x' }] }, { kind: 'element', tag: 'p', attributes: { 'onclick': 'x()', 'a"b': '1', 'title': 'ok' }, children: [] }] as ResolvedNode[]
    expect(renderToStaticMarkup(<ShadeTree result={{ nodes }} />)).toBe('<p title="ok"></p>')
  })

  it('renders a client island whose first view fails, on the server, without throwing now or later', async () => {
    const scheduled = vi.spyOn(globalThis, 'queueMicrotask')
    const failing = { id: 'ci', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(true) } }, children: [el('p', 'p', {}, [text('t', bound('state.open ? upper(entry.title) : \'\''))])] }
    const result = resolvePage({ tree: tree(failing as never), locale: 'en', entry: { title: 42 } })
    expect(renderToStaticMarkup(<ShadeTree result={result} />)).toBe('<shade-island data-shade-island="ci"><p></p></shade-island>')
    await Promise.resolve()
    expect(scheduled).not.toHaveBeenCalled()
  })

  it('marks the nodes a page\'s interactions use, and leaves their runtime to the browser: nothing more on the server', () => {
    const fixture = FIXTURES.find(item => item.name === 'interaction markers')!
    const interactions = { version: 1, interactions: [{ tree: 'page', id: 'intro' }] }
    const html = renderToStaticMarkup(<ShadeTree result={resolvePage(fixture.input)} interactions={interactions} />)
    expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
    expect(bootPageInteractions).not.toHaveBeenCalled()
  })

  it('makes a select controlled when an option\'s selected is the island\'s state', () => {
    const option = (value: string, selected: boolean, live: boolean) => ({ kind: 'element', tag: 'option', attributes: { value, ...(selected ? { selected: true } : {}) }, children: [], ...(live ? { bound: ['selected'] } : {}) }) as ResolvedNode & { kind: 'element' }
    const select = (live: boolean) => ({ kind: 'element', tag: 'select', attributes: {}, children: [option('a', false, live), option('b', true, live)] }) as ResolvedNode & { kind: 'element' }
    expect(reactProps('select', {}, select(true))).toMatchObject({ value: 'b' })
    expect(reactProps('select', {}, select(true))).toHaveProperty('onChange')
    expect(reactProps('select', {}, select(false))).toEqual({ defaultValue: 'b' })
  })
})

describe('shadeMetadata, ShadeJsonLd and shadeNoStore', () => {
  it('gives Next the head data as Metadata', () => {
    const head = headData({ title: 'Over ons', description: 'Wie', canonical: 'https://example.org/over', alternates: { nl: 'https://example.org/over', en: 'https://example.org/en/about' }, language: 'nl', image: { url: 'https://admin.example.org/a.jpg', alt: 'Voorbeeld', width: 1200 }, noindex: true })
    expect(shadeMetadata(head)).toEqual({
      title: 'Over ons',
      description: 'Wie',
      alternates: { canonical: 'https://example.org/over', languages: { nl: 'https://example.org/over', en: 'https://example.org/en/about' } },
      openGraph: { title: 'Over ons', type: 'website', description: 'Wie', url: 'https://example.org/over', locale: 'nl', images: [{ url: 'https://admin.example.org/a.jpg', alt: 'Voorbeeld', width: 1200 }] },
      twitter: { card: 'summary_large_image' },
      robots: { index: false, follow: true }
    })
  })

  it('reads robots as it says, and keeps every other meta tag', () => {
    const head = headData({ title: 'x' })
    const metadata = shadeMetadata({ ...head, meta: [...head.meta, { name: 'robots', content: 'index, nofollow' }, { name: 'theme-color', content: '#000000' }, { property: 'article:author', content: 'Voorbeeld' }] })
    expect(metadata.robots).toEqual({ index: true, follow: false })
    expect(metadata.other).toEqual({ 'theme-color': '#000000', 'article:author': 'Voorbeeld' })
    expect(shadeMetadata(head).other).toBeUndefined()
  })

  it('writes structured data that nothing in it can end', () => {
    const head = headData({ title: 'x', structuredData: [{ '@type': 'Thing', 'name': '</script><script>alert(1)</script>' }] })
    const html = renderToStaticMarkup(<ShadeJsonLd head={head} />)
    expect(html).toBe(`<script type="application/ld+json">${head.jsonLd![0]}</script>`)
    expect(html.match(/<\/script>/g)).toHaveLength(1)
  })

  it('leaves out a structured data text that could end its script, whoever made it', () => {
    const safe = headData({ title: 'x', structuredData: [{ '@type': 'Thing', 'name': 'Voorbeeld' }] }).jsonLd![0]!
    const html = renderToStaticMarkup(<ShadeJsonLd head={{ jsonLd: ['{"name":"</script><script>alert(1)</script>"}', '{"a":"&lt;"}', '{"a":">"}', safe] }} />)
    expect(html).toBe(`<script type="application/ld+json">${safe}</script>`)
  })

  it('makes a page that is the visitor\'s own dynamic, so Next sends it with no-store', async () => {
    const { connection } = await import('next/server')
    await shadeNoStore({ personal: false })
    expect(connection).not.toHaveBeenCalled()
    await shadeNoStore({ personal: true })
    expect(connection).toHaveBeenCalledOnce()
  })

  it('warns once when it renders a page that is the visitor\'s own that shadeNoStore never saw', async () => {
    // Told once per process: a fresh module, which no earlier test told it yet.
    vi.resetModules()
    const { ShadeTree, shadeNoStore } = await import('../src/tree.tsx')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const kept = { nodes: [], personal: true }
    await shadeNoStore(kept)
    renderToStaticMarkup(<ShadeTree result={kept} />)
    renderToStaticMarkup(<ShadeTree result={{ nodes: [] }} />)
    expect(warn).not.toHaveBeenCalled()
    renderToStaticMarkup(<ShadeTree result={{ nodes: [], personal: true }} />)
    renderToStaticMarkup(<ShadeTree result={{ nodes: [], personal: true }} />)
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0]![0]).toMatch(/await shadeNoStore\(result\)/)
    warn.mockRestore()
  })
})
