import { describe, expect, it } from 'vitest'
import { createNodeId, NodeId } from './names'
import { childLists, childrenIn, hasList, listNames, NODE_TYPES, TreeNode, withChildrenIn } from './nodes'
import { el, lit, text } from './test-helpers'

describe('nodes', () => {
  it('parse every node type', () => {
    const nodes: TreeNode[] = [
      el('div', { id: 'x' }, [text('a')]),
      text('b'),
      { id: 'c', type: 'component', component: 'acme.booking', variant: 'compact', props: { title: lit({ en: 'Book' }) }, slots: { footer: [text('c')] }, classes: ['card'] },
      { id: 'i', type: 'if', condition: lit(true), then: [], else: [] },
      { id: 'e', type: 'each', source: { kind: 'binding', expression: { expr: 'entry.items' } }, item: 'item', index: 'position', key: { expr: 'item.id' }, children: [], empty: [] },
      { id: 's', type: 'slot', name: 'body', fallback: [] },
      { id: 'l', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(false) } }, children: [] }
    ]
    for (const node of nodes) expect(TreeNode.safeParse(node).success, node.type).toBe(true)
    expect(new Set(nodes.map(node => node.type))).toEqual(new Set(NODE_TYPES))
  })

  it('refuse a binding written where only an expression stands, and a literal as an Each\'s source', () => {
    const each = { id: 'e', type: 'each', source: lit([]), item: 'item', key: { expr: 'item.id' }, children: [] }
    expect(TreeNode.safeParse(each).success).toBe(false)
    expect(TreeNode.safeParse({ ...each, source: { kind: 'binding', expression: { expr: 'x' } }, key: { kind: 'binding', expression: { expr: 'x' } } }).success).toBe(false)
  })

  it('refuse names and references outside their patterns', () => {
    expect(TreeNode.safeParse({ id: 'e', type: 'each', source: { kind: 'binding', expression: { expr: 'x' } }, item: 'Item', key: { expr: 'x' }, children: [] }).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'c', type: 'component', component: '../evil' }).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'has space', type: 'text', value: lit({ en: 'x' }) }).success).toBe(false)
    expect(TreeNode.safeParse({ ...el('DIV') }).success).toBe(false)
    expect(TreeNode.safeParse({ id: 'x', type: 'element', tag: 'div', classes: ['a b'] }).success).toBe(false)
  })

  it('name their child lists, so code can walk any node', () => {
    const component: TreeNode = { id: 'c', type: 'component', component: 'card', slots: { body: [text('x', 'x')] } }
    expect(listNames(el('div'))).toEqual(['children'])
    expect(listNames(el('img'))).toEqual([])
    expect(hasList(component, 'slot:footer')).toBe(true)
    expect(hasList(component, 'slot:Bad Name')).toBe(false)
    expect(hasList(component, 'children')).toBe(false)
    expect(childLists(component)).toEqual([['slot:body', [expect.objectContaining({ id: 'x' })]]])
    expect(childrenIn(component, 'slot:footer')).toEqual([])
    const ifNode: TreeNode = { id: 'i', type: 'if', condition: lit(true), then: [] }
    expect(withChildrenIn(ifNode, 'else', [text('y')])).toMatchObject({ then: [], else: [{ type: 'text' }] })
  })
})

describe('createNodeId', () => {
  it('makes valid, distinct ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, createNodeId))
    expect(ids.size).toBe(1000)
    for (const id of ids) expect(NodeId.safeParse(id).success).toBe(true)
  })
})
