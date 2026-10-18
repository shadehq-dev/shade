import { describe, expect, it } from 'vitest'
import type { ComponentInterface, TreeNode } from '@shadecms/tree'
import { RENDER_LIMITS } from './limits'
import { pageHtml } from './page'
import { renderServerIsland, resolvePage, type LibraryComponent, type RenderInput } from './resolve'
import type { ResolvedServerIsland } from './resolved'
import { bound, el, ex, lit, text, tree } from './test-helpers'
import { WIDGETS } from './widgets'

const render = (nodes: TreeNode[], input: Partial<RenderInput> = {}) => resolvePage({ tree: tree(...nodes), locale: 'en', ...input })
const html = (nodes: TreeNode[], input: Partial<RenderInput> = {}) => pageHtml(render(nodes, input))
const codes = (nodes: TreeNode[], input: Partial<RenderInput> = {}) => render(nodes, input).issues.map(issue => issue.code)

const entry = { title: 'Sky <days>', url: 'javascript:alert(1)', link: 'https://example.com/a', products: [{ id: 'p1', name: 'Rope' }, { id: 'p2', name: 'Sail' }], secret: 'never shown', count: 3 }

describe('resolvePage: text and elements', () => {
  it('writes text as text, in the page\'s language with the default as fallback', () => {
    expect(html([el('h', 'h1', {}, [text('t', { en: 'Hello <b>&', nl: 'Hallo' })])])).toBe('<h1>Hello &lt;b&gt;&amp;</h1>')
    expect(html([el('h', 'h1', {}, [text('t', { en: 'Hello', nl: 'Hallo' })])], { locale: 'nl' })).toBe('<h1>Hallo</h1>')
    expect(html([el('h', 'h1', {}, [text('t', { nl: 'Hallo' })])], { locale: 'de', defaultLocale: 'nl' })).toBe('<h1>Hallo</h1>')
  })

  it('evaluates bindings with the interpreter, and shows nothing for one that fails', () => {
    expect(html([el('h', 'h1', {}, [text('t', bound('entry.title'))])], { entry })).toBe('<h1>Sky &lt;days&gt;</h1>')
    expect(html([el('p', 'p', {}, [text('t', bound('upper(entry.title)'))])], { entry })).toBe('<p>SKY &lt;DAYS&gt;</p>')
    const result = render([el('p', 'p', {}, [text('t', bound('entry.count + entry.title'))])], { entry })
    expect(pageHtml(result)).toBe('<p></p>')
    expect(result.issues).toEqual([{ code: 'expression', nodeId: 't', place: 'value', error: 'type' }])
  })

  it('reports failures without the data\'s values', () => {
    const result = render([el('p', 'p', {}, [text('t', bound('entry.secret + 1'))])], { entry })
    expect(JSON.stringify(result.issues)).not.toContain('never shown')
  })

  it('writes attributes checked against their spec, class ids and local styles', () => {
    const out = render([el('a', 'a', { href: '/over', title: { en: 'About "us"' }, target: '_blank' }, [text('t', 'About')], { classes: ['button', 'large'] })], { localStyles: { page: { a: {} } } })
    expect(pageHtml(out)).toBe('<a href="/over" title="About &quot;us&quot;" target="_blank" class="button large" data-shade-style="page:a">About</a>')
    expect(out.classes).toEqual(['button', 'large'])
    expect(out.localStyles).toEqual(['page:a'])
  })

  it('refuses tags and attributes off the allow-lists, also in a tree that skipped the save gate', () => {
    const crafted = [
      { id: 's', type: 'element', tag: 'script', children: [text('t', 'alert(1)')] },
      { id: 'i', type: 'element', tag: 'iframe', attributes: { src: lit('https://evil.example') } },
      { id: 'p', type: 'element', tag: 'p', attributes: { onclick: lit('alert(1)'), style: lit('color:red'), srcdoc: lit('<script>') }, children: [text('t2', 'ok')] }
    ] as TreeNode[]
    const result = render(crafted)
    expect(pageHtml(result)).toBe('<p>ok</p>')
    expect(result.issues.map(issue => [issue.code, issue.place ?? issue.nodeId])).toEqual([['tag', 's'], ['tag', 'i'], ['attribute', 'attributes.onclick'], ['attribute', 'attributes.style'], ['attribute', 'attributes.srcdoc']])
  })
})

describe('resolvePage: URLs (every URL place through the runtime\'s url)', () => {
  it('refuses a bound javascript: href, writing the element without it', () => {
    const result = render([el('a', 'a', { href: bound('entry.url') }, [text('t', 'x')])], { entry })
    expect(pageHtml(result)).toBe('<a>x</a>')
    expect(result.issues).toEqual([{ code: 'expression', nodeId: 'a', place: 'attributes.href', error: 'url' }])
    expect(html([el('a', 'a', { href: bound('entry.link') }, [text('t', 'x')])], { entry })).toBe('<a href="https://example.com/a">x</a>')
  })

  it('refuses script and data URLs written in a stored tree that skipped the save gate', () => {
    for (const href of ['javascript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', 'vbscript:x', '//evil.example']) {
      const result = render([el('a', 'a', { href }, [text('t', 'x')])])
      expect(pageHtml(result), href).toBe('<a>x</a>')
      expect(result.issues[0]?.code, href).toBe('expression')
    }
  })

  it('checks other URL places with their own schemes: media https only, quotations the web', () => {
    expect(html([el('b', 'blockquote', { cite: 'mailto:x@example.com' })])).toBe('<blockquote></blockquote>')
    expect(html([el('v', 'video', { src: 'http://cdn.example/v.mp4' })])).toBe('<video></video>')
    expect(html([el('v', 'video', { src: 'https://cdn.example/v.mp4' })])).toBe('<video src="https://cdn.example/v.mp4"></video>')
  })

  it('resolves media library images and checks their address again', () => {
    const media = (id: string) => id === '11111111-1111-4111-8111-111111111111'
      ? { url: 'https://cms.example/a.jpg', width: 1200, height: 800, alt: 'Sky', variants: [{ url: 'https://cms.example/a-640.webp', width: 640 }, { url: 'javascript:x', width: 1 }] }
      : id === '22222222-2222-4222-8222-222222222222' ? { url: 'javascript:alert(1)' } : undefined
    expect(html([el('i', 'img', { src: { mediaId: '11111111-1111-4111-8111-111111111111' } })], { media }))
      .toBe('<img src="https://cms.example/a.jpg" srcset="https://cms.example/a-640.webp 640w" sizes="100vw" width="1200" height="800" alt="Sky" loading="lazy">')
    expect(html([el('i', 'img', { src: { mediaId: '22222222-2222-4222-8222-222222222222' } })], { media })).toBe('<img>')
    expect(html([el('i', 'img', { src: 'data:image/png;base64,AAAA' })])).toBe('<img>')
    expect(html([el('i', 'img', { src: 'https://evil.example/pixel.gif' })])).toBe('<img>')
  })
})

describe('resolvePage: If and Each', () => {
  it('removes the branch that doesn\'t hold: it is not in the page at all', () => {
    const nodes = [{ id: 'if', type: 'if', condition: bound('entry.count > 5'), then: [el('s', 'p', {}, [text('t', 'Members only: the code is 1234')])], else: [el('o', 'p', {}, [text('u', 'Sign up')])] }] as TreeNode[]
    const out = html(nodes, { entry })
    expect(out).toBe('<p>Sign up</p>')
    expect(out).not.toContain('1234')
    expect(codes([{ ...nodes[0], condition: bound('entry.title') } as TreeNode], { entry })).toEqual(['expression'])
  })

  it('repeats an Each\'s children for each item, with its key and index, and shows empty without items', () => {
    const each = (source: unknown): TreeNode => ({ id: 'e', type: 'each', source, item: 'product', index: 'position', key: ex('product.id'), children: [el('li', 'li', {}, [text('t', bound('product.name'))])], empty: [el('none', 'li', {}, [text('n', 'Nothing yet')])] } as TreeNode)
    expect(html([el('ul', 'ul', {}, [each(bound('entry.products'))])], { entry })).toBe('<ul><li>Rope</li><li>Sail</li></ul>')
    expect(html([el('ul', 'ul', {}, [each(bound('slice(entry.products, 0, 0)'))])], { entry })).toBe('<ul><li>Nothing yet</li></ul>')
    const source = { source: 'collection:posts', parameters: { limit: 2 } }
    const sources = (literal: { source: string }) => literal.source === 'collection:posts' ? [{ id: 'a', name: 'First' }] : undefined
    expect(html([el('ul', 'ul', {}, [each(lit(source))])], { sources })).toBe('<ul><li>First</li></ul>')
    // A source that is gone gives no items.
    expect(html([el('ul', 'ul', {}, [each(lit({ source: 'collection:gone' }))])], { sources })).toBe('<ul><li>Nothing yet</li></ul>')
  })

  it('refuses a loop past its limit rather than rendering part of it', () => {
    const items = Array.from({ length: RENDER_LIMITS.items + 1 }, (_, index) => ({ id: String(index), name: 'x' }))
    const nodes = [{ id: 'e', type: 'each', source: bound('entry.products'), item: 'product', key: ex('product.id'), children: [text('t', bound('product.name'))] }] as TreeNode[]
    const result = render(nodes, { entry: { products: items } })
    expect(result.nodes).toEqual([])
    expect(result.issues.map(issue => issue.code)).toEqual(['too-large'])
  })

  it('stops a render that resolves to too many nodes, and shows none of it', () => {
    const items = Array.from({ length: 900 }, (_, index) => ({ id: String(index) }))
    const inner = { id: 'e2', type: 'each', source: bound('entry.products'), item: 'b', key: ex('b.id'), children: [text('t', 'x')] }
    const nodes = [{ id: 'e', type: 'each', source: bound('entry.products'), item: 'a', key: ex('a.id'), children: [inner] }] as TreeNode[]
    const result = render(nodes, { entry: { products: items } })
    expect(result.nodes).toEqual([])
    expect(result.issues).toEqual([{ code: 'too-large', reason: `The page resolves to more than ${RENDER_LIMITS.nodes} nodes` }])
  })
})

const card: LibraryComponent = {
  interface: {
    props: { title: { type: 'text', required: true }, tone: { type: 'choice', choices: ['plain', 'loud'] }, count: { type: 'number' } },
    slots: { body: {}, footer: {} },
    variants: ['plain', 'raised'],
    root: 'article'
  },
  tree: tree(el('c-root', 'article', {}, [
    el('c-h', 'h2', {}, [text('c-t', bound('props.title'))]),
    { id: 'c-body', type: 'slot', name: 'body' },
    el('c-f', 'footer', {}, [{ id: 'c-footer', type: 'slot', name: 'footer', fallback: [text('c-fb', 'No footer')] }])
  ], { classes: ['card'] })),
  treeId: 'card-tree',
  defaults: { title: { en: 'Untitled' } },
  variants: { raised: { classes: ['card--raised'] }, plain: {} },
  defaultVariant: 'plain'
}

describe('resolvePage: components', () => {
  const instance = (props: Record<string, unknown> = {}, slots: Record<string, TreeNode[]> = {}, extra: Record<string, unknown> = {}): TreeNode => ({ id: 'i1', type: 'component', component: 'card', props, slots, ...extra } as TreeNode)

  it('renders the component\'s tree with its properties, defaults, slots, fallbacks and variant classes', () => {
    const components = { card }
    expect(html([instance({ title: lit({ en: 'Rope' }) }, { body: [el('p', 'p', {}, [text('t', 'Strong')])] })], { components }))
      .toBe('<article class="card"><h2>Rope</h2><p>Strong</p><footer>No footer</footer></article>')
    expect(html([instance({}, {}, { variant: 'raised', classes: ['wide'] })], { components }))
      .toBe('<article class="card card--raised wide"><h2>Untitled</h2><footer>No footer</footer></article>')
  })

  it('reads slot content in the scope it was written in, the loop around the instance included', () => {
    const each = { id: 'e', type: 'each', source: bound('entry.products'), item: 'product', key: ex('product.id'), children: [instance({ title: bound('product.name') }, { body: [text('t', bound('product.id'))] })] }
    expect(html([each as TreeNode], { components: { card }, entry })).toBe('<article class="card"><h2>Rope</h2>p1<footer>No footer</footer></article><article class="card"><h2>Sail</h2>p2<footer>No footer</footer></article>')
  })

  it('refuses a component that places itself, and components nested past the limit', () => {
    const loop: LibraryComponent = { interface: { props: {}, slots: {} }, tree: tree(el('x', 'div', {}, [{ id: 'again', type: 'component', component: 'loop' } as TreeNode])) }
    const result = render([{ id: 'i', type: 'component', component: 'loop' } as TreeNode], { components: { loop } })
    expect(pageHtml(result)).toBe('<div></div>')
    expect(result.issues).toEqual([{ code: 'recursion', nodeId: 'again', instance: 'i', reason: 'loop places itself' }])
    // Two that place each other.
    const a: LibraryComponent = { interface: { props: {}, slots: {} }, tree: tree({ id: 'b', type: 'component', component: 'b' } as TreeNode) }
    const b: LibraryComponent = { interface: { props: {}, slots: {} }, tree: tree({ id: 'a', type: 'component', component: 'a' } as TreeNode) }
    expect(codes([{ id: 'i', type: 'component', component: 'a' } as TreeNode], { components: { a, b } })).toEqual(['recursion'])
    // A chain deeper than the limit.
    const chain: Record<string, LibraryComponent> = {}
    for (let index = 0; index <= RENDER_LIMITS.instances + 1; index++) chain[`c${index}`] = { interface: { props: {}, slots: {} }, tree: tree({ id: `n${index}`, type: 'component', component: `c${index + 1}` } as TreeNode) }
    expect(codes([{ id: 'i', type: 'component', component: 'c0' } as TreeNode], { components: chain })).toEqual(['too-deep'])
  })

  it('refuses unknown components, properties and variants, and literals of the wrong type', () => {
    expect(codes([{ id: 'i', type: 'component', component: 'nope' } as TreeNode], { components: { card } })).toEqual(['component'])
    expect(codes([instance({ colour: lit('red'), count: lit('three') }, {}, { variant: 'huge' })], { components: { card } })).toEqual(['property', 'property', 'property'])
  })

  it('keys local styles of a component\'s nodes by the component\'s tree', () => {
    const result = render([instance()], { components: { card }, localStyles: { 'card-tree': { 'c-h': {} }, 'page': { 'c-h': {} } } })
    expect(result.localStyles).toEqual(['card-tree:c-h'])
  })
})

describe('resolvePage: islands', () => {
  const visitorTree = (): TreeNode[] => [{
    id: 'si',
    type: 'island',
    render: 'server',
    children: [{ id: 'if', type: 'if', condition: bound('visitor.name != null'), then: [el('p', 'p', {}, [text('t', bound('\'Hello \' + visitor.name'))])], else: [el('o', 'p', {}, [text('o', 'Sign in')])] }]
  } as TreeNode]

  it('reads the visitor only inside a server island', () => {
    const result = render([el('p', 'p', {}, [text('t', bound('visitor.name'))])], { visitor: { name: 'Ada' } })
    expect(pageHtml(result)).toBe('<p></p>')
    expect(result.issues).toEqual([{ code: 'expression', nodeId: 't', place: 'value', error: 'unknown-name' }])
  })

  it('renders a server island with the visitor the caller gives', () => {
    expect(html(visitorTree(), { visitor: { name: 'Ada', email: 'ada@example.com' } })).toBe('<shade-island data-shade-island="si"><p>Hello Ada</p></shade-island>')
    expect(html(visitorTree(), { visitor: null })).toBe('<shade-island data-shade-island="si"><p>Sign in</p></shade-island>')
    // Without one, for nobody: never a payload that a framework's page data would send to the browser.
    const result = render(visitorTree())
    expect(pageHtml(result)).toBe('<shade-island data-shade-island="si"><p>Sign in</p></shade-island>')
    expect(JSON.stringify(result)).not.toContain('Hello')
  })

  it('defers a server island when asked, and renders its payload per request with only the fields it reads', () => {
    const result = render(visitorTree(), { serverIslands: 'defer' })
    expect(pageHtml(result)).toBe('<shade-island data-shade-island="si"></shade-island>')
    const island = result.nodes[0] as ResolvedServerIsland
    expect(island.payload?.visitorFields).toEqual(['name'])
    expect(pageHtml({ nodes: renderServerIsland(island.payload!, { visitor: { name: 'Ada', email: 'ada@example.com' } }).nodes })).toBe('<p>Hello Ada</p>')
    expect(pageHtml({ nodes: renderServerIsland(island.payload!, { visitor: null }).nodes })).toBe('<p>Sign in</p>')
    expect(JSON.stringify(island.payload)).not.toContain('ada@example.com')
  })

  const counter = (children: TreeNode[], state: Record<string, unknown> = { count: { type: 'number', initial: lit(0) } }): TreeNode => ({ id: 'ci', type: 'island', render: 'client', state, children } as TreeNode)

  it('renders a client island with its first state, and gives the browser only the fields its live expressions read', () => {
    const button = el('b', 'button', { type: 'button' }, [text('t', bound('entry.title + \': \' + formatNumber(state.count)'))], { events: [{ on: 'click', actions: [{ action: 'setState', state: 'count', value: ex('state.count + entry.count') }] }] })
    const result = render([counter([button, el('p', 'p', {}, [text('s', bound('entry.title'))])])], { entry })
    expect(pageHtml(result)).toBe('<shade-island data-shade-island="ci"><button type="button" data-shade-on="0">Sky &lt;days&gt;: 0</button><p>Sky &lt;days&gt;</p></shade-island>')
    const data = JSON.stringify(result.islands)
    expect(data).not.toContain('never shown')
    expect(data).not.toContain('Rope')
    expect(result.islands[0]?.state).toEqual({ count: 0 })
  })

  it('never gives a client island the visitor', () => {
    const result = render([counter([el('p', 'p', {}, [text('t', bound('visitor.name'))])])], { visitor: { name: 'Ada' } })
    expect(pageHtml(result)).toBe('<shade-island data-shade-island="ci"><p></p></shade-island>')
    expect(JSON.stringify(result.islands)).not.toContain('Ada')
  })

  it('refuses events outside client islands, islands in islands, and state that doesn\'t fit', () => {
    expect(codes([el('b', 'button', {}, [], { events: [{ on: 'click', actions: [{ action: 'toggleState', state: 'open' }] }] })])).toEqual(['event'])
    expect(codes([counter([{ id: 'in', type: 'island', render: 'server', children: [] } as TreeNode])])).toEqual(['island'])
    expect(codes([counter([], { count: { type: 'number', initial: lit('three') } })])).toEqual(['state'])
    expect(codes([counter([el('d', 'div', {}, [], { events: [{ on: 'click', actions: [{ action: 'toggleState', state: 'count' }] }] })])])).toEqual(['event'])
  })

  it('refuses a load event that would act in the visitor\'s name', () => {
    const load = (action: Record<string, unknown>) => counter([el('p', 'p', {}, [], { events: [{ on: 'load', actions: [action as never] }] })], { open: { type: 'boolean', initial: lit(false) } })
    expect(codes([load({ action: 'navigate', to: lit('/elsewhere') })])).toEqual(['event'])
    expect(codes([load({ action: 'callRoute', plugin: 'wishlist', route: '/items', method: 'POST' })])).toEqual(['event'])
    expect(codes([load({ action: 'toggleState', state: 'open' })])).toEqual([])
  })
})

describe('resolvePage: embeds, edit mode and limits', () => {
  it('sanitises embeds into elements', () => {
    expect(html([{ id: 'e', type: 'embed', html: '<p class="note">Map<b>!</b></p><iframe src="https://maps.example"></iframe>' } as TreeNode])).toBe('<p class="note">Map<b>!</b></p>')
    // What the tree's first check refuses is refused again.
    expect(codes([{ id: 'e', type: 'embed', html: '<p onclick="x()">x</p>' } as TreeNode])).toEqual(['structure'])
  })

  it('marks every element with its node and instances in edit mode, and changes nothing else', () => {
    const nodes = [el('s', 'section', {}, [el('h', 'h1', {}, [text('t', 'Hi')]), { id: 'i1', type: 'component', component: 'card' } as TreeNode])]
    const plain = html(nodes, { components: { card } })
    const edit = html(nodes, { components: { card }, edit: true })
    expect(edit).toBe('<section data-shade-node="s"><h1 data-shade-node="h">Hi</h1><article class="card" data-shade-node="c-root" data-shade-instance="i1"><h2 data-shade-node="c-h" data-shade-instance="i1">Untitled</h2><footer data-shade-node="c-f" data-shade-instance="i1">No footer</footer></article></section>')
    expect(edit.replace(/ data-shade-(node|instance)="[^"]*"/g, '')).toBe(plain)
  })

  it('refuses a tree that is not a node tree', () => {
    expect(resolvePage({ tree: { version: 2, nodes: [{ id: 'x', type: 'element', tag: 'p', bogus: 1 }] }, locale: 'en' }).issues[0]?.code).toBe('structure')
    expect(resolvePage({ tree: { version: 99, nodes: [] }, locale: 'en' }).issues[0]?.code).toBe('structure')
    expect(resolvePage({ tree: JSON.parse('{"version":2,"nodes":[],"__proto__":{"x":1}}'), locale: 'en' }).issues[0]?.code).toBe('structure')
  })
})

describe('resolvePage: widgets', () => {
  const widget = (id: string, component: string, props: Record<string, unknown> = {}, slots: Record<string, TreeNode[]> = {}): TreeNode => ({ id, type: 'component', component, props, slots } as TreeNode)

  it('gives the tree\'s checks the widgets\' interfaces', () => {
    const interfaces: ComponentInterface[] = Object.values(WIDGETS)
    expect(interfaces.length).toBe(7)
  })

  it('renders a disclosure and an exclusive accordion as details and summary', () => {
    expect(html([widget('d', 'shade:disclosure', { summary: lit({ en: 'More' }) }, { content: [el('p', 'p', {}, [text('t', 'Inside')])] })]))
      .toBe('<details class="shade-disclosure"><summary class="shade-disclosure__summary">More</summary><div class="shade-disclosure__content"><p>Inside</p></div></details>')
    const items = [widget('a', 'shade:disclosure', { summary: lit({ en: 'A' }), open: lit(true) }), widget('b', 'shade:disclosure', { summary: lit({ en: 'B' }) })]
    expect(html([widget('acc', 'shade:accordion', { exclusive: lit(true) }, { items })]))
      .toBe('<div class="shade-accordion"><details class="shade-disclosure" name="shade-1" open><summary class="shade-disclosure__summary">A</summary><div class="shade-disclosure__content"></div></details><details class="shade-disclosure" name="shade-1"><summary class="shade-disclosure__summary">B</summary><div class="shade-disclosure__content"></div></details></div>')
  })

  it('renders tabs with their roles, states and relations', () => {
    const tabs = [widget('t1', 'shade:tab', { label: lit({ en: 'One' }) }, { content: [text('c1', 'First')] }), widget('t2', 'shade:tab', { label: lit({ en: 'Two' }) }, { content: [text('c2', 'Second')] })]
    expect(html([widget('tabs', 'shade:tabs', { label: lit({ en: 'Pick' }) }, { tabs })])).toBe(
      '<shade-tabs class="shade-tabs"><div role="tablist" class="shade-tabs__list" aria-label="Pick">'
      + '<button type="button" role="tab" id="shade-1-tab-1" class="shade-tabs__tab" aria-controls="shade-1-panel-1" aria-selected="true" tabindex="0">One</button>'
      + '<button type="button" role="tab" id="shade-1-tab-2" class="shade-tabs__tab" aria-controls="shade-1-panel-2" aria-selected="false" tabindex="-1">Two</button></div>'
      + '<div role="tabpanel" id="shade-1-panel-1" class="shade-tabs__panel" aria-labelledby="shade-1-tab-1" tabindex="0">First</div>'
      + '<div role="tabpanel" id="shade-1-panel-2" class="shade-tabs__panel" aria-labelledby="shade-1-tab-2" tabindex="0" hidden>Second</div></shade-tabs>'
    )
    // A tab outside tabs is refused.
    expect(codes([tabs[0]!])).toEqual(['widget'])
  })

  it('renders a dialog and a menu, refusing a menu item whose link is not allowed', () => {
    expect(html([widget('d', 'shade:dialog', { label: lit({ en: 'Open' }), title: lit({ en: 'Terms' }) }, { content: [text('c', 'Read')] })]))
      .toBe('<shade-dialog class="shade-dialog"><button type="button" class="shade-dialog__open" aria-haspopup="dialog" aria-controls="shade-1">Open</button><dialog id="shade-1" class="shade-dialog__dialog" aria-labelledby="shade-1-title"><div class="shade-dialog__header"><h2 id="shade-1-title" class="shade-dialog__title">Terms</h2><button type="button" class="shade-dialog__close">Close</button></div><div class="shade-dialog__body">Read</div></dialog></shade-dialog>')
    const items = [widget('m1', 'shade:menu-item', { label: lit({ en: 'Docs' }), link: lit({ kind: 'url', url: 'https://example.com/docs', newTab: true }) })]
    expect(html([widget('m', 'shade:menu', { label: lit({ en: 'More' }) }, { items })]))
      .toBe('<shade-menu class="shade-menu"><button type="button" id="shade-1-button" class="shade-menu__button" aria-haspopup="menu" aria-expanded="false" aria-controls="shade-1-menu">More</button><ul role="menu" id="shade-1-menu" class="shade-menu__list" aria-labelledby="shade-1-button" hidden><li role="none"><a role="menuitem" class="shade-menu__item" href="https://example.com/docs" tabindex="-1" target="_blank" rel="noopener noreferrer">Docs</a></li></ul></shade-menu>')
    const bad = [widget('m1', 'shade:menu-item', { label: lit({ en: 'X' }), link: lit({ kind: 'url', url: 'javascript:alert(1)' }) })]
    expect(codes([widget('m', 'shade:menu', { label: lit({ en: 'More' }) }, { items: bad })])).toEqual(['property', 'widget'])
  })
})
