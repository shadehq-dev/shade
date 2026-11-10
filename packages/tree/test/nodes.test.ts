import { describe, expect, it } from 'vitest'
import { embedProblem, MAX_EMBED } from '../src/embed.ts'
import { ClassId, ComponentName, createNodeId, Name, NodeId, OBJECT_MEMBERS } from '../src/names.ts'
import { childLists, childrenIn, hasList, listNames, NODE_TYPES, TreeNode, withChildrenIn } from '../src/nodes.ts'
import { bound, el, ex, lit, text } from './testing/helpers.ts'
import { acceptsValue, SourceLiteral, textIn } from '../src/values.ts'

describe('nodes', () => {
  it('parse every node type', () => {
    const nodes: TreeNode[] = [
      el('div', { id: 'x' }, [text('a')]),
      text('b'),
      { id: 'c', type: 'component', component: 'acme.booking', variant: 'compact', props: { title: lit({ en: 'Book' }) }, slots: { footer: [text('c')] }, classes: ['card'] },
      { id: 'i', type: 'if', condition: lit(true), then: [], else: [] },
      { id: 'e', type: 'each', source: bound('entry.items'), item: 'item', index: 'position', key: ex('item.id'), children: [], empty: [] },
      { id: 's', type: 'slot', name: 'body', fallback: [] },
      { id: 'l', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(false) } }, children: [] },
      { id: 'm', type: 'embed', html: '<iframe src="https://maps.example/embed" title="Map"></iframe>' }
    ]
    for (const node of nodes) expect(TreeNode.safeParse(node).success, node.type).toBe(true)
    expect(new Set(nodes.map(node => node.type))).toEqual(new Set(NODE_TYPES))
  })

  it('refuse a binding written where only an expression stands, and an Each\'s source that is neither a binding nor a data source', () => {
    const each = { id: 'e', type: 'each', source: lit([]), item: 'item', key: ex('item.id'), children: [] }
    expect(TreeNode.safeParse(each).success).toBe(false)
    expect(TreeNode.safeParse({ ...each, source: lit('collection:posts') }).success).toBe(false)
    expect(TreeNode.safeParse({ ...each, source: lit({ source: 'collection:posts' }) }).success).toBe(true)
    expect(TreeNode.safeParse({ ...each, source: bound('x'), key: bound('x') }).success).toBe(false)
  })

  it('refuse names and references outside their patterns', () => {
    expect(TreeNode.safeParse({ id: 'e', type: 'each', source: bound('x'), item: 'Item', key: ex('x'), children: [] }).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'c', type: 'component', component: '../evil' }).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'has space', type: 'text', value: lit({ en: 'x' }) }).success).toBe(false)
    expect(TreeNode.safeParse({ ...el('DIV') }).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'x', type: 'element', tag: 'div', classes: ['a b'] }).success).toBe(false)
  })

  it('name SHADE\'s widgets with a colon no library, plugin or code component can use (decision 0017)', () => {
    for (const name of ['shade:dialog', 'shade:menu-item']) expect(ComponentName.safeParse(name).success, name).toBe(true)
    for (const name of ['shade:', 'acme:dialog', 'shade:Dialog', 'shade:dialog.x', 'shade:constructor', 'shade::x']) expect(ComponentName.safeParse(name).success, name).toBe(false)
  })

  it('refuse the names every object already has: constructor, prototype, toString, hasOwnProperty, valueOf, __proto__', () => {
    for (const name of ['constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'toLocaleString', '__proto__']) {
      expect(OBJECT_MEMBERS.has(name), name).toBe(true)
      expect(Name.safeParse(name).success, `Name ${name}`).toBe(false)
      expect(NodeId.safeParse(name).success, `NodeId ${name}`).toBe(false)
      expect(ClassId.safeParse(name).success, `ClassId ${name}`).toBe(false)
    }
    expect(ComponentName.safeParse('constructor').success).toBe(false)
    expect(ComponentName.safeParse('acme.constructor').success).toBe(false)
    expect(ComponentName.safeParse('acme.booking').success).toBe(true)
    const each = { id: 'e', type: 'each', source: bound('x'), item: 'toString', key: ex('x'), children: [] }
    expect(TreeNode.safeParse(each).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'c', type: 'component', component: 'card', props: { constructor: lit(1) } }).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'c', type: 'component', component: 'card', slots: { valueOf: [] } }).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'i', type: 'island', render: 'client', state: { hasOwnProperty: { type: 'boolean', initial: lit(false) } }, children: [] }).success).toBe(false)
    expect(textIn({ en: 'Hi' }, 'constructor')).toBe('')
  })

  it('name their child lists, so code can walk any node', () => {
    const component: TreeNode = { id: 'c', type: 'component', component: 'card', slots: { body: [text('x', 'x')] } }
    expect(listNames(el('div'))).toEqual(['children'])
    expect(listNames(el('img'))).toEqual([])
    expect(listNames({ id: 'm', type: 'embed', html: '<b>x</b>' })).toEqual([])
    expect(hasList(component, 'slot:footer')).toBe(true)
    expect(hasList(component, 'slot:Bad Name')).toBe(false)
    expect(hasList(component, 'slot:constructor')).toBe(false)
    expect(hasList(component, 'children')).toBe(false)
    expect(childLists(component)).toEqual([['slot:body', [expect.objectContaining({ id: 'x' })]]])
    expect(childrenIn(component, 'slot:footer')).toEqual([])
    expect(childrenIn(component, 'slot:constructor')).toEqual([])
    const ifNode: TreeNode = { id: 'i', type: 'if', condition: lit(true), then: [] }
    expect(withChildrenIn(ifNode, 'else', [text('y')])).toMatchObject({ then: [], else: [{ type: 'text' }] })
  })
})

describe('locks', () => {
  it('parse on every node, in the shape C6 enforces', () => {
    const locked = { ...el('section'), locks: { structure: true, properties: ['tag', 'attributes.aria-label'], styles: true } }
    expect(TreeNode.safeParse(locked).success).toBe(true)
    expect(TreeNode.safeParse({ ...text('x'), locks: { properties: ['value'] } }).success).toBe(true)
    expect(TreeNode.safeParse({ id: 'm', type: 'embed', html: '<b>x</b>', locks: { structure: true } }).success).toBe(true)
    expect(TreeNode.safeParse({ ...el('div'), locks: { everything: true } }).success).toBe(false)
    expect(TreeNode.safeParse({ ...el('div'), locks: { properties: ['tag', 'tag'] } }).success).toBe(false)
    expect(TreeNode.safeParse({ ...el('div'), locks: { properties: ['a b'] } }).success).toBe(false)
    expect(TreeNode.safeParse({ ...el('div'), locks: { structure: 'yes' } }).success).toBe(false)
  })
})

describe('embeds', () => {
  it('refuse scripts, event handler attributes, script URLs and srcdoc in the stored HTML, whatever their case', () => {
    for (const html of [
      '<script>alert(1)</script>',
      '<SCRIPT src="https://evil.example/x.js"></SCRIPT>',
      '<div>< script>alert(1)</script></div>',
      '<img src=x onerror=alert(1)>',
      '<img src="x"onerror="alert(1)">',
      '<svg/onload=alert(1)>',
      '<body ONLOAD = "alert(1)">',
      '<a href="javascript:alert(1)">x</a>',
      '<a href="JavaScript :alert(1)">x</a>',
      '<a href="vbscript:msgbox(1)">x</a>',
      '<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>'
    ]) {
      expect(embedProblem(html), html).not.toBeNull()
      expect(TreeNode.safeParse({ id: 'm', type: 'embed', html }).success, html).toBe(false)
    }
  })

  it('limit the size and accept ordinary embeds', () => {
    expect(embedProblem('x'.repeat(MAX_EMBED + 1))).toMatch(/at most/)
    expect(TreeNode.safeParse({ id: 'm', type: 'embed', html: '' }).success).toBe(false)
    expect(embedProblem('<iframe src="https://www.openstreetmap.org/export/embed.html" title="Map" loading="lazy"></iframe>')).toBeNull()
    expect(embedProblem('<p>Bookings open <strong>online</strong></p>')).toBeNull()
  })
})

describe('data sources', () => {
  it('are a source name with parameters, and count as a list', () => {
    expect(SourceLiteral.safeParse({ source: 'collection:posts', parameters: { order: 'newest', limit: 6 } }).success).toBe(true)
    expect(SourceLiteral.safeParse({ source: 'acme.products' }).success).toBe(true)
    expect(SourceLiteral.safeParse({ source: 'posts' }).success).toBe(false)
    expect(SourceLiteral.safeParse({ source: 'collection:posts', extra: 1 }).success).toBe(false)
    expect(SourceLiteral.safeParse({ source: 'collection:posts', parameters: { constructor: 1 } }).success).toBe(false)
    expect(SourceLiteral.safeParse({ source: 'collection:posts', parameters: Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`p${index}`, 1])) }).success).toBe(false)
    expect(acceptsValue('list', 'source')).toBe(true)
    expect(acceptsValue('list', 'list')).toBe(true)
    expect(acceptsValue('source', 'list')).toBe(false)
    expect(acceptsValue('text', 'source')).toBe(false)
  })
})

describe('createNodeId', () => {
  it('makes valid, distinct ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, createNodeId))
    expect(ids.size).toBe(1000)
    for (const id of ids) expect(NodeId.safeParse(id).success).toBe(true)
  })
})
