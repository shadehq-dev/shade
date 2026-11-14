import { renderToString } from '@vue/server-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h, type PropType } from 'vue'
import { bootPageInteractions } from '@shadestack/interactions/runtime'
import { headData, resolvePage, type RenderResult, type ResolvedCode, type ResolvedNode } from '@shadestack/render'
import { DEFERRED_FIXTURES, FIXTURES, fixtureResult, normalizeHtml, withoutTokens } from '@shadestack/render/conformance'
import { serverIslandRoute } from '@shadestack/client/render'
import { DEFERRED_ENV, deferredAnswers } from '../../render/test/testing/deferred.ts'
import { deferServerIslands, shadeNoStore } from '../src/index.ts'
import { el, literal, show, tree } from '@shadestack/tree/build'
import { shadeCustomElements } from '../src/module.ts'
import { SHADE_BASE, shadeHead, ShadeTree } from '../src/tree.ts'

vi.mock('@nuxt/kit', () => ({
  addComponent: vi.fn(),
  addPlugin: vi.fn(),
  addServerHandler: vi.fn(),
  addServerPlugin: vi.fn(),
  createResolver: () => ({ resolve: (path: string) => path }),
  defineNuxtModule: (definition: unknown) => definition
}))
vi.mock('@shadestack/interactions/runtime', () => ({ bootPageInteractions: vi.fn(() => () => {}) }))
vi.mock('#imports', () => ({ defineNuxtPlugin: (plugin: unknown) => plugin, useRuntimeConfig: () => ({ app: { baseURL: '/docs/' } }) }))

/** The conformance suite's code component `badge` (decision 0021) in Vue. */
const Badge = defineComponent({
  props: { node: { type: Object as PropType<ResolvedCode>, required: true } },
  setup: (props, { slots }) => () => h('div', { 'class': 'badge', 'data-tone': String(props.node.props.tone ?? '') }, [h('strong', String(props.node.props.label ?? '')), slots.children?.()])
})

/** The page as Nuxt renders it on the server, with the SSR context Nuxt gives (its request's event). */
async function renderPage(result: Pick<RenderResult, 'nodes'> & Partial<Pick<RenderResult, 'personal'>>, context: Record<string, unknown> = {}, interactions?: unknown) {
  const warnings: string[] = []
  const app = createSSRApp({ render: () => h(ShadeTree, { result, code: { badge: Badge }, interactions }) })
  app.config.warnHandler = message => warnings.push(message)
  app.config.compilerOptions.isCustomElement = shadeCustomElements()
  const html = await renderToString(app, context)
  return { html, warnings }
}

// The module's island route (`runtime/server/island-route.ts`) is this handler on Nitro's `defineEventHandler`.
describe('ShadeTree for Vue and Nuxt: the conformance suite, deferred server islands (decision 0017)', () => {
  for (const fixture of DEFERRED_FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, async () => {
      // As the page's server route sends it: through JSON, which the sealed payloads survive.
      const result = JSON.parse(JSON.stringify(await deferServerIslands(resolvePage(fixture.input), DEFERRED_ENV))) as RenderResult
      const { html, warnings } = await renderPage(result)
      expect(normalizeHtml(withoutTokens(html))).toBe(fixture.html)
      expect(warnings).toEqual([])
      expect(await deferredAnswers(fixture, result, serverIslandRoute(DEFERRED_ENV))).toEqual(fixture.answers)
    })
  }
})
describe('ShadeTree for Vue and Nuxt: the conformance suite (decision 0017)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, async () => {
      const { html, warnings } = await renderPage(fixtureResult(fixture))
      expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
      expect(warnings).toEqual([])
    })
  }
})

describe('ShadeTree for Vue and Nuxt: what it is given', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('leaves out an element whose tag can\'t be written: Vue would write it as it is', async () => {
    const nodes = [{ kind: 'element', tag: 'h1><img src=x onerror=alert(1)>', attributes: {}, children: [{ kind: 'text', text: 'x' }] }, { kind: 'element', tag: 'p', attributes: { 'onclick': 'x()', 'a"b': '1', 'title': 'ok' }, children: [] }] as ResolvedNode[]
    const { html } = await renderPage({ nodes })
    expect(normalizeHtml(html)).toBe('<p title="ok"></p>')
    expect(html).not.toContain('<img')
  })

  it('renders a client island whose first view fails, on the server, without throwing now or later', async () => {
    const scheduled = vi.spyOn(globalThis, 'queueMicrotask')
    const failing = { id: 'ci', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: literal(true) } }, children: [el('p', 'p', [show('t', 'state.open ? upper(entry.title) : \'\'')])] }
    const { html } = await renderPage(resolvePage({ tree: tree(failing as never), locale: 'en', entry: { title: 42 } }))
    expect(normalizeHtml(html)).toBe('<shade-island data-shade-island="ci"><p></p></shade-island>')
    await Promise.resolve()
    expect(scheduled).not.toHaveBeenCalled()
  })

  it('marks the nodes a page\'s interactions use, and leaves their runtime to the browser: nothing more on the server', async () => {
    const fixture = FIXTURES.find(item => item.name === 'interaction markers')!
    const interactions = { version: 1, interactions: [{ tree: 'page', id: 'intro' }] }
    const { html, warnings } = await renderPage(resolvePage(fixture.input), {}, interactions)
    expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
    expect(warnings).toEqual([])
    expect(bootPageInteractions).not.toHaveBeenCalled()
  })

  it('sends a page that is the visitor\'s own with no-store, through the request\'s event', async () => {
    const island = { id: 'si', type: 'island', render: 'server', children: [el('p', 'p', [show('t', 'visitor.name')])] }
    const setHeader = vi.fn()
    const event = { node: { res: { setHeader } } }
    await renderPage(resolvePage({ tree: tree(island as never), locale: 'en', visitor: { name: 'Ada' } }), { event })
    expect(setHeader).toHaveBeenCalledWith('cache-control', 'private, no-store')
    setHeader.mockClear()
    await renderPage(resolvePage({ tree: tree(island as never), locale: 'en' }), { event })
    expect(setHeader).not.toHaveBeenCalled()
  })

  it('sends the server route\'s JSON of a page that is the visitor\'s own with no-store (shadeNoStore)', () => {
    const island = { id: 'si', type: 'island', render: 'server', children: [el('p', 'p', [show('t', 'visitor.name')])] }
    const setHeader = vi.fn()
    const event = { node: { res: { setHeader } } }
    const result = resolvePage({ tree: tree(island as never), locale: 'en', visitor: { name: 'Ada' } })
    expect(shadeNoStore(event, result)).toBe(result)
    expect(setHeader).toHaveBeenCalledWith('cache-control', 'private, no-store')
    setHeader.mockClear()
    shadeNoStore(event, resolvePage({ tree: tree(island as never), locale: 'en' }))
    expect(setHeader).not.toHaveBeenCalled()
  })
})

describe('the Nuxt module', () => {
  it('tells Vue that SHADE\'s islands and widgets are custom elements, and nothing else that starts with shade-', async () => {
    const isCustom = shadeCustomElements(tag => tag === 'my-element')
    for (const tag of ['shade-island', 'shade-dialog', 'shade-tabs', 'shade-menu', 'my-element']) expect(isCustom(tag), tag).toBe(true)
    // The module's own components in kebab case, and a site's own Shade… components, stay components.
    for (const tag of ['shade-blocks', 'shade-tree', 'shade-preview', 'shade-banner', 'div']) expect(isCustom(tag), tag).toBe(false)

    const definition = (await import('../src/module.ts')).default as unknown as { setup: (options: { css: boolean }, nuxt: unknown) => void }
    const nuxt = { options: { css: [] as string[], vue: { compilerOptions: { isCustomElement: (tag: string) => tag === 'x-map' } }, build: { transpile: [] as string[] } } }
    definition.setup({ css: true }, nuxt)
    const configured = nuxt.options.vue.compilerOptions.isCustomElement
    expect([configured('shade-island'), configured('x-map'), configured('shade-blocks')]).toEqual([true, true, false])
  })

  it('adds the island route for a static page\'s deferred server islands, GET only', async () => {
    const kit = await import('@nuxt/kit')
    const definition = (await import('../src/module.ts')).default as unknown as { setup: (options: { css: boolean }, nuxt: unknown) => void }
    definition.setup({ css: false }, { options: { css: [], vue: { compilerOptions: {} }, build: { transpile: [] } } })
    expect(kit.addServerHandler).toHaveBeenCalledWith({ route: '/shade-island', method: 'get', handler: './runtime/server/island-route' })
  })

  it('tells every tree the app\'s base path, where Nitro serves the island route', async () => {
    const kit = await import('@nuxt/kit')
    const definition = (await import('../src/module.ts')).default as unknown as { setup: (options: { css: boolean }, nuxt: unknown) => void }
    definition.setup({ css: false }, { options: { css: [], vue: { compilerOptions: {} }, build: { transpile: [] } } })
    expect(kit.addPlugin).toHaveBeenCalledWith('./runtime/base')
    const plugin = (await import('../src/runtime/base.ts')).default as unknown as (nuxtApp: { vueApp: { provide: (key: string, value: string) => void } }) => void
    const provide = vi.fn()
    plugin({ vueApp: { provide } })
    expect(provide).toHaveBeenCalledWith(SHADE_BASE, '/docs/')
  })
})

describe('shadeHead', () => {
  it('gives useHead the title, meta, links and the page\'s language', () => {
    const head = headData({ title: 'Over ons', canonical: 'https://example.org/over', language: 'nl' })
    expect(shadeHead(head)).toEqual({
      title: 'Over ons',
      htmlAttrs: { lang: 'nl' },
      meta: [{ property: 'og:title', content: 'Over ons' }, { property: 'og:type', content: 'website' }, { property: 'og:url', content: 'https://example.org/over' }, { property: 'og:locale', content: 'nl' }],
      link: [{ rel: 'canonical', href: 'https://example.org/over' }]
    })
  })

  it('gives it the structured data as scripts nothing can end', () => {
    const head = headData({ title: 'x', structuredData: [{ '@type': 'Thing', 'name': '</script>' }] })
    expect(shadeHead(head).script).toEqual([{ type: 'application/ld+json', innerHTML: head.jsonLd![0] }])
    expect(head.jsonLd![0]).not.toContain('<')
  })

  it('leaves out a structured data text that could end its script, whoever made it', () => {
    const safe = headData({ title: 'x', structuredData: [{ '@type': 'Thing', 'name': 'Voorbeeld' }] }).jsonLd![0]!
    const head = headData({ title: 'x' })
    expect(shadeHead({ ...head, jsonLd: ['{"name":"</script><script>alert(1)</script>"}', '{"a":"&lt;"}', '{"a":">"}', safe] }).script).toEqual([{ type: 'application/ld+json', innerHTML: safe }])
    expect(shadeHead({ ...head, jsonLd: ['</script>'] })).not.toHaveProperty('script')
  })
})
