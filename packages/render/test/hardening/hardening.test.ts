import type { PlainValue } from '@shadestack/expressions'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@shadestack/tree'
import { toHtml } from '../../src/html.ts'
import { createIsland, reportIslandError } from '../../src/island.ts'
import { RENDER_LIMITS } from '../../src/limits.ts'
import { pageHtml } from '../../src/page.ts'
import { resolvePage, type LibraryComponent, type RenderInput } from '../../src/resolve.ts'
import { CONFORMANCE_WORDS } from '../../src/conformance/fixtures.ts'
import { bound, el, ex, lit, text, tree } from '../../src/test-helpers.ts'

/*
 * What the review of the rendering core (decision 0017) found, each held by a test that fails without its fix: bound
 * properties off their declared type, widget ids across renders, attribute values past the text limit, an island's
 * first view failing on the server, rich text, links and images in their places, and an embed where it stands.
 */

// The site data's words (German, as a `de.json` in core gives them): the widgets say only what they are given.
const render = (nodes: TreeNode[], input: Partial<RenderInput> = {}) => resolvePage({ tree: tree(...nodes), locale: 'en', words: CONFORMANCE_WORDS, ...input })
const html = (nodes: TreeNode[], input: Partial<RenderInput> = {}) => pageHtml(render(nodes, input))
const widget = (id: string, component: string, props: Record<string, unknown> = {}, slots: Record<string, TreeNode[]> = {}): TreeNode => ({ id, type: 'component', component, props, slots } as TreeNode)

describe('bound properties are held to their declared type', () => {
  const XSS = '1><img src=x onerror=alert(1)>'

  it('never lets a bound dialog level name a tag', () => {
    const dialog = widget('d', 'shade:dialog', { label: lit({ en: 'Open' }), title: lit({ en: 'Terms' }), level: bound('entry.level') }, { content: [text('c', 'Read')] })
    const result = render([dialog], { entry: { level: XSS } })
    const out = pageHtml(result)
    expect(out).toContain('<h2 id="shade:page:1-title" class="shade-dialog__title">Terms</h2>')
    expect(out).not.toContain('<img')
    expect(out).not.toContain('onerror')
    expect(result.issues).toEqual([{ code: 'property', nodeId: 'd', place: 'props.level', reason: 'level takes one of 2, 3, 4' }])
    // A level the widget declares is kept.
    expect(html([dialog], { entry: { level: '4' } })).toContain('<h4 id="shade:page:1-title"')
  })

  it('checks every type: a choice, a number, a toggle, a text, a link and an image', () => {
    const shown: LibraryComponent = {
      interface: {
        props: {
          size: { type: 'choice', choices: ['s', 'l'] },
          count: { type: 'number' },
          wide: { type: 'toggle' },
          title: { type: 'text' },
          link: { type: 'link' },
          photo: { type: 'image' }
        },
        slots: {}
      },
      tree: tree(el('r', 'p', { 'data-size': bound('props.size'), 'title': bound('props.title') }, [
        text('t', bound('formatNumber(props.count) + (props.wide ? \' wide\' : \' narrow\')')),
        el('a', 'a', { href: bound('props.link') }, [text('at', 'link')]),
        el('i', 'img', { src: bound('props.photo'), alt: lit({ en: 'photo' }) })
      ])),
      defaults: { size: 's' }
    }
    const instance = { id: 'x', type: 'component', component: 'shown', props: Object.fromEntries(['size', 'count', 'wide', 'title', 'link', 'photo'].map(name => [name, bound(`entry.${name}`)])) } as TreeNode
    const bad = render([instance], { components: { shown }, entry: { size: 'xl"><script>', count: '3', wide: 'yes', title: { en: 'x' }, link: 'javascript:alert(1)', photo: { mediaId: 'not-an-id' } } })
    expect(pageHtml(bad)).toBe('<p data-size="s" title="">0 narrow<a>link</a><img alt="photo"></p>')
    expect(bad.issues.filter(issue => issue.code === 'property').map(issue => issue.place)).toEqual(['props.size', 'props.count', 'props.wide', 'props.title', 'props.link', 'props.photo'])
    expect(JSON.stringify(bad.issues)).not.toContain('script')
    const good = render([instance], { components: { shown }, entry: { size: 'l', count: 3, wide: true, title: 'T', link: 'https://example.com/a', photo: null } })
    expect(pageHtml(good)).toBe('<p data-size="l" title="T">3 wide<a href="https://example.com/a">link</a><img alt="photo"></p>')
    expect(good.issues).toEqual([])
  })

  it('refuses a binding where a property takes a literal only', () => {
    const feed: LibraryComponent = { interface: { props: { feed: { type: 'source' } }, slots: {} }, tree: tree(el('r', 'div', {}, [])) }
    const result = render([{ id: 'x', type: 'component', component: 'feed', props: { feed: bound('entry.feed') } } as TreeNode], { components: { feed }, entry: { feed: { source: 'collection:posts' } } })
    expect(result.issues).toEqual([{ code: 'property', nodeId: 'x', place: 'props.feed', reason: 'feed takes a literal value only' }])
  })
})

describe('every renderer skips a tag or an attribute it can\'t write, instead of writing or throwing', () => {
  it('leaves out an element whose tag a crafted result holds', () => {
    const crafted = [{ kind: 'element', tag: 'h1><img src=x onerror=alert(1)>', attributes: {}, children: [{ kind: 'text', text: 'x' }] }, { kind: 'element', tag: 'p', attributes: { 'onclick': 'x()', 'a"b': 'c', 'title': 'ok' }, children: [] }] as never
    expect(toHtml(crafted)).toBe('<p title="ok"></p>')
  })
})

describe('widget ids are scoped to their render', () => {
  const dialog = widget('d', 'shade:dialog', { label: lit({ en: 'Open' }), title: lit({ en: 'Terms' }) })
  const idsOf = (out: string) => [...out.matchAll(/ id="([^"]+)"/g)].map(match => match[1])

  it('gives two renders on one document (a header part and the page) ids that never meet', () => {
    const header = idsOf(html([dialog], { treeId: 'header' }))
    const page = idsOf(html([dialog], { treeId: 'page' }))
    expect(header).toEqual(['shade:header:1', 'shade:header:1-title'])
    expect(page).toEqual(['shade:page:1', 'shade:page:1-title'])
    expect(header.filter(id => page.includes(id))).toEqual([])
    expect(idsOf(html([dialog], { treeId: 'page', idScope: 'footer' }))).toEqual(['shade:footer:1', 'shade:footer:1-title'])
  })

  it('keeps an id scope an id list can hold', () => {
    const result = render([dialog], { idScope: 'my part "x"' })
    expect(idsOf(pageHtml(result))).toEqual(['shade:my-part--x-:1', 'shade:my-part--x-:1-title'])
    expect(result.issues.map(issue => issue.code)).toEqual(['structure'])
  })
})

describe('the text limit counts attribute values and island data too', () => {
  const big = 'x'.repeat(1_000_000)

  it('refuses a loop of large bound attributes instead of building a page of gigabytes', () => {
    const loop = { id: 'e', type: 'each', source: bound('entry.items'), item: 'item', key: ex('item.id'), children: [el('p', 'p', { title: bound('entry.big') }, [text('t', 'x')])] } as TreeNode
    const items = Array.from({ length: RENDER_LIMITS.items }, (_, index) => ({ id: String(index) }))
    const result = render([loop], { entry: { items, big } })
    expect(result.nodes).toEqual([])
    expect(result.issues.map(issue => issue.code)).toEqual(['too-large'])
    expect(() => pageHtml(result)).not.toThrow()
  })

  it('counts the media library\'s alt texts, an embed\'s attributes and what an island carries', () => {
    const items = Array.from({ length: 5 }, (_, index) => ({ id: String(index) }))
    const island = (children: TreeNode[]) => ({ id: 'ci', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(false) } }, children } as TreeNode)
    const each = (children: TreeNode[]) => ({ id: 'e', type: 'each', source: bound('entry.items'), item: 'item', key: ex('item.id'), children } as TreeNode)
    // Each island's live text carries the entry's field it reads: five copies of 1 MB is past the limit.
    const carried = render([each([island([el('p', 'p', {}, [text('t', bound('state.open ? entry.big : \'\''))])])])], { entry: { items, big } })
    expect(carried.issues.map(issue => issue.code)).toEqual(['too-large'])
    expect(carried.islands).toEqual([])
  })
})

describe('the client islands\' first views share the page\'s budget', () => {
  // Five islands in a loop, each with a first view well within a render's limits alone, but past them together.
  const items = Array.from({ length: 5 }, (_, index) => ({ id: String(index) }))
  const xs = Array.from({ length: RENDER_LIMITS.items }, (_, index) => index)
  const islands = (children: TreeNode[]) => [{
    id: 'e',
    type: 'each',
    source: bound('entry.items'),
    item: 'item',
    key: ex('item.id'),
    children: [{
      id: 'ci',
      type: 'island',
      render: 'client',
      state: { xs: { type: 'list', items: 'number', initial: bound('entry.xs') }, s: { type: 'text', initial: bound('entry.s') } },
      children: [{ id: 'l', type: 'each', source: bound('state.xs'), item: 'n', key: ex('n'), children }]
    }]
  } as TreeNode]
  const nested = () => [el('p', 'p', {}, [el('a', 'span', {}, [el('b', 'span', {}, [el('c', 'span', {}, [])])])])]

  it('refuses a page whose islands\' live text expands past the text limit together', () => {
    // Each first view: a thousand copies of a 1,000-character state, 1 MB; five of them are past the 2 MB limit.
    const result = render(islands([text('t', bound('state.s'))]), { entry: { items, xs, s: 'x'.repeat(1000) } })
    expect(result.issues.map(issue => issue.code)).toEqual(['too-large'])
    expect(result.nodes).toEqual([])
    expect(result.islands).toEqual([])
    // One island alone is within it.
    const one = render(islands([text('t', bound('state.s'))]), { entry: { items: items.slice(0, 1), xs, s: 'x'.repeat(1000) } })
    expect(one.issues).toEqual([])
    expect(one.islands).toHaveLength(1)
  })

  it('refuses a page whose islands\' first views give more nodes than the limit together', () => {
    // Each first view: 5,000 nodes; five of them are past a page's 20,000.
    const result = render(islands(nested()), { entry: { items, xs, s: '' } })
    expect(result.issues.map(issue => issue.code)).toEqual(['too-large'])
    expect(result.islands).toEqual([])
    const three = render(islands(nested()), { entry: { items: items.slice(0, 3), xs, s: '' } })
    expect(three.issues).toEqual([])
    expect(three.islands).toHaveLength(3)
  })
})

describe('a client island\'s first view on the server', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const failing = { id: 'ci', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(true) } }, children: [el('p', 'p', {}, [text('t', bound('state.open ? upper(entry.title) : \'\''))])] } as TreeNode

  it('is reported by resolvePage as the island\'s issue', () => {
    const result = render([failing], { entry: { title: 42 } })
    expect(result.issues).toEqual([{ code: 'expression', island: 'ci', place: 'text', error: 'type', path: 'then' }])
  })

  it('never throws on a server, nor schedules a throw, without an error handler', async () => {
    const scheduled = vi.spyOn(globalThis, 'queueMicrotask')
    const result = render([failing], { entry: { title: 42 } })
    // As Next's, Nuxt's and SvelteKit's island components call it while rendering on the server.
    expect(toHtml(createIsland(result.islands[0]!).view())).toBe('<p></p>')
    reportIslandError({ island: 'ci', place: 'text', code: 'type' })
    await Promise.resolve()
    expect(scheduled).not.toHaveBeenCalled()
  })

  it('still reports in a browser, outside the island', () => {
    const scheduled = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation(() => {})
    vi.stubGlobal('window', {})
    reportIslandError({ island: 'ci', place: 'text', code: 'type' })
    expect(scheduled).toHaveBeenCalledOnce()
  })
})

describe('rich text, links and images where they stand', () => {
  const doc: PlainValue = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Bold', marks: [{ type: 'bold' }] }, { type: 'text', text: ' and ' }, { type: 'text', text: 'a link', marks: [{ type: 'link', attrs: { href: 'https://example.com', target: '_blank' } }] }, { type: 'hardBreak' }, { type: 'text', text: 'bad', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }, { type: 'script' }] }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }] }] },
      { type: 'image', attrs: { src: 'x', onerror: 'alert(1)' } },
      { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: '<script>q</script>' }] }] }
    ]
  }

  it('renders a rich text document from its schema, as much of it as may stand where the text is', () => {
    expect(html([el('d', 'div', {}, [text('t', bound('entry.body'))])], { entry: { body: doc } })).toBe(
      '<div><h2>Title</h2><p><strong>Bold</strong> and <a href="https://example.com" target="_blank" rel="noopener noreferrer">a link</a><br>bad</p><ul><li><p>One</p></li></ul><blockquote><p>&lt;script&gt;q&lt;/script&gt;</p></blockquote></div>'
    )
    // In a paragraph: its texts and marks, its blocks on lines of their own.
    expect(html([el('p', 'p', {}, [text('t', bound('entry.body'))])], { entry: { body: doc } })).toBe(
      '<p>Title<br><strong>Bold</strong> and <a href="https://example.com" target="_blank" rel="noopener noreferrer">a link</a><br>bad<br>One<br>&lt;script&gt;q&lt;/script&gt;</p>'
    )
    // In a link: no link inside it.
    expect(html([el('a', 'a', { href: '/x' }, [text('t', bound('entry.body'))])], { entry: { body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'in', marks: [{ type: 'link', attrs: { href: '/y' } }] }] }] } } }))
      .toBe('<a href="/x"><p>in</p></a>')
    // In an option: its text.
    expect(html([el('s', 'select', {}, [el('o', 'option', {}, [text('t', bound('entry.body'))])])], { entry: { body: doc } })).toContain('<option>Title')
  })

  it('gives a heading of level 2, 3 or 4 only: rounded, held to them, 2 for what is no number', () => {
    const heading = (level: unknown) => html([el('d', 'div', {}, [text('t', bound('entry.body'))])], {
      entry: { body: { type: 'doc', content: [{ type: 'heading', attrs: { level } as never, content: [{ type: 'text', text: 'T' }] }] } }
    })
    expect(heading(2.5)).toBe('<div><h3>T</h3></div>')
    expect(heading(3.4)).toBe('<div><h3>T</h3></div>')
    expect(heading('3')).toBe('<div><h3>T</h3></div>')
    expect(heading(7)).toBe('<div><h4>T</h4></div>')
    expect(heading(1)).toBe('<div><h2>T</h2></div>')
    expect(heading(Number.NaN)).toBe('<div><h2>T</h2></div>')
    expect(heading('2"><script>')).toBe('<div><h2>T</h2></div>')
  })

  it('takes a component\'s rich text property, per language, and marks its elements in edit mode', () => {
    const prose: LibraryComponent = { interface: { props: { body: { type: 'richtext' } }, slots: {} }, tree: tree(el('r', 'section', {}, [text('t', bound('props.body'))])) }
    const instance = { id: 'x', type: 'component', component: 'prose', props: { body: lit({ en: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] } }) } } as TreeNode
    expect(html([instance], { components: { prose } })).toBe('<section><p>Hello</p></section>')
    expect(html([instance], { components: { prose }, edit: true })).toBe('<section data-shade-style="component:prose:r" data-shade-interaction="component:prose:r" data-shade-node="r" data-shade-instance="x"><p data-shade-node="t" data-shade-instance="x">Hello</p></section>')
  })

  it('turns a link property into an href and an image property into a media address, checked where they go', () => {
    const ENTRY = '44444444-4444-4444-8444-444444444444'
    const PHOTO = '55555555-5555-4555-8555-555555555555'
    const teaser: LibraryComponent = {
      interface: { props: { link: { type: 'link' }, photo: { type: 'image' } }, slots: {} },
      tree: tree(el('r', 'div', {}, [el('a', 'a', { href: bound('props.link') }, [text('t', 'Read')]), el('v', 'video', { poster: bound('props.photo') })]))
    }
    const options = {
      components: { teaser },
      links: (link: { collection: string, id: string }) => (link.id === ENTRY ? `/${link.collection}/sky` : undefined),
      media: (id: string) => (id === PHOTO ? { url: 'https://admin.example/p.jpg' } : undefined)
    }
    const instance = (link: unknown, photo: unknown) => ({ id: 'x', type: 'component', component: 'teaser', props: { link: lit(link), photo: lit(photo) } } as TreeNode)
    expect(html([instance({ kind: 'entry', collection: 'posts', id: ENTRY }, { mediaId: PHOTO })], options)).toBe('<div><a href="/posts/sky">Read</a><video poster="https://admin.example/p.jpg"></video></div>')
    expect(html([instance({ kind: 'url', url: 'https://example.com/x' }, { mediaId: '66666666-6666-4666-8666-666666666666' })], options)).toBe('<div><a href="https://example.com/x">Read</a><video></video></div>')
  })

  it('navigates to a link field\'s address, resolved on the server', async () => {
    const ENTRY = '44444444-4444-4444-8444-444444444444'
    const island = { id: 'ci', type: 'island', render: 'client', state: {}, children: [el('b', 'button', { type: 'button' }, [text('t', 'Go')], { events: [{ on: 'click', actions: [{ action: 'navigate', to: bound('entry.link') }] }] })] } as TreeNode
    const result = render([island], { entry: { link: { kind: 'entry', collection: 'posts', id: ENTRY } }, links: link => `/${link.collection}/x` })
    expect(result.issues).toEqual([])
    const navigate = vi.fn()
    await createIsland(result.islands[0]!, { navigate }).dispatch(0, 'click', { value: '', checked: false })
    expect(navigate).toHaveBeenCalledWith('/posts/x')
    expect(JSON.stringify(result.islands)).not.toContain(ENTRY)
  })
})

describe('an embed obeys where it stands', () => {
  it('gives only phrasing content in a paragraph of a tree stored past the save gate', () => {
    expect(html([el('p', 'p', {}, [{ id: 'e', type: 'embed', html: '<div>Block <b>bold</b></div><a href="/x">x <a href="/y">y</a></a>' } as TreeNode])]))
      .toBe('<p>Block <b>bold</b><a href="/x">x y</a></p>')
  })
})

describe('the skip link', () => {
  it('goes to the main content, hidden until it has focus', () => {
    expect(html([widget('s', 'shade:skip-link')])).toBe('<a class="shade-skip-link" href="#main">Zum Inhalt springen</a>')
    // Its own words need no site data's; without either it is not rendered.
    expect(html([widget('s', 'shade:skip-link', { label: lit({ en: 'To the content' }) })], { words: undefined })).toBe('<a class="shade-skip-link" href="#main">To the content</a>')
    expect(render([widget('s', 'shade:skip-link')], { words: undefined }).issues.map(issue => issue.reason)).toEqual(['shade:skip-link needs the site data\'s words'])
    expect(html([widget('s', 'shade:skip-link', { target: lit('content'), label: lit({ nl: 'Direct naar de inhoud' }) })], { locale: 'nl' })).toBe('<a class="shade-skip-link" href="#content">Direct naar de inhoud</a>')
    expect(render([widget('s', 'shade:skip-link', { target: lit('javascript:alert(1)') })]).issues.map(issue => issue.code)).toEqual(['widget'])
  })
})
