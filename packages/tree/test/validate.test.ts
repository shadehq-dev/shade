import { describe, expect, it } from 'vitest'
import { PROPERTY_TYPES, type ComponentInterface, type ComponentLookup } from '../src/components.ts'
import type { TreeNode } from '../src/nodes.ts'
import { bound, el, ex, lit, pathChecker, text, tree } from './testing/helpers.ts'
import { validateTree, type IssueCode, type ValidateTreeOptions } from '../src/validate.ts'

/** The issue codes `validateTree` reports for these nodes. */
function codes(nodes: TreeNode[], options: ValidateTreeOptions = {}): IssueCode[] {
  const result = validateTree(tree(...nodes), options)
  return result.ok ? [] : result.issues.map(issue => issue.code)
}

function issues(nodes: TreeNode[], options: ValidateTreeOptions = {}) {
  const result = validateTree(tree(...nodes), options)
  return result.ok ? [] : result.issues
}

const components: Record<string, ComponentInterface> = {
  'card': {
    props: { title: { type: 'text', required: true }, size: { type: 'choice', choices: ['small', 'large'] }, link: { type: 'link' }, image: { type: 'image' }, source: { type: 'source' }, count: { type: 'number' } },
    slots: { body: {}, actions: { allow: ['button'] } },
    variants: ['plain', 'raised'],
    root: 'article'
  },
  'button': { props: { label: { type: 'text' } }, slots: { icon: {} }, root: 'button' },
  'list-item': { props: {}, slots: {}, root: 'li' },
  'plugin.thing': { props: {}, slots: {} }
}
const lookup: ComponentLookup = name => components[name]

describe('validateTree: a valid tree', () => {
  it('accepts a page of sections, headings, text, links and images and returns it', () => {
    const page = tree(
      el('header', {}, [el('nav', { 'aria-label': { en: 'Main' } }, [el('a', { href: '/' }, [text('Home')])])]),
      el('main', {}, [
        el('section', { id: 'intro' }, [
          el('h1', {}, [text({ en: 'Welcome', nl: 'Welkom' })]),
          el('p', {}, [text('Read '), el('a', { href: 'https://example.com', target: '_blank', rel: 'noopener noreferrer' }, [text('more')]), text('.')]),
          el('img', { src: '/uploads/a.jpg', alt: { en: 'A view' }, width: 800, height: 600, loading: 'lazy' }),
          el('ul', {}, [el('li', {}, [text('One')]), el('li', {}, [text('Two')])])
        ])
      ])
    )
    const result = validateTree(page, { languages: { default: 'en', others: ['nl'] } })
    expect(result).toEqual({ ok: true, tree: page })
  })

  it('accepts a block link (a link around flow content), as HTML does', () => {
    expect(codes([el('a', { href: '/x' }, [el('div', {}, [el('h2', {}, [text('Card')])])])])).toEqual([])
  })
})

describe('validateTree: structure', () => {
  it('refuses keys that are not part of a node, so nothing rides along', () => {
    const node = { ...el('div'), onclick: 'alert(1)' }
    expect(codes([node as TreeNode])).toEqual(['structure'])
    expect(codes([{ ...text('x'), html: '<b>x</b>' } as TreeNode])).toEqual(['structure'])
  })

  it('refuses unknown node types and a missing version', () => {
    expect(codes([{ id: 'a', type: 'script' } as unknown as TreeNode])).toEqual(['structure'])
    expect(validateTree({ nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'structure', path: 'version' }] })
    expect(validateTree([])).toMatchObject({ ok: false, issues: [{ code: 'structure' }] })
  })

  it('refuses a tree of another version and points to migrateTree', () => {
    expect(validateTree({ version: 0, nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'version', message: expect.stringMatching(/migrateTree/) }] })
    expect(validateTree({ version: 99, nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'version', message: expect.stringMatching(/newer SHADE/) }] })
  })

  it('refuses __proto__ and constructor keys in attributes, props and texts', () => {
    const attributes = JSON.parse('{"version":1,"nodes":[{"id":"a","type":"element","tag":"div","attributes":{"__proto__":{"kind":"literal","value":"x"}}}]}')
    expect(validateTree(attributes)).toMatchObject({ ok: false, issues: [{ code: 'structure', message: expect.stringMatching(/__proto__/) }] })
    const textKeys = JSON.parse('{"version":1,"nodes":[{"id":"a","type":"text","value":{"kind":"literal","value":{"__proto__":"x"}}}]}')
    expect(validateTree(textKeys)).toMatchObject({ ok: false })
    const props = JSON.parse('{"version":1,"nodes":[{"id":"a","type":"component","component":"card","props":{"__proto__":{"kind":"literal","value":1}}}]}')
    expect(validateTree(props)).toMatchObject({ ok: false, issues: [{ code: 'structure' }] })
    expect(({} as Record<string, unknown>).kind).toBeUndefined()
  })

  it('refuses duplicate ids anywhere in the tree', () => {
    expect(issues([el('div', {}, [text('a', 'same')]), el('div', {}, [], 'same')])).toEqual([
      { code: 'duplicate-id', path: 'nodes.1.id', nodeId: 'same', message: expect.stringContaining('nodes.0.children.0') }
    ])
  })
})

describe('validateTree: limits', () => {
  it('refuses a deeply nested input before parsing it, without overflowing the stack', () => {
    let deep: unknown = { id: 'x', type: 'element', tag: 'div' }
    for (let level = 0; level < 100_000; level++) deep = { id: `d${level}`, type: 'element', tag: 'div', children: [deep] }
    expect(validateTree({ version: 1, nodes: [deep] })).toMatchObject({ ok: false, issues: [{ code: 'too-large', message: expect.stringMatching(/too deeply/) }] })
  })

  it('refuses more nodes or more depth than allowed', () => {
    const many = Array.from({ length: 11 }, () => el('div'))
    expect(codes(many, { maxNodes: 10 })).toContain('too-large')
    let nested = el('div')
    for (let level = 0; level < 5; level++) nested = el('div', {}, [nested])
    expect(codes([nested], { maxDepth: 3 })).toContain('too-deep')
    expect(codes([nested], { maxDepth: 5 })).toEqual([])
  })

  it('refuses a huge flat input cheaply', () => {
    const huge = { version: 1, nodes: Array.from({ length: 400_000 }, (_, index) => ({ id: `n${index}`, type: 'element', tag: 'br' })) }
    expect(validateTree(huge)).toMatchObject({ ok: false, issues: [{ code: 'too-large' }] })
  })
})

describe('validateTree: tags and attributes', () => {
  it('refuses tags that are not on the allow-list', () => {
    for (const tag of ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'template', 'link', 'meta', 'base', 'frame', 'math', 'noscript']) {
      expect(codes([el(tag)]), tag).toEqual(['tag'])
    }
  })

  it('refuses every on* attribute, in any case, on any tag', () => {
    for (const name of ['onclick', 'onload', 'onerror', 'onmouseover', 'onClick', 'ONLOAD', 'onfocus']) {
      expect(codes([el('div', { [name]: 'alert(1)' })]), name).toEqual(['event-attribute'])
    }
    expect(codes([el('img', { src: '/a.jpg', onerror: 'alert(1)' })])).toEqual(['event-attribute'])
  })

  it('refuses attributes a tag does not take, style and srcdoc included', () => {
    expect(codes([el('div', { style: 'color:red' })])).toEqual(['attribute'])
    expect(codes([el('div', { href: '/x' })])).toEqual(['attribute'])
    expect(codes([el('div', { class: 'x' })])).toEqual(['attribute'])
    expect(codes([el('form', { action: 'https://evil.example' })])).toEqual(['attribute'])
    expect(codes([el('button', { formaction: 'https://evil.example' })])).toEqual(['attribute'])
    // A role only as a live region (below), never a control's.
    expect(codes([el('div', { role: 'button' })])).toEqual(['attribute-value'])
    expect(codes([el('h2', { role: 'button' }, [text('x')])])).toEqual(['attribute'])
    expect(codes([el('div', { 'data-shade-node': 'x' })])).toEqual(['attribute'])
    expect(codes([el('div', { 'data-track': 'hero' })])).toEqual([])
  })

  it('refuses URL attributes with a refused scheme, on every URL attribute', () => {
    expect(codes([el('a', { href: 'javascript:alert(1)' }, [text('x')])])).toEqual(['url'])
    expect(codes([el('a', { href: 'java\tscript:alert(1)' }, [text('x')])])).toEqual(['url'])
    expect(codes([el('img', { src: 'data:image/svg+xml,<svg onload=alert(1)>', alt: { en: '' } })])).toEqual(['url'])
    expect(codes([el('img', { src: 'mailto:a@b.c' })])).toEqual(['url'])
    expect(codes([el('video', { poster: 'javascript:x' })])).toEqual(['url'])
    expect(codes([el('blockquote', { cite: 'vbscript:x' })])).toEqual(['url'])
    expect(codes([el('a', { href: 42 }, [text('x')])])).toEqual(['attribute-value'])
  })

  it('checks literal values against their kind', () => {
    expect(codes([el('a', { href: '/', target: '_top' }, [text('x')])])).toEqual(['attribute-value'])
    expect(codes([el('a', { href: '/', rel: 'noopener opener' }, [text('x')])])).toEqual(['attribute-value'])
    expect(codes([el('a', { href: '/', rel: 'noopener noopener' }, [text('x')])])).toEqual(['attribute-value'])
    expect(codes([el('div', { tabindex: 3 })])).toEqual(['attribute-value'])
    expect(codes([el('div', { id: '1 bad' })])).toEqual(['attribute-value'])
    expect(codes([el('img', { width: 1.5 })])).toEqual(['attribute-value'])
    expect(codes([el('div', { title: 'not per language' })])).toEqual(['attribute-value'])
    expect(codes([el('div', { lang: 'english' })])).toEqual(['attribute-value'])
    // A password field only in a form of a client island, for the account action (events.test.ts).
    expect(codes([el('input', { type: 'password' })])).toEqual(['password'])
    expect(codes([el('input', { type: 'file' })])).toEqual(['attribute-value'])
  })

  it('takes a live region\'s role, status or alert, only where it can\'t hide a control\'s own', () => {
    for (const tag of ['div', 'p', 'span', 'section']) {
      expect(codes([el(tag, { role: 'status' })])).toEqual([])
      expect(codes([el(tag, { role: 'alert' })])).toEqual([])
    }
    expect(codes([el('div', { role: 'button' })])).toEqual(['attribute-value'])
    expect(codes([el('div', { role: 'presentation' })])).toEqual(['attribute-value'])
    expect(codes([el('a', { href: '/', role: 'status' }, [text('x')])])).toEqual(['attribute'])
    expect(codes([el('button', { role: 'alert' }, [text('x')])])).toEqual(['attribute'])
    expect(codes([el('div', { role: bound('entry.role') })], { expressions: pathChecker() })).toEqual(['binding-not-allowed'])
  })

  it('takes aria-current as one of its values, written or bound as text', () => {
    expect(codes([el('a', { 'href': '/', 'aria-current': 'page' }, [text('x')])])).toEqual([])
    expect(codes([el('a', { 'href': '/', 'aria-current': 'yes' }, [text('x')])])).toEqual(['attribute-value'])
    const checker = pathChecker()
    expect(codes([el('a', { 'href': '/', 'aria-current': bound('entry.current ? \'page\' : null') }, [text('x')])], { expressions: checker })).toEqual([])
    expect(checker.calls).toEqual([{ expr: 'entry.current ? \'page\' : null', expected: 'text' }])
  })

  it('takes a page by id as a link\'s href, never as another URL attribute', () => {
    const page = { kind: 'entry' as const, collection: 'pages', id: '0b8f6a1e-2c4d-4e5f-8a9b-1c2d3e4f5a6b' }
    expect(codes([el('a', { href: page }, [text('x')])])).toEqual([])
    expect(codes([el('a', { href: { ...page, anchor: 'pricing' } }, [text('x')])])).toEqual([])
    expect(codes([el('a', { href: { ...page, id: 'not-an-id' } }, [text('x')])])).toEqual(['structure'])
    expect(codes([el('a', { href: { ...page, newTab: true } as never }, [text('x')])])).toEqual(['structure'])
    expect(codes([el('blockquote', { cite: page })])).toEqual(['attribute-value'])
    expect(codes([el('img', { src: page, alt: { en: 'x' } })])).toEqual(['attribute-value'])
  })

  it('refuses bindings on attributes that only take a literal', () => {
    const checker = pathChecker()
    expect(codes([el('a', { href: '/', target: bound('entry.target') }, [text('x')])], { expressions: checker })).toEqual(['binding-not-allowed'])
    expect(codes([el('a', { href: '/', rel: bound('entry.rel') }, [text('x')])], { expressions: checker })).toEqual(['binding-not-allowed'])
    expect(codes([el('div', { id: bound('entry.slug') })], { expressions: checker })).toEqual(['binding-not-allowed'])
  })

  it('passes bound URLs to the checker as urls, to be checked again when rendered', () => {
    const checker = pathChecker()
    expect(codes([el('a', { href: bound('entry.link') }, [text('x')])], { expressions: checker })).toEqual([])
    expect(checker.calls).toEqual([{ expr: 'entry.link', expected: 'url' }])
  })

  it('refuses children in void elements', () => {
    expect(codes([el('img', {}, [text('x')])])).toEqual(['void'])
    expect(codes([el('br', {}, [el('span')])])).toEqual(['void'])
  })
})

describe('validateTree: nesting', () => {
  it('refuses a link inside a link, also through other elements, conditions and loops', () => {
    expect(codes([el('a', { href: '/a' }, [el('a', { href: '/b' }, [text('x')])])])).toEqual(['nesting'])
    expect(codes([el('a', { href: '/a' }, [el('span', {}, [el('a', { href: '/b' })])])])).toEqual(['nesting'])
    const checker = pathChecker()
    expect(codes([el('a', { href: '/a' }, [{ id: 'if', type: 'if', condition: lit(true), then: [el('a', { href: '/b' })] }])], { expressions: checker })).toEqual(['nesting'])
  })

  it('refuses an interactive element inside another', () => {
    expect(codes([el('a', { href: '/' }, [el('button', {}, [text('x')])])])).toEqual(['interactive'])
    expect(codes([el('button', {}, [el('a', { href: '/' }, [text('x')])])])).toEqual(['interactive'])
    expect(codes([el('button', {}, [el('input')])])).toEqual(['interactive'])
    expect(codes([el('a', { href: '/' }, [el('span', { tabindex: 0 })])])).toEqual(['interactive'])
    expect(codes([el('button', {}, [el('details', {}, [el('summary', {}, [text('x')])])])])).toEqual(['nesting'])
  })

  it('allows what is not interactive inside a link: a link without href, a hidden input, a video without controls', () => {
    expect(codes([el('button', {}, [el('input', { type: 'hidden' })])])).toEqual([])
    expect(codes([el('a', { href: '/' }, [el('video', { src: '/v.mp4', muted: true })])])).toEqual([])
    expect(codes([el('a', { href: '/' }, [el('video', { src: '/v.mp4', controls: true })])])).toEqual(['interactive'])
  })

  it('allows a label around its input, but not a label in a label', () => {
    expect(codes([el('label', {}, [text('Name '), el('input', { name: 'full-name' })])])).toEqual([])
    expect(codes([el('label', {}, [el('label')])])).toEqual(['nesting'])
    expect(codes([el('form', {}, [el('form')])])).toEqual(['nesting'])
  })

  it('refuses flow elements where only phrasing may stand', () => {
    expect(codes([el('p', {}, [el('div')])])).toEqual(['nesting'])
    expect(codes([el('h1', {}, [el('p')])])).toEqual(['nesting'])
    expect(codes([el('span', {}, [el('section')])])).toEqual(['nesting'])
    expect(codes([el('p', {}, [el('a', { href: '/' }, [el('div')])])])).toEqual(['nesting'])
    expect(codes([el('h2', {}, [el('strong', {}, [text('x')]), el('a', { href: '/' }, [text('y')])])])).toEqual([])
  })

  it('keeps lists, tables and selects to their own children', () => {
    expect(codes([el('ul', {}, [el('div')])])).toEqual(['nesting'])
    expect(codes([el('ul', {}, [text('loose')])])).toEqual(['nesting'])
    expect(codes([el('li')])).toEqual(['nesting'])
    expect(codes([el('table', {}, [el('td')])])).toEqual(['nesting'])
    expect(codes([el('table', {}, [el('tbody', {}, [el('tr', {}, [el('td', {}, [text('x')])])])])])).toEqual([])
    expect(codes([el('select', {}, [el('option', {}, [text('A')]), el('div')])])).toEqual(['nesting'])
    expect(codes([el('select', {}, [el('option', {}, [el('span')])])])).toEqual(['nesting'])
  })

  it('looks through If, Each and islands for the nearest element', () => {
    const checker = pathChecker()
    const each = (children: TreeNode[]): TreeNode => ({ id: 'e', type: 'each', source: bound('entry.items'), item: 'product', key: ex('product.id'), children })
    expect(codes([el('ul', {}, [each([el('li', {}, [text('x')])])])], { expressions: checker })).toEqual([])
    expect(codes([el('ul', {}, [each([el('div')])])], { expressions: checker })).toEqual(['nesting'])
  })

  it('refuses header and footer in each other, and main inside sectioning', () => {
    expect(codes([el('header', {}, [el('footer')])])).toEqual(['nesting'])
    expect(codes([el('article', {}, [el('main')])])).toEqual(['nesting'])
  })
})

describe('validateTree: text per language', () => {
  const languages = { default: 'nl', others: ['en'] }

  it('requires the default language and refuses languages the site does not have', () => {
    expect(codes([text({ nl: 'Hallo', en: 'Hello' })], { languages })).toEqual([])
    expect(codes([text({ nl: 'Hallo' })], { languages })).toEqual([])
    expect(codes([text({ en: 'Hello' })], { languages })).toEqual(['language'])
    expect(codes([text({ nl: 'Hallo', de: 'Hallo' })], { languages })).toEqual(['language'])
    expect(codes([el('img', { src: '/a.jpg', alt: { en: 'x' } })], { languages })).toEqual(['language'])
  })

  it('refuses a text without any language and malformed language codes', () => {
    expect(codes([text({})])).toEqual(['structure'])
    expect(codes([text({ english: 'x' })])).toEqual(['structure'])
  })
})

describe('validateTree: bindings and scope', () => {
  it('refuses every binding when no expression checker is given', () => {
    expect(codes([text(bound('entry.title'))])).toEqual(['binding-unchecked'])
    expect(codes([{ id: 'i', type: 'if', condition: bound('entry.featured'), then: [] }])).toEqual(['binding-unchecked'])
  })

  it('passes each binding with the type its place expects', () => {
    const checker = pathChecker()
    const nodes: TreeNode[] = [
      text(bound('entry.title')),
      { id: 'i', type: 'if', condition: bound('entry.featured'), then: [] },
      { id: 'e', type: 'each', source: bound('entry.items'), item: 'product', key: ex('product.id'), children: [] }
    ]
    expect(codes(nodes, { expressions: checker })).toEqual([])
    expect(checker.calls).toEqual([
      { expr: 'entry.title', expected: 'content' },
      { expr: 'entry.featured', expected: 'boolean' },
      { expr: 'entry.items', expected: 'list' },
      { expr: 'product.id', expected: 'key' }
    ])
  })

  it('puts an Each\'s item in scope inside it, not outside it and not in its empty branch', () => {
    const checker = pathChecker()
    const each: TreeNode = { id: 'e', type: 'each', source: bound('entry.items'), item: 'product', index: 'position', key: ex('product.id'), children: [text(bound('product.name')), text(bound('position'))], empty: [text(bound('product.name'))] }
    expect(issues([each, text(bound('product.name'))], { expressions: checker }).map(issue => issue.path)).toEqual(['nodes.0.empty.0.value.expression', 'nodes.1.value.expression'])
  })

  it('refuses item names that clash with a root or an outer item', () => {
    const checker = pathChecker()
    const inner: TreeNode = { id: 'in', type: 'each', source: bound('product.variants'), item: 'product', key: ex('product.id'), children: [] }
    const outer: TreeNode = { id: 'out', type: 'each', source: bound('entry.items'), item: 'product', key: ex('product.id'), children: [inner] }
    expect(codes([outer], { expressions: checker })).toEqual(['name'])
    for (const name of ['entry', 'visitor', 'state', 'props', 'site', 'page', 'true']) {
      const clash: TreeNode = { id: 'c', type: 'each', source: bound('entry.items'), item: name, key: ex('entry.id'), children: [] }
      expect(codes([clash], { expressions: checker }), name).toEqual(['name'])
    }
  })

  it('lets visitor be read only inside a server island, and state only inside a client island that declares it', () => {
    const checker = pathChecker()
    expect(codes([text(bound('visitor.name'))], { expressions: checker })).toEqual(['expression'])
    const server: TreeNode = { id: 's', type: 'island', render: 'server', children: [text(bound('visitor.name'))] }
    expect(codes([server], { expressions: checker })).toEqual([])
    // A client island's content reaches the browser as it is: the visitor is never in its scope.
    const clientVisitor: TreeNode = { id: 'cv', type: 'island', render: 'client', children: [text(bound('visitor.email'))] }
    expect(codes([clientVisitor], { expressions: checker })).toEqual(['expression'])
    const scopes: string[][] = []
    const recorder = pathChecker()
    validateTree(tree({ id: 'c0', type: 'island', render: 'client', children: [text(bound('entry.title'))] }), { expressions: (expression, context) => {
      scopes.push([...context.scope.roots])
      return recorder(expression, context)
    } })
    expect(scopes).toEqual([['entry', 'site', 'page', 'state']])
    const serverState: TreeNode = { id: 's2', type: 'island', render: 'server', children: [text(bound('state.open'))] }
    expect(codes([serverState], { expressions: checker })).toEqual(['expression'])
    const client: TreeNode = { id: 'c', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(false) } }, children: [text(bound('state.open')), text(bound('state.missing'))] }
    expect(issues([client], { expressions: checker }).map(issue => issue.path)).toEqual(['nodes.0.children.1.value.expression'])
  })

  it('lets props be read only in a component\'s own tree', () => {
    const checker = pathChecker()
    expect(codes([text(bound('props.title'))], { expressions: checker })).toEqual(['expression'])
    expect(codes([text(bound('props.title'))], { expressions: checker, kind: 'component' })).toEqual([])
  })
})

describe('validateTree: islands and slots', () => {
  it('refuses an island inside an island, and state in a server island', () => {
    const inner: TreeNode = { id: 'b', type: 'island', render: 'client', children: [] }
    expect(codes([{ id: 'a', type: 'island', render: 'server', children: [el('div', {}, [inner])] }])).toEqual(['island'])
    expect(codes([{ id: 'a', type: 'island', render: 'server', state: { open: { type: 'boolean', initial: lit(false) } }, children: [] }])).toEqual(['state'])
    expect(codes([{ id: 'a', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit('yes') } }, children: [] }])).toEqual(['state'])
  })

  it('allows slots only in a component\'s tree, each name once', () => {
    expect(codes([{ id: 's', type: 'slot', name: 'body' }])).toEqual(['slot'])
    expect(codes([{ id: 's', type: 'slot', name: 'body' }], { kind: 'component' })).toEqual([])
    expect(codes([{ id: 's', type: 'slot', name: 'body' }, { id: 't', type: 'slot', name: 'body' }], { kind: 'component' })).toEqual(['slot'])
  })
})

describe('validateTree: component instances', () => {
  const card = (props: Record<string, unknown>, slots: Record<string, TreeNode[]> = {}, extra: Record<string, unknown> = {}): TreeNode => ({ id: 'card', type: 'component', component: 'card', props, slots, ...extra }) as TreeNode

  it('accepts an instance that fits its component', () => {
    expect(codes([card({ title: lit({ en: 'Hi' }), size: lit('small'), link: lit({ kind: 'url', url: '/x' }) }, { body: [el('p', {}, [text('x')])] }, { variant: 'raised' })], { components: lookup })).toEqual([])
  })

  it('refuses unknown components, properties, slots and variants, and missing required properties', () => {
    expect(codes([{ id: 'x', type: 'component', component: 'nope' }], { components: lookup })).toEqual(['component'])
    expect(codes([card({ title: lit({ en: 'Hi' }), colour: lit('red') })], { components: lookup })).toEqual(['property'])
    expect(codes([card({})], { components: lookup })).toEqual(['property'])
    expect(codes([card({ title: lit({ en: 'Hi' }) }, { footer: [] })], { components: lookup })).toEqual(['slot'])
    expect(codes([card({ title: lit({ en: 'Hi' }) }, {}, { variant: 'shiny' })], { components: lookup })).toEqual(['component'])
  })

  it('checks property literals, links through the scheme allow-list included', () => {
    expect(codes([card({ title: lit('not per language') })], { components: lookup })).toEqual(['property'])
    expect(codes([card({ title: lit({ en: 'x' }), size: lit('huge') })], { components: lookup })).toEqual(['property'])
    expect(codes([card({ title: lit({ en: 'x' }), link: lit({ kind: 'url', url: 'javascript:alert(1)' }) })], { components: lookup })).toEqual(['url'])
    expect(codes([card({ title: lit({ en: 'x' }), image: lit({ mediaId: 'not-a-uuid' }) })], { components: lookup })).toEqual(['property'])
    expect(codes([card({ title: lit({ en: 'x' }), count: lit('3') })], { components: lookup })).toEqual(['property'])
  })

  it('refuses bindings on literal-only properties, and every instance when the components are not given', () => {
    const checker = pathChecker()
    expect(codes([card({ title: lit({ en: 'x' }), source: bound('entry.source') })], { components: lookup, expressions: checker })).toEqual(['binding-not-allowed'])
    expect(codes([card({ title: bound('entry.title') })], { expressions: checker })).toEqual(['component'])
    expect(codes([card({ title: bound('entry.title') })], { expressions: checker, components: lookup })).toEqual([])
  })

  it('takes any JSON in the data property of a registered node type, as a literal only (decision 0014)', () => {
    expect(PROPERTY_TYPES).toContain('data')
    const block: ComponentInterface = { props: { items: { type: 'data' }, title: { type: 'data' } }, slots: { children: {} } }
    const blocks: ComponentLookup = name => name === 'faq' ? block : undefined
    const faq = (props: Record<string, unknown>): TreeNode => ({ id: 'f', type: 'component', component: 'faq', props }) as TreeNode
    expect(codes([faq({ title: lit('Questions'), items: lit([{ id: 'a', question: 'Why?', answer: { type: 'doc' } }, null, 3]) })], { components: blocks })).toEqual([])
    expect(codes([faq({ title: bound('entry.title') })], { components: blocks, expressions: pathChecker() })).toEqual(['binding-not-allowed'])
    expect(codes([faq({ colour: lit('red') })], { components: blocks })).toEqual(['property'])
  })

  it('keeps a slot to its allowed components', () => {
    const button: TreeNode = { id: 'b', type: 'component', component: 'button' }
    expect(codes([card({ title: lit({ en: 'x' }) }, { actions: [button] })], { components: lookup })).toEqual([])
    expect(codes([card({ title: lit({ en: 'x' }) }, { actions: [el('div')] })], { components: lookup })).toEqual(['component'])
    expect(codes([card({ title: lit({ en: 'x' }) }, { actions: [{ ...card({ title: lit({ en: 'y' }) }), id: 'c2' }] })], { components: lookup })).toEqual(['component'])
  })

  it('sees through a component to the tag it renders as', () => {
    const button: TreeNode = { id: 'b', type: 'component', component: 'button', slots: { icon: [el('a', { href: '/' })] } }
    expect(codes([button], { components: lookup })).toEqual(['interactive'])
    expect(codes([el('a', { href: '/' }, [{ id: 'b', type: 'component', component: 'button' }])], { components: lookup })).toEqual(['interactive'])
    expect(codes([el('ul', {}, [{ id: 'li', type: 'component', component: 'list-item' }])], { components: lookup })).toEqual([])
    expect(codes([el('p', {}, [{ id: 'c', type: 'component', component: 'plugin.thing' }])], { components: lookup })).toEqual(['nesting'])
  })
})
