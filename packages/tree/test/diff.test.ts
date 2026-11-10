import { describe, expect, it } from 'vitest'
import { changedFields, diffTrees, summarizeChanges } from '../src/diff.ts'
import type { TreeNode } from '../src/nodes.ts'
import { insertNode, moveNode, removeNode, updateNode } from '../src/operations.ts'
import { bound, el, lit, text, tree } from './testing/helpers.ts'

const base = () => tree(
  el('section', { id: 'intro' }, [
    el('h1', {}, [text({ nl: 'Welkom', en: 'Welcome' }, 'heading-text')], 'heading'),
    el('p', {}, [text('Body', 'body-text')], 'body')
  ], 'section'),
  el('div', {}, [], 'aside')
)

describe('diffTrees', () => {
  it('finds nothing between equal trees, whatever the order of keys', () => {
    const a = base()
    const b = JSON.parse(JSON.stringify(a, (key, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).reverse()) : value))
    expect(diffTrees(a, b)).toEqual([])
  })

  it('reports added and removed nodes with where they stood', () => {
    const before = base()
    const after = removeNode(insertNode(before, el('p', {}, [], 'new'), { parentId: 'section', index: 2 }), 'aside')
    expect(diffTrees(before, after)).toEqual([
      { kind: 'added', node: expect.objectContaining({ id: 'new' }), to: { parentId: 'section', list: 'children' } },
      { kind: 'removed', node: expect.objectContaining({ id: 'aside' }), from: { parentId: null, list: 'children' } }
    ])
  })

  it('does not count siblings as moved when a node is added or removed next to them', () => {
    const before = base()
    const after = insertNode(before, el('p', {}, [], 'first'), { parentId: 'section', index: 0 })
    expect(diffTrees(before, after).map(change => change.kind)).toEqual(['added'])
  })

  it('reports a reordering and a move to another parent', () => {
    const before = base()
    expect(diffTrees(before, moveNode(before, 'body', { parentId: 'section', index: 0 })).filter(change => change.kind === 'moved').map(change => change.node.id)).toEqual(['body', 'heading'])
    expect(diffTrees(before, moveNode(before, 'body', { parentId: 'aside', index: 0 }))).toEqual([
      { kind: 'moved', node: expect.objectContaining({ id: 'body' }), from: { parentId: 'section', list: 'children' }, to: { parentId: 'aside', list: 'children' } }
    ])
  })

  it('names the fields that changed, per attribute and per language', () => {
    const before = base()
    const after = updateNode(updateNode(before, 'heading-text', { value: lit({ nl: 'Hallo', en: 'Welcome' }) }), 'section', { tag: 'article', attributes: { id: lit('start') } })
    expect(diffTrees(before, after)).toEqual([
      { kind: 'changed', node: expect.objectContaining({ id: 'section' }), previous: expect.objectContaining({ tag: 'section' }), fields: ['attributes.id', 'tag'] },
      { kind: 'changed', node: expect.objectContaining({ id: 'heading-text' }), previous: expect.anything(), fields: ['value.nl'] }
    ])
  })
})

describe('changedFields', () => {
  it('reports a value turned into a binding as the whole value', () => {
    const before = text('Title', 't')
    const after: TreeNode = { ...before, value: bound('entry.title') }
    expect(changedFields(before, after)).toEqual(['value'])
  })

  it('reports component properties by name and language, and ignores the child lists', () => {
    const before: TreeNode = { id: 'c', type: 'component', component: 'card', props: { title: lit({ nl: 'A', en: 'A' }), size: lit('small') }, slots: { body: [] } }
    const after: TreeNode = { ...before, props: { title: lit({ nl: 'A', en: 'B' }) }, slots: { body: [text('x')] } }
    expect(changedFields(before, after)).toEqual(['props.size', 'props.title.en'])
  })

  it('reports locks by what they lock, with the names locks use for fields', () => {
    const before: TreeNode = { ...el('a', { href: '/x' }), locks: { properties: ['attributes.href'] } }
    const after: TreeNode = { ...before, attributes: { href: lit('/y') }, locks: { properties: ['attributes.href'], structure: true } }
    expect(changedFields(before, after)).toEqual(['attributes.href', 'locks.structure'])
  })
})

describe('summarizeChanges (editor plan C8)', () => {
  it('lists a removed or added subtree once, by its top node, with its words and its changed fields', () => {
    const before = base()
    let after = removeNode(before, 'section')
    after = insertNode(after, el('h2', {}, [text({ nl: 'Nieuw', en: 'New' }, 'new-text')], 'new'), { parentId: null, index: 0 })
    after = updateNode(after, 'aside', { attributes: { id: lit('side') } })
    const { changes, more } = summarizeChanges(before, after, 'en')
    expect(more).toBe(0)
    expect(changes).toEqual([
      { kind: 'added', node: { id: 'new', type: 'element', tag: 'h2', text: 'New' } },
      { kind: 'changed', node: { id: 'aside', type: 'element', tag: 'div' }, fields: ['attributes.id'] },
      { kind: 'removed', node: { id: 'section', type: 'element', tag: 'section', text: 'Welcome Body' } }
    ])
  })
})
