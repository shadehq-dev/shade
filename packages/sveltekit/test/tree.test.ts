import { render } from 'svelte/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootPageInteractions } from '@shadestack/interactions/runtime'
import { headData, resolvePage, type ResolvedNode } from '@shadestack/render'
import { DEFERRED_FIXTURES, FIXTURES, fixtureResult, normalizeHtml, withoutTokens } from '@shadestack/render/conformance'
import { DEFERRED_ENV, deferredAnswers } from '../../render/test/testing/deferred.ts'
import { el, literal, show, tree } from '@shadestack/tree/build'
import { cacheHeaders, deferServerIslands, serverIslandRoute } from '../src/index.ts'
import ShadeHead from '../src/ShadeHead.svelte'
import ShadeTree from '../src/ShadeTree.svelte'
import Badge from './testing/fixtures/Badge.svelte'

vi.mock('@shadestack/interactions/runtime', () => ({ bootPageInteractions: vi.fn(() => () => {}) }))

describe('ShadeTree for SvelteKit: the conformance suite (decision 0017)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, () => {
      const html = render(ShadeTree, { props: { result: fixtureResult(fixture), code: { badge: Badge } } }).body
      expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
    })
  }
})

describe('ShadeTree for SvelteKit: the conformance suite, deferred server islands (decision 0017)', () => {
  for (const fixture of DEFERRED_FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, async () => {
      // As a `load` function's data reaches the page: serialised, which the sealed payloads survive.
      const result = structuredClone(await deferServerIslands(resolvePage(fixture.input), DEFERRED_ENV))
      expect(normalizeHtml(withoutTokens(render(ShadeTree, { props: { result } }).body))).toBe(fixture.html)
      const route = serverIslandRoute(DEFERRED_ENV)
      expect(await deferredAnswers(fixture, result, request => route({ request }))).toEqual(fixture.answers)
    })
  }
})
describe('ShadeTree for SvelteKit: what it is given', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('leaves out an element whose tag can\'t be written, instead of throwing (and failing the whole page)', () => {
    const nodes = [{ kind: 'element', tag: 'h1><img src=x onerror=alert(1)>', attributes: {}, children: [{ kind: 'text', text: 'x' }] }, { kind: 'element', tag: 'p', attributes: { 'onclick': 'x()', 'a"b': '1', 'title': 'ok' }, children: [] }] as ResolvedNode[]
    expect(normalizeHtml(render(ShadeTree, { props: { result: { nodes } } }).body)).toBe('<p title="ok"></p>')
  })

  it('renders a client island whose first view fails, on the server, without throwing now or later', async () => {
    const scheduled = vi.spyOn(globalThis, 'queueMicrotask')
    const failing = { id: 'ci', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: literal(true) } }, children: [el('p', 'p', [show('t', 'state.open ? upper(entry.title) : \'\'')])] }
    const result = resolvePage({ tree: tree(failing as never), locale: 'en', entry: { title: 42 } })
    expect(normalizeHtml(render(ShadeTree, { props: { result } }).body)).toBe('<shade-island data-shade-island="ci"><p></p></shade-island>')
    await Promise.resolve()
    expect(scheduled).not.toHaveBeenCalled()
  })

  it('marks the nodes a page\'s interactions use, and leaves their runtime to the browser: nothing more on the server', () => {
    const fixture = FIXTURES.find(item => item.name === 'interaction markers')!
    const interactions = { version: 1, interactions: [{ tree: 'page', id: 'intro' }] }
    const html = render(ShadeTree, { props: { result: resolvePage(fixture.input), interactions } }).body
    expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
    expect(bootPageInteractions).not.toHaveBeenCalled()
  })

  it('gives the load function the headers of a page that is the visitor\'s own (`setHeaders`)', () => {
    const island = { id: 'si', type: 'island', render: 'server', children: [el('p', 'p', [show('t', 'visitor.name')])] }
    expect(cacheHeaders(resolvePage({ tree: tree(island as never), locale: 'en', visitor: { name: 'Ada' } }))).toEqual({ 'cache-control': 'private, no-store' })
    expect(cacheHeaders(resolvePage({ tree: tree(island as never), locale: 'en' }))).toEqual({})
  })
})

describe('ShadeHead', () => {
  it('writes the head data in the head (Svelte puts the title last)', () => {
    const head = render(ShadeHead, { props: { head: headData({ title: 'Over <ons>', canonical: 'https://example.org/over', alternates: { en: 'https://example.org/en/about' } }) } }).head
    expect(normalizeHtml(head)).toBe('<meta content="Over &lt;ons&gt;" property="og:title"><meta content="website" property="og:type"><meta content="https://example.org/over" property="og:url"><link href="https://example.org/over" rel="canonical"><link href="https://example.org/en/about" hreflang="en" rel="alternate"><title>Over &lt;ons&gt;</title>')
  })

  it('writes structured data as scripts nothing in them can end', () => {
    const data = headData({ title: 'x', structuredData: [{ '@type': 'Thing', 'name': '</script><script>alert(1)</script>' }] })
    const head = render(ShadeHead, { props: { head: data } }).head
    expect(head).toContain(`<script type="application/ld+json">${data.jsonLd![0]}</script>`)
    expect(head.match(/<script/g)).toHaveLength(1)
  })

  it('leaves out a structured data text that could end its script, whoever made it', () => {
    const safe = headData({ title: 'x', structuredData: [{ '@type': 'Thing', 'name': 'Voorbeeld' }] }).jsonLd![0]!
    const data = { ...headData({ title: 'x' }), jsonLd: ['{"name":"</script><script>alert(1)</script>"}', '{"a":"&lt;"}', '{"a":">"}', safe] }
    const head = render(ShadeHead, { props: { head: data } }).head
    expect(head.match(/<script/g)).toHaveLength(1)
    expect(head).toContain(`<script type="application/ld+json">${safe}</script>`)
    expect(head).not.toContain('alert')
  })
})
