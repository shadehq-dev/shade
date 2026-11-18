import { describe, expect, it } from 'vitest'
import type { ComponentInterface, ComponentLookup } from '../src/components.ts'
import type { Scope } from '../src/expression.ts'
import { attributeSpec, isBoundNameAllowed, isDomPropertyName } from '../src/html.ts'
import { placeInside, TOP } from '../src/nesting.ts'
import type { TreeNode } from '../src/nodes.ts'
import { bound, el, ex, lit, pathChecker, text, tree } from './testing/helpers.ts'
import { validateTree, type IssueCode, type ValidateTreeOptions } from '../src/validate.ts'

// The rules added with B1's review: islands where only some tags may stand, tables, description lists, summaries,
// DOM clobbering, media URLs, Object.prototype names, data sources, locks and embeds.

function codes(nodes: TreeNode[], options: ValidateTreeOptions = {}): IssueCode[] {
  const result = validateTree(tree(...nodes), options)
  return result.ok ? [] : result.issues.map(issue => issue.code)
}

const island = (render: 'server' | 'client', children: TreeNode[] = []): TreeNode => ({ id: `island-${render}`, type: 'island', render, children })
const MEDIA_ID = '0b9e7c1e-3f6a-4f0e-9a43-2f5d1c9b7a10'

describe('islands stand only where any element may', () => {
  it('refuses an island in a list, a table, a row, a select, an option or a textarea', () => {
    expect(codes([el('ul', {}, [island('client')])])).toEqual(['nesting'])
    expect(codes([el('ol', {}, [island('server')])])).toEqual(['nesting'])
    expect(codes([el('table', {}, [island('client')])])).toEqual(['nesting'])
    expect(codes([el('table', {}, [el('tbody', {}, [el('tr', {}, [island('client')])])])])).toEqual(['nesting'])
    expect(codes([el('select', {}, [island('client')])])).toEqual(['nesting'])
    expect(codes([el('select', {}, [el('option', {}, [island('client')])])])).toEqual(['nesting'])
    expect(codes([el('textarea', {}, [island('client')])])).toEqual(['nesting'])
  })

  it('still allows one inside a list item, a cell or a paragraph, and an If in a list', () => {
    expect(codes([el('ul', {}, [el('li', {}, [island('client')])])])).toEqual([])
    expect(codes([el('p', {}, [island('client', [text('x')])])])).toEqual([])
    expect(codes([el('ul', {}, [{ id: 'if', type: 'if', condition: lit(true), then: [el('li')] }])])).toEqual([])
  })
})

describe('tables, description lists and summaries', () => {
  it('refuses a row directly in a table: rows stand in thead, tbody or tfoot', () => {
    expect(codes([el('table', {}, [el('tr', {}, [el('td')])])])).toEqual(['nesting'])
    for (const group of ['thead', 'tbody', 'tfoot']) expect(codes([el('table', {}, [el(group, {}, [el('tr', {}, [el('td')])])])]), group).toEqual([])
  })

  it('allows a dt or dd in a div only when the div stands directly in a dl', () => {
    expect(codes([el('dl', {}, [el('div', {}, [el('dt', {}, [text('Term')]), el('dd', {}, [text('Description')])])])])).toEqual([])
    expect(codes([el('dl', {}, [el('dt'), el('dd')])])).toEqual([])
    expect(codes([el('section', {}, [el('div', {}, [el('dt')])])])).toEqual(['nesting'])
    expect(codes([el('div', {}, [el('dd')])])).toEqual(['nesting'])
    expect(codes([el('dl', {}, [el('div', {}, [el('div', {}, [el('dd')])])])])).toEqual(['nesting'])
  })

  it('refuses interactive content in a summary', () => {
    const details = (summary: TreeNode[]) => el('details', {}, [el('summary', {}, summary)])
    expect(codes([details([text('More')])])).toEqual([])
    expect(codes([details([el('a', { href: '/x' }, [text('x')])])])).toEqual(['interactive'])
    expect(codes([details([el('button', {}, [text('x')])])])).toEqual(['interactive'])
    expect(codes([details([el('span', { tabindex: 0 })])])).toEqual(['interactive'])
  })
})

describe('DOM clobbering', () => {
  it('refuses ids that are properties of the document, a form or the window', () => {
    for (const id of ['location', 'cookie', 'domain', 'forms', 'submit', 'action', 'elements', 'length', 'children', 'attributes', 'opener', 'constructor']) {
      expect(isDomPropertyName(id), id).toBe(true)
      expect(codes([el('div', { id })]), id).toEqual(['attribute-value'])
    }
    expect(codes([el('div', { id: 'intro' })])).toEqual([])
    expect(codes([el('div', { id: 'top' })])).toEqual([])
    expect(codes([el('label', { for: 'cookie' })])).toEqual(['attribute-value'])
  })

  it('refuses form and control names that are such properties, and takes a bound name only on a control', () => {
    for (const name of ['submit', 'action', 'method', 'target', 'elements', 'length', 'reset', 'name', 'cookie', 'location']) {
      expect(codes([el('form', {}, [el('input', { name })])]), `input ${name}`).toEqual(['attribute-value'])
    }
    expect(codes([el('form', { name: 'forms' })])).toEqual(['attribute-value'])
    expect(codes([el('form', {}, [el('button', { name: 'submit' }, [text('Send')])])])).toEqual(['attribute-value'])
    expect(codes([el('form', {}, [el('textarea', { name: 'action' })])])).toEqual(['attribute-value'])
    expect(codes([el('form', {}, [el('select', { name: 'children' })])])).toEqual(['attribute-value'])
    expect(codes([el('form', {}, [el('input', { name: 'email' }), el('input', { name: 'full-name' })])])).toEqual([])
    expect(codes([el('form', {}, [el('input', { name: 'has space' })])])).toEqual(['attribute-value'])
    // A control's name may be bound (a form drawn from data, the forms plugin's Form starter): the renderer checks what
    // it gives (render's attributes.ts); a form's, a fieldset's or an output's name stays literal.
    expect(codes([el('form', {}, [el('input', { name: bound('entry.field') }), el('select', { name: bound('entry.field') }), el('textarea', { name: bound('entry.field') })])], { expressions: pathChecker() })).toEqual([])
    expect(codes([el('form', { name: bound('entry.field') })], { expressions: pathChecker() })).toEqual(['binding-not-allowed'])
    expect(codes([el('form', {}, [el('fieldset', { name: bound('entry.field') })])], { expressions: pathChecker() })).toEqual(['binding-not-allowed'])
  })

  it('renders a bound control name only when it is key-shaped and none of the page\'s or form\'s own (no clobbering)', () => {
    expect(isBoundNameAllowed('e-mail')).toBe(true)
    expect(isBoundNameAllowed('bike-type-2')).toBe(true)
    for (const name of ['action', 'submit', 'elements', 'length', 'method', 'children']) expect(isBoundNameAllowed(name)).toBe(false)
    for (const name of ['Name', 'has space', 'a_b', '', '-x', 'x'.repeat(65)]) expect(isBoundNameAllowed(name)).toBe(false)
  })

  it('compares case-sensitively, as named access does', () => {
    expect(codes([el('div', { id: 'URL' })])).toEqual(['attribute-value'])
    expect(codes([el('form', {}, [el('input', { name: 'url' })])])).toEqual([])
  })
})

describe('media URLs', () => {
  it('takes addresses of audio, video, sources and tracks from the site or https only, and posters from the site', () => {
    expect(codes([el('video', { src: 'https://cdn.example/v.mp4', poster: '/uploads/p.jpg' })])).toEqual([])
    expect(codes([el('video', { src: 'http://cdn.example/v.mp4' })])).toEqual(['url'])
    expect(codes([el('video', { poster: 'http://cdn.example/p.jpg' })])).toEqual(['url'])
    // A poster is an image, as an img's src is: from the media library or the site, never another host.
    expect(codes([el('video', { poster: 'https://cdn.example/p.jpg' })])).toEqual(['url'])
    expect(codes([el('audio', { src: 'ftp://example.com/a.mp3' })])).toEqual(['url'])
    expect(codes([el('video', {}, [el('source', { src: 'http://cdn.example/v.webm' })])])).toEqual(['url'])
    expect(codes([el('video', {}, [el('track', { src: 'http://cdn.example/t.vtt', kind: 'captions' })])])).toEqual(['url'])
    expect(codes([el('video', {}, [el('track', { src: '/uploads/t.vtt', kind: 'captions' })])])).toEqual([])
    expect(codes([el('blockquote', { cite: 'http://example.com/source' })])).toEqual([])
  })

  it('takes an image from the media library or the site, never another host', () => {
    expect(codes([el('img', { src: { mediaId: MEDIA_ID }, alt: { en: 'A view' } })])).toEqual([])
    expect(codes([el('img', { src: '/uploads/a.jpg' })])).toEqual([])
    expect(codes([el('img', { src: 'https://tracker.example/pixel.gif' })])).toEqual(['url'])
    expect(codes([el('img', { src: '//tracker.example/pixel.gif' })])).toEqual(['url'])
    expect(codes([el('img', { src: { mediaId: 'not-a-uuid' } })])).toEqual(['structure'])
    expect(codes([el('div', { title: { mediaId: MEDIA_ID } })])).toEqual(['attribute-value'])
    const checker = pathChecker()
    expect(codes([el('img', { src: bound('entry.photo') })], { expressions: checker })).toEqual([])
    expect(checker.calls).toEqual([{ expr: 'entry.photo', expected: 'image' }])
  })

  it('takes video, audio, sources, tracks and posters from the media library too, of the type each takes', () => {
    const file = { mediaId: MEDIA_ID }
    expect(codes([el('video', { src: file, poster: file }, [el('source', { src: file }), el('track', { src: file, kind: 'captions' })]), el('audio', { src: file })])).toEqual([])
    expect(codes([el('video', { src: { mediaId: 'not-a-uuid' } })])).toEqual(['structure'])
    // What each takes, for the check of the field holding the tree and the renderer, which know the file's type.
    expect(attributeSpec('video', 'src')).toEqual({ kind: 'media', accept: ['video/*'] })
    expect(attributeSpec('audio', 'src')).toEqual({ kind: 'media', accept: ['audio/*'] })
    expect(attributeSpec('source', 'src')).toEqual({ kind: 'media', accept: ['video/*', 'audio/*'] })
    expect(attributeSpec('track', 'src')).toEqual({ kind: 'media', accept: ['text/vtt'] })
    expect(attributeSpec('video', 'poster')).toEqual({ kind: 'image' })
  })
})

describe('names every object already has', () => {
  it('refuses constructor as a tag, which a plain record lookup would find', () => {
    expect(codes([el('constructor')])).toEqual(['tag'])
    expect(codes([el('div', {}, [el('constructor')])])).toEqual(['tag'])
  })

  it('refuses them as item names and properties', () => {
    const checker = pathChecker()
    const each: TreeNode = { id: 'e', type: 'each', source: bound('entry.items'), item: 'constructor', key: ex('entry.id'), children: [] }
    expect(codes([each], { expressions: checker })).toEqual(['structure'])
  })

  it('reads a component\'s slots by own key only', () => {
    const lookup: ComponentLookup = () => ({ props: {}, slots: {} })
    const node: TreeNode = { id: 'c', type: 'component', component: 'card' }
    const place = placeInside(TOP, node, 'slot:constructor', { components: lookup })
    expect(place).toMatchObject({ content: 'flow', allow: null, parentTag: null, noInteractive: null })
  })
})

describe('Each over a data source', () => {
  const posts = { source: 'collection:posts', parameters: { order: 'newest', limit: 6 } }

  it('accepts a source written in the tree, and gives the checker its items to type', () => {
    const items: Scope['items'][number][] = []
    const checker = pathChecker()
    const each: TreeNode = { id: 'e', type: 'each', source: lit(posts), item: 'post', key: ex('post.id'), children: [text(bound('post.title'))] }
    const result = validateTree(tree(each), { expressions: (expression, context) => {
      items.push(...context.scope.items)
      return checker(expression, context)
    } })
    expect(result.ok).toBe(true)
    expect(checker.calls).toEqual([{ expr: 'post.id', expected: 'key' }, { expr: 'post.title', expected: 'content' }])
    expect(items[0]).toEqual({ name: 'post', index: undefined, nodeId: 'e', from: lit(posts), scope: { roots: ['entry', 'site', 'page'], items: [], state: [] } })
  })

  it('refuses a malformed source', () => {
    const each = (source: unknown): TreeNode => ({ id: 'e', type: 'each', source: lit(source), item: 'post', key: ex('post.id'), children: [] }) as TreeNode
    expect(codes([each({ source: 'posts' })], { expressions: pathChecker() })).toEqual(['structure'])
    expect(validateTree(JSON.parse('{"version":1,"nodes":[{"id":"e","type":"each","source":{"kind":"literal","value":{"source":"collection:posts","parameters":{"__proto__":1}}},"item":"post","key":{"expr":"post.id"},"children":[]}]}'))).toMatchObject({ ok: false, issues: [{ code: 'structure' }] })
  })

  it('lets a component\'s source property feed an Each in its tree, as a list', () => {
    const checker = pathChecker()
    const each: TreeNode = { id: 'e', type: 'each', source: bound('props.feed'), item: 'post', key: ex('post.id'), children: [] }
    expect(codes([each], { expressions: checker, kind: 'component' })).toEqual([])
    expect(checker.calls[0]).toEqual({ expr: 'props.feed', expected: 'list' })
    const library: Record<string, ComponentInterface> = { feed: { props: { feed: { type: 'source' } }, slots: {} } }
    const instance = (feed: unknown): TreeNode => ({ id: 'f', type: 'component', component: 'feed', props: { feed: lit(feed) } }) as TreeNode
    const components: ComponentLookup = name => library[name]
    expect(codes([instance(posts)], { components })).toEqual([])
    expect(codes([instance('collection:posts')], { components })).toEqual(['property'])
    expect(codes([{ id: 'f', type: 'component', component: 'feed', props: { feed: bound('entry.feed') } }], { components, expressions: pathChecker() })).toEqual(['binding-not-allowed'])
  })

  it('holds a source property to the one data source it names', () => {
    const library: Record<string, ComponentInterface> = { feed: { props: { feed: { type: 'source', source: 'collection:posts' } }, slots: {} } }
    const components: ComponentLookup = name => library[name]
    const instance = (source: string): TreeNode => ({ id: 'f', type: 'component', component: 'feed', props: { feed: lit({ source, parameters: { limit: 3 } }) } }) as TreeNode
    expect(codes([instance('collection:posts')], { components })).toEqual([])
    expect(codes([instance('collection:events')], { components })).toEqual(['property'])
  })
})

describe('locks', () => {
  const lookup: ComponentLookup = name => name === 'card' ? { props: { title: { type: 'text' } }, slots: {} } : undefined

  it('accepts locks on fields the node has', () => {
    const locked: TreeNode = { ...el('a', { href: '/x' }, [text('x')]), locks: { structure: true, properties: ['tag', 'attributes.href', 'attributes'], styles: true } }
    expect(codes([locked])).toEqual([])
    expect(codes([{ ...text('x'), locks: { properties: ['value'] } }])).toEqual([])
    expect(codes([{ id: 'c', type: 'component', component: 'card', locks: { properties: ['props.title', 'variant'] } }], { components: lookup })).toEqual([])
    expect(codes([{ id: 'i', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(false) } }, children: [], locks: { properties: ['state.open', 'render'] } }])).toEqual([])
  })

  it('refuses locks on fields the node does not have', () => {
    expect(codes([{ ...el('div'), locks: { properties: ['attributes.href'] } }])).toEqual(['lock'])
    expect(codes([{ ...el('div'), locks: { properties: ['attributes.onclick'] } }])).toEqual(['lock'])
    expect(codes([{ ...el('div'), locks: { properties: ['value'] } }])).toEqual(['lock'])
    expect(codes([{ ...el('div'), locks: { properties: ['tag.name'] } }])).toEqual(['lock'])
    expect(codes([{ ...text('x'), locks: { properties: ['tag'] } }])).toEqual(['lock'])
    expect(codes([{ id: 'c', type: 'component', component: 'card', locks: { properties: ['props.colour'] } }], { components: lookup })).toEqual(['lock'])
    expect(codes([{ id: 'i', type: 'island', render: 'client', children: [], locks: { properties: ['state.open'] } }])).toEqual(['lock'])
  })
})

describe('embeds', () => {
  const embed = (html = '<iframe src="https://maps.example/embed" title="Map"></iframe>', id = 'embed'): TreeNode => ({ id, type: 'embed', html })

  it('are refused without the permission to embed, and accepted with it', () => {
    expect(codes([embed()])).toEqual(['embed'])
    expect(codes([embed()], { embeds: true })).toEqual([])
    expect(codes([el('section', {}, [embed()])], { embeds: true })).toEqual([])
  })

  it('refuse scripts in the stored HTML, with the permission too', () => {
    expect(codes([embed('<script>alert(1)</script>')], { embeds: true })).toEqual(['structure'])
    expect(codes([embed('<img src=x onerror=alert(1)>')], { embeds: true })).toEqual(['structure'])
  })

  it('refuse script URLs with a tab, LF or CR in the scheme, or written with character references', () => {
    const link = (href: string) => embed(`<a href="${href}">x</a>`)
    for (const href of ['javascript:alert(1)', 'java\nscript:alert(1)', 'java\tscript:alert(1)', 'java\r\nscript:alert(1)', 'VBScript:x',
      'jav&#x61;script:alert(1)', 'jav&#97;script:alert(1)', 'jav&#X61script:alert(1)', 'jav&#x0000061;script:alert(1)',
      'javascript&colon;alert(1)', 'java&Tab;script:alert(1)', 'java&NewLine;script:alert(1)', 'java&#x0A;script&#58;alert(1)']) {
      expect(codes([link(href)], { embeds: true }), href).toEqual(['structure'])
    }
  })

  it('keep allowing ordinary HTML with character references', () => {
    expect(codes([embed('<a href="https://example.com/?q=a&amp;b">x</a>')], { embeds: true })).toEqual([])
    expect(codes([embed('<p>Tom &amp; Jerry &#169; &#x1F600; &#99999999999;</p>')], { embeds: true })).toEqual([])
  })

  it('stand only where flow content may, outside links, buttons and forms', () => {
    expect(codes([el('p', {}, [embed()])], { embeds: true })).toEqual(['nesting'])
    expect(codes([el('ul', {}, [embed()])], { embeds: true })).toEqual(['nesting'])
    expect(codes([el('a', { href: '/x' }, [embed()])], { embeds: true })).toEqual(['interactive'])
    expect(codes([el('form', {}, [embed()])], { embeds: true })).toEqual(['nesting'])
  })
})
