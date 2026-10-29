import { describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@shadestack/tree'
import { toHtml } from './html'
import { createIsland, type IslandError } from './island'
import { resolvePage, type LibraryComponent } from './resolve'
import type { ClientIslandData } from './resolved'
import { bound, el, ex, lit, text, tree } from './test-helpers'

/** The first client island of a page with these nodes in one island with this state. */
function islandOf(children: TreeNode[], state: Record<string, unknown>, input: Record<string, unknown> = {}): ClientIslandData {
  const result = resolvePage({ tree: tree({ id: 'ci', type: 'island', render: 'client', state, children } as TreeNode), locale: 'en', ...input })
  // What fails in the first view is reported as the island's issue (resolve.test.ts); the rest must be clean.
  expect(result.issues.filter(issue => issue.island === undefined)).toEqual([])
  return result.islands[0]!
}

const click = (actions: unknown[]) => [{ on: 'click' as const, actions: actions as never }]

describe('client islands (decision 0017)', () => {
  it('changes state on events and shows it, with values of exactly the state\'s type', async () => {
    const data = islandOf([
      el('b', 'button', { type: 'button' }, [text('t', bound('formatNumber(state.count)'))], { events: click([{ action: 'setState', state: 'count', value: ex('state.count + 1') }]) }),
      el('o', 'button', { type: 'button' }, [text('u', 'Toggle')], { events: click([{ action: 'toggleState', state: 'open' }]) }),
      { id: 'if', type: 'if', condition: bound('state.open'), then: [el('p', 'p', {}, [text('v', 'Open')])], else: [] } as TreeNode
    ], { count: { type: 'number', initial: lit(1) }, open: { type: 'boolean', initial: lit(false) } })
    const island = createIsland(data)
    const view = () => toHtml(island.view())
    expect(view()).toBe('<button type="button" data-shade-on="0">1</button><button type="button" data-shade-on="1">Toggle</button>')
    const seen = vi.fn()
    island.subscribe(seen)
    await island.dispatch(0, 'click', { value: '', checked: false })
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(view()).toBe('<button type="button" data-shade-on="0">2</button><button type="button" data-shade-on="1">Toggle</button><p>Open</p>')
    expect(seen).toHaveBeenCalledTimes(2)
    expect(island.answers(0, 'keydown')).toBeNull()
  })

  it('reads what was typed, and refuses a value that doesn\'t fit the state, reporting it without the value', async () => {
    const data = islandOf([
      el('i', 'input', { type: 'text' }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'query', value: ex('event.value') }] }] }),
      el('n', 'input', { type: 'text' }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'count', value: ex('length(event.value)') }, { action: 'setState', state: 'query', value: ex('\'after\'') }] }] }),
      text('t', bound('state.query'))
    ], { query: { type: 'text', initial: lit('') }, count: { type: 'boolean', initial: lit(false) } })
    const errors: IslandError[] = []
    const island = createIsland(data, { onError: error => errors.push(error) })
    await island.dispatch(0, 'input', { value: 'rope <b>', checked: false })
    expect(toHtml(island.view())).toContain('rope &lt;b&gt;')
    // A number into on/off state: refused, and the actions after it don't run.
    await island.dispatch(1, 'input', { value: 'secret text', checked: false })
    expect(island.state().query).toBe('rope <b>')
    expect(errors).toEqual([{ island: 'ci', place: 'setState', code: 'type' }])
    expect(JSON.stringify(errors)).not.toContain('secret')
  })

  it('navigates only to URLs on the links\' allow-list, whatever was typed', async () => {
    const data = islandOf([
      el('i', 'input', { type: 'url' }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'to', value: ex('event.value') }] }] }),
      el('a', 'button', { type: 'button' }, [text('t', 'Go')], { events: click([{ action: 'navigate', to: bound('state.to') }]) })
    ], { to: { type: 'text', initial: lit('/start') } })
    const navigate = vi.fn()
    const errors: IslandError[] = []
    const island = createIsland(data, { navigate, onError: error => errors.push(error) })
    expect(island.answers(1, 'click')).toEqual({ prevent: true })
    await island.dispatch(1, 'click', { value: '', checked: false })
    for (const url of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', '//evil.example']) {
      await island.dispatch(0, 'input', { value: url, checked: false })
      await island.dispatch(1, 'click', { value: '', checked: false })
    }
    await island.dispatch(0, 'input', { value: 'https://example.com/next', checked: false })
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(navigate.mock.calls).toEqual([['/start'], ['https://example.com/next']])
    expect(errors.map(error => error.code)).toEqual(['url', 'url', 'url', 'url', 'url'])
  })

  it('checks live URL attributes in the browser too', () => {
    const data = islandOf([el('a', 'a', { href: bound('state.to') }, [text('t', 'x')])], { to: { type: 'text', initial: lit('javascript:alert(1)') } })
    const errors: IslandError[] = []
    expect(toHtml(createIsland(data, { onError: error => errors.push(error) }).view())).toBe('<a>x</a>')
    expect(errors).toEqual([{ island: 'ci', place: 'attributes.href', code: 'url' }])
  })

  it('calls a plugin\'s visitor route with the body\'s values', async () => {
    const data = islandOf([
      el('b', 'button', { type: 'button' }, [text('t', 'Save')], { events: click([{ action: 'callRoute', plugin: 'wishlist', route: '/items', method: 'POST', body: { name: ex('state.name'), page: ex('entry.title') } }]) })
    ], { name: { type: 'text', initial: lit('Rope') } }, { entry: { title: 'Shop', secret: 'x' } })
    const callRoute = vi.fn(async () => null)
    await createIsland(data, { callRoute }).dispatch(0, 'click', { value: '', checked: false })
    expect(callRoute).toHaveBeenCalledWith('wishlist', '/items', { method: 'POST', body: { name: 'Rope', page: 'Shop' } })
    expect(JSON.stringify(data)).not.toContain('secret')
  })

  it('searches the site into a list of search results, repeated like any list; an empty query empties it (C5c)', async () => {
    const data = islandOf([
      el('i', 'input', { type: 'search' }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'query', value: ex('event.value') }] }] }),
      el('b', 'button', { type: 'button' }, [text('s', 'Search')], { events: click([{ action: 'searchSite', query: ex('state.query'), results: 'results' }]) }),
      el('ul', 'ul', {}, [{ id: 'e', type: 'each', source: bound('state.results'), item: 'result', key: ex('result.url'), children: [el('li', 'li', {}, [el('a', 'a', { href: bound('result.url') }, [text('t', bound('result.title'))]), text('x', bound('result.excerpt'))])] } as TreeNode])
    ], { query: { type: 'text', initial: lit('') }, results: { type: 'list', items: 'searchResult', initial: lit([]) } })
    const search = vi.fn(async (query: string) => Array.from({ length: 30 }, (_, at) => ({ title: `${query} ${at}`, url: `/p${at}`, excerpt: 'found <b>' })))
    const island = createIsland(data, { search })
    await island.dispatch(0, 'input', { value: '  rope ', checked: false })
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(search).toHaveBeenCalledWith('rope')
    expect(island.state().results).toHaveLength(20)
    expect(toHtml(island.view())).toContain('<li><a href="/p0">rope 0</a>found &lt;b&gt;</li>')
    await island.dispatch(0, 'input', { value: ' ', checked: false })
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(search).toHaveBeenCalledTimes(1)
    expect(island.state().results).toEqual([])
    // A result that isn't one is refused, as any value that doesn't fit the state.
    const errors: IslandError[] = []
    await createIsland(data, { search: async () => [{ title: 'x', url: '/x' }] as never, onError: error => errors.push(error) }).dispatch(1, 'click', { value: '', checked: false })
    expect(errors).toEqual([])
    const bad = createIsland(data, { search: async () => [{ title: 'x', url: '/x' }] as never, onError: error => errors.push(error) })
    await bad.dispatch(0, 'input', { value: 'x', checked: false })
    await bad.dispatch(1, 'click', { value: '', checked: false })
    expect(errors).toEqual([{ island: 'ci', place: 'searchSite', code: 'type' }])
  })

  it('carries a form\'s destination, status and page to the browser, and refuses one without text state (C5c)', () => {
    const to = '0b4f6a52-6d2c-4f43-9f5e-3d1f9b7d2a11'
    const form = (status: string) => [el('f', 'form', {}, [el('b', 'button', { type: 'submit' }, [text('s', 'Send')])], { events: [{ on: 'submit', actions: [{ action: 'sendForm', to, status }] }] })]
    const data = islandOf(form('status'), { status: { type: 'text', initial: lit('') } }, { pageId: 'page-1' })
    expect(JSON.stringify(data.template)).toContain(JSON.stringify({ action: 'sendForm', to, status: 'status', page: 'page-1' }))
    expect(createIsland(data).answers(0, 'submit')).toEqual({ prevent: true })
    const refused = resolvePage({ tree: tree({ id: 'ci', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(false) } }, children: form('open') } as TreeNode), locale: 'en' })
    expect(refused.issues.map(issue => issue.reason)).toContain('There is no text state open')
  })

  it('asks the page to play an interaction of its own tree, from the element whose action ran (C7)', async () => {
    const data = islandOf([el('b', 'button', { type: 'button' }, [text('t', 'Open')], { events: click([{ action: 'playInteraction', interaction: 'open' }]) })], {}, { treeId: 'page-1' })
    const asked: unknown[] = []
    const from = { closest: () => ({ dispatchEvent: (event: CustomEvent) => asked.push(event.detail) }) } as unknown as Element
    await createIsland(data).dispatch(0, 'click', { value: '', checked: false }, from)
    expect(asked).toEqual([{ interaction: 'open', tree: 'page-1', from }])
  })

  it('runs load events once', async () => {
    const data = islandOf([el('p', 'p', {}, [text('t', bound('state.ready ? \'Ready\' : \'Waiting\''))], { events: [{ on: 'load', actions: [{ action: 'toggleState', state: 'ready' }] }] })], { ready: { type: 'boolean', initial: lit(false) } })
    const island = createIsland(data)
    await island.start()
    await island.start()
    expect(toHtml(island.view())).toBe('<p data-shade-on="0">Ready</p>')
  })

  it('loops over list state with keys, and shows the empty branch', async () => {
    const data = islandOf([
      el('ul', 'ul', {}, [{ id: 'e', type: 'each', source: bound('state.tags'), item: 'tag', index: 'position', key: ex('tag'), children: [el('li', 'li', {}, [text('t', bound('formatNumber(position + 1) + \'. \' + tag'))])], empty: [el('n', 'li', {}, [text('n', 'None')])] } as TreeNode]),
      el('b', 'button', { type: 'button' }, [text('c', 'Clear')], { events: click([{ action: 'setState', state: 'tags', value: ex('slice(state.tags, 0, 0)') }]) })
    ], { tags: { type: 'list', items: 'text', initial: lit(['a', 'b']) } })
    const island = createIsland(data)
    const view = island.view()
    expect(toHtml(view)).toBe('<ul><li>1. a</li><li>2. b</li></ul><button type="button" data-shade-on="0">Clear</button>')
    expect((view[0] as { children: { key?: string }[] }).children.map(child => child.key)).toEqual(['a', 'b'])
    await island.dispatch(0, 'click', { value: '', checked: false })
    expect(toHtml(island.view())).toContain('<ul><li>None</li></ul>')
  })

  it('gives a component in a live loop its live properties, and its slot content the scope around the instance', () => {
    const badge: LibraryComponent = {
      interface: { props: { label: { type: 'text', translatable: false }, tone: { type: 'text', translatable: false } }, slots: { extra: {} } },
      tree: tree(el('s', 'span', {}, [text('l', bound('props.label + \' (\' + props.tone + \')\'')), { id: 'x', type: 'slot', name: 'extra' } as TreeNode]))
    }
    const data = islandOf([{
      id: 'e',
      type: 'each',
      source: bound('state.tags'),
      item: 'tag',
      key: ex('tag'),
      children: [{ id: 'b', type: 'component', component: 'badge', props: { label: bound('upper(tag)'), tone: lit('calm') }, slots: { extra: [text('t', bound('\'/\' + tag'))] } } as TreeNode]
    } as TreeNode], { tags: { type: 'list', items: 'text', initial: lit(['a', 'b']) } }, { components: { badge } })
    expect(toHtml(createIsland(data).view())).toBe('<span>A (calm)/a</span><span>B (calm)/b</span>')
  })

  it('never writes an event handler attribute, even from island data that was tampered with', () => {
    const forged: ClientIslandData = {
      key: 'x',
      locale: 'en',
      state: { to: 'alert(1)' },
      types: { to: { type: 'text' } },
      template: [{
        kind: 'element',
        tag: 'a',
        attributes: { onclick: 'alert(1)', href: '/ok' },
        live: [{ name: 'onmouseover', spec: { kind: 'string' }, value: { live: ex('state.to') } }],
        children: [{ kind: 'text', text: 'x' }]
      }]
    }
    expect(toHtml(createIsland(forged, { onError: () => {} }).view())).toBe('<a href="/ok">x</a>')
  })
})
