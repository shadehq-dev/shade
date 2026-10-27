import { idsIn, SCHEMA_VERSION, type NodeTree, type TreeNode } from '@shadestack/tree'
import { describe, expect, it } from 'vitest'
import { asNodeTree, blockPath, blockToNode, blockView, emptyNodeTree, toBlockTree, toNodeTree } from '../fields'
import { blockComponent } from './components'
import { builtinBlocks, hero as heroDefinition } from './definitions'
import { getBlock, registerBlock, setRuntimeBlocks } from './registry'
import { cards, everyBlock, faq, hero, list, pluginBlock, section, STANDARD_TYPES, withPluginBlock } from './fixtures/stored-blocks'
import { duplicateBlockNode, insertBlockNode, moveBlockNode, pasteBlockNodes, removeBlockNode, updateBlockNode } from './operations'
import { diffBlockNodes } from './tree/diff'
import { TreeOperationError } from './tree/operations'
import type { BlockNode } from './types'
import { validateBlocksValue, validateBlockTree } from './validate'
import './index'

/*
 * The blocks field's node trees (decision 0014): the conversion between the old block tree and the node tree, the
 * gate (`validateBlocksValue`), the operations on node trees and the comparison reviews read.
 */

const literal = (value: unknown) => ({ kind: 'literal', value })
const component = (node: Partial<TreeNode> & { id: string }): TreeNode => ({ type: 'component', component: 'spacer', variant: 'space', props: { size: literal('md') }, ...node }) as TreeNode
const issuesOf = (input: unknown) => {
  const result = validateBlocksValue(input)
  return result.ok ? [] : result.issues
}

describe('the fixtures', () => {
  it('hold every one of the 17 standard blocks, as the old save stored them', () => {
    expect([...STANDARD_TYPES].sort()).toEqual(builtinBlocks.map(block => block.type).sort())
    const types = new Set<string>()
    const collect = (nodes: readonly BlockNode[]) => nodes.forEach((node) => {
      types.add(node.type)
      collect(node.children ?? [])
    })
    collect(everyBlock)
    expect([...types].sort()).toEqual([...STANDARD_TYPES].sort())
    // Stored as it was: the old gate leaves it as it is.
    expect(validateBlockTree(everyBlock)).toEqual({ ok: true, tree: everyBlock })
  })
})

describe('the conversion between block trees and node trees', () => {
  it('makes each block a component node of its type, its props literal values, its children the slot children', () => {
    expect(blockToNode(hero)).toEqual({
      id: 'hero-1',
      type: 'component',
      component: 'hero',
      variant: 'split',
      props: Object.fromEntries(Object.entries(hero.props).map(([name, value]) => [name, literal(value)]))
    })
    const tree = toNodeTree([section])
    expect(tree.version).toBe(SCHEMA_VERSION)
    const columns = (tree.nodes[0] as TreeNode & { type: 'component' }).slots!.children![0] as TreeNode & { type: 'component' }
    expect(columns).toMatchObject({ id: 'columns-1', component: 'columns', variant: '2' })
    // An empty container keeps its (empty) slot; a leaf block has none.
    expect((columns.slots!.children![1] as TreeNode & { type: 'component' }).slots).toEqual({ children: [] })
    expect(blockToNode(hero)).not.toHaveProperty('slots')
  })

  it('reads back every stored block tree exactly: the 17 blocks, nesting, data blocks, a plugin\'s block', () => {
    for (const blocks of [everyBlock, withPluginBlock, [list], [cards], [pluginBlock], []]) {
      expect(toBlockTree(toNodeTree(blocks))).toEqual(blocks)
    }
    // A block without a variant stays without one.
    const bare: BlockNode = { id: 'x', type: 'spacer', props: { size: 'md' } }
    expect(toBlockTree(toNodeTree([bare]))).toEqual([bare])
  })

  it('keeps a List\'s bindings as the values they were: the List renders as before (decision 0005)', () => {
    const node = blockToNode(list)
    const template = node.slots!.children![0] as TreeNode & { type: 'component' }
    expect(template.props!.headline).toEqual(literal({ bind: 'title' }))
  })

  it('keeps keys such as __proto__ as the content\'s own keys and never touches a prototype', () => {
    const stored = JSON.parse('[{"id":"p","type":"spacer","props":{"__proto__":{"polluted":true},"size":"md"}}]') as BlockNode[]
    const tree = toNodeTree(stored)
    const props = (tree.nodes[0] as TreeNode & { type: 'component' }).props!
    expect(Object.hasOwn(props, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(props)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(toBlockTree(tree)).toEqual(stored)
  })

  it('converts a tree deeper than the call stack allows, without recursion', () => {
    let deep: BlockNode = { id: 'leaf', type: 'spacer', props: {} }
    for (let level = 0; level < 20_000; level++) deep = { id: `b${level}`, type: 'section', props: {}, children: [deep] }
    const tree = toNodeTree([deep])
    expect(toBlockTree(tree)[0]!.id).toBe('b19999')
  })

  it('shows only blocks in the block view: other nodes, bindings and other slots are left out', () => {
    const tree: NodeTree = {
      version: SCHEMA_VERSION,
      nodes: [
        { id: 'script', type: 'element', tag: 'script', children: [{ id: 't', type: 'text', value: literal({ en: 'alert(1)' }) as never }] },
        { id: 'raw', type: 'embed', html: '<b>hi</b>' },
        component({ id: 's', props: { size: { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['size'] } } as never }, slots: { children: [component({ id: 'in' })], extra: [component({ id: 'out' })] } })
      ]
    }
    expect(toBlockTree(tree)).toEqual([{ id: 's', type: 'spacer', variant: 'space', props: {}, children: [{ id: 'in', type: 'spacer', variant: 'space', props: { size: 'md' } }] }])
  })

  it('reads any stored form as a node tree, and any as the block view', () => {
    expect(asNodeTree([hero])).toEqual(toNodeTree([hero]))
    const tree = toNodeTree([hero])
    expect(asNodeTree(tree)).toBe(tree)
    expect(asNodeTree(null)).toEqual(emptyNodeTree())
    expect(blockView(tree)).toEqual([hero])
    expect(blockView([hero])).toEqual([hero])
    expect(blockView({ h1: { headline: 'a translation, not a tree' } })).toEqual([])
  })

  it('gives a node tree issue\'s path in the block view, where the old editors look', () => {
    expect(blockPath('nodes.2.slots.children.0.props.title.value')).toBe('2.children.0.props.title')
    expect(blockPath('nodes.0.props.items.value.1.question')).toBe('0.props.items.1.question')
    expect(blockPath('nodes.1.component')).toBe('1.type')
    expect(blockPath('nodes.1.slots.extra.0')).toBe('1.slots.extra.0')
    expect(blockPath('')).toBe('')
  })
})

describe('validateBlocksValue: the gate before a blocks field is stored', () => {
  it('accepts every stored tree, as a node tree or in the old form, and gives the node tree', () => {
    expect(validateBlocksValue(toNodeTree(everyBlock))).toEqual({ ok: true, tree: toNodeTree(everyBlock) })
    expect(validateBlocksValue(everyBlock)).toEqual({ ok: true, tree: toNodeTree(everyBlock) })
  })

  it('checks the tree with the registry\'s node types: each block type a component with data props and a children slot', () => {
    expect(blockComponent('section')).toEqual({ props: Object.fromEntries(Object.keys(section.props).map(name => [name, { type: 'data' }])), slots: { children: {} }, variants: ['default'] })
    expect(blockComponent('hero')?.slots).toEqual({})
    expect(blockComponent('constructor')).toBeUndefined()
    expect(blockComponent('shade:dialog')).toBeUndefined()
  })

  it('lets no node type of a plugin shadow a core one: the registry refuses it, and the tree finds the core one', () => {
    const shadow = { ...heroDefinition, label: 'Not the hero' }
    expect(() => registerBlock(shadow)).toThrow('Block type "hero" is already registered')
    expect(() => setRuntimeBlocks([shadow])).toThrow('Block type "hero" is already registered')
    expect(getBlock('hero')).toBe(heroDefinition)
    expect(blockComponent('hero')?.props).toEqual(Object.fromEntries(Object.keys(heroDefinition.props.shape).map(name => [name, { type: 'data' }])))
    // SHADE's widgets are named with a colon, which no block type can have: a block can never stand for one.
    expect(issuesOf({ version: SCHEMA_VERSION, nodes: [component({ id: 'd', component: 'shade:dialog', props: {} })] })).toEqual([{ path: '0.type', message: expect.stringMatching(/must match pattern/) }])
  })

  it('normalises as the blocks\' rules do: defaults, trimmed text, variants, repeater item ids', () => {
    const result = validateBlocksValue(toNodeTree([{ ...faq, variant: undefined, props: { ...faq.props, headline: '  Vragen  ', items: [{ question: 'Nieuw?', answer: { type: 'doc' } }] } }]))
    expect(result.ok).toBe(true)
    const [stored] = blockView(result.ok ? result.tree : null)
    expect(stored).toMatchObject({ variant: 'accordion', props: { headline: 'Vragen', items: [{ question: 'Nieuw?', id: expect.stringMatching(/^[\w-]+$/), answer: { type: 'doc', content: [] } }] } })
  })

  it('refuses what is not a block: elements (a script), text, embeds, islands, loops, until website editing comes', () => {
    const page = (...nodes: unknown[]) => ({ version: SCHEMA_VERSION, nodes })
    // A script is no element the tree allows at all; a paragraph is, but the blocks field holds blocks only.
    const notABlock = { path: '0', message: expect.stringMatching(/^A element node cannot stand in a blocks field yet/) }
    expect(issuesOf(page({ id: 'x', type: 'element', tag: 'script' }))).toEqual([notABlock, expect.objectContaining({ path: '0', message: expect.stringMatching(/script/) })])
    expect(issuesOf(page({ id: 'p', type: 'element', tag: 'p' }))).toEqual([notABlock])
    expect(issuesOf(page({ id: 'raw', type: 'embed', html: '<b>hi</b>' }))).toEqual(expect.arrayContaining([expect.objectContaining({ path: '0', message: 'Raw HTML embeds need the permission to embed' })]))
    expect(issuesOf(page({ id: 'raw', type: 'embed', html: '<img src=x onerror=alert(1)>' }))).not.toEqual([])
    expect(issuesOf(page({ id: 'i', type: 'island', render: 'client', children: [] }))).not.toEqual([])
    // A loop over a data source, even a valid one: the source check (eachSourceIssues) waits for step 7.
    const loop = { id: 'loop', type: 'each', source: { kind: 'literal', value: { source: 'collection:posts' } }, item: 'post', key: { type: 'path', root: 'post', keys: ['id'] }, children: [] }
    expect(issuesOf(page(loop))).toEqual(expect.arrayContaining([{ path: '0', message: expect.stringMatching(/^A each node cannot stand in a blocks field yet/) }]))
  })

  it('refuses bindings, other slots, classes and locks on a block', () => {
    const binding = { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['title'] } }
    expect(issuesOf({ version: SCHEMA_VERSION, nodes: [component({ id: 's', props: { size: binding } as never })] })).toEqual([
      { path: '0.props.size', message: 'spacer: a block\'s props are values, not bindings' },
      { path: '0.props.size', message: 'The property size cannot be bound; choose its value' }
    ])
    expect(issuesOf({ version: SCHEMA_VERSION, nodes: [component({ id: 's', slots: { extra: [] } })] })).toEqual([
      { path: '0.slots.extra', message: 'spacer: blocks hold their child blocks in the slot children only' },
      { path: '0.slots.extra', message: 'Component "spacer" has no slot extra' }
    ])
    expect(issuesOf({ version: SCHEMA_VERSION, nodes: [component({ id: 's', classes: ['wide'] })] })).toEqual([{ path: '0.classes', message: 'spacer: blocks have no style classes' }])
    expect(issuesOf({ version: SCHEMA_VERSION, nodes: [component({ id: 's', locks: { structure: true } })] })).toEqual([{ path: '0.locks', message: 'spacer: blocks have no locks' }])
  })

  it('refuses unknown block types and props in the blocks\' own words, at block paths', () => {
    expect(issuesOf(toNodeTree([{ id: 'x', type: 'nope', props: {} }]))).toEqual([{ path: '0.type', message: 'Unknown block type "nope"' }])
    expect(issuesOf(toNodeTree([{ ...hero, props: { ...hero.props, headline: 42 } }]))).toEqual([{ path: '0.props.headline', message: expect.stringMatching(/^Hero: Headline/) }])
    // A plugin's block whose plugin isn't installed is unknown, wherever it stands.
    expect(issuesOf(toNodeTree(withPluginBlock))).toEqual([{ path: '0.children.0.type', message: 'Unknown block type "acme.booking"' }])
  })

  it('refuses prototype keys anywhere, before any schema reads the input', () => {
    const tree = JSON.parse(JSON.stringify(toNodeTree([hero])).replace('"eyebrow"', '"__proto__"')) as unknown
    expect(issuesOf(tree)).toEqual([{ path: '', message: 'A tree cannot hold the key __proto__' }])
    expect(issuesOf(JSON.parse('[{"id":"a","type":"spacer","props":{"__proto__":{"x":1}}}]'))).toEqual([{ path: '', message: 'A tree cannot hold the key __proto__' }])
  })

  it('refuses oversized and too deeply nested trees cheaply, without overflowing the stack', () => {
    const many = { version: SCHEMA_VERSION, nodes: Array.from({ length: 6 }, (_, at) => component({ id: `g${at}`, component: 'grid', variant: 'plain', props: {}, slots: { children: Array.from({ length: 900 }, (_, index) => component({ id: `s${at}-${index}` })) } })) }
    expect(issuesOf(many)).toEqual([{ path: '', message: 'A tree may hold at most 5000 nodes, this one has 5406' }])
    expect(issuesOf({ version: SCHEMA_VERSION, nodes: Array.from({ length: 1001 }, (_, index) => component({ id: `s${index}` })) })).toEqual([{ path: '', message: expect.stringMatching(/Too big/) }])
    let deep: unknown = { id: 'leaf', type: 'spacer', props: {} }
    for (let level = 0; level < 100_000; level++) deep = { id: `d${level}`, type: 'section', props: {}, children: [deep] }
    expect(issuesOf([deep])).toEqual([expect.objectContaining({ message: expect.stringMatching(/nested too deeply/) })])
    const spacers = (at: number) => Array.from({ length: 50 }, (_, index) => ({ id: `s${at}-${index}`, type: 'spacer', variant: 'space', props: { size: 'md' } }))
    const sections = Array.from({ length: 10 }, (_, at) => ({ ...section, id: `sec${at}`, children: spacers(at) }))
    expect(issuesOf(toNodeTree(sections))).toEqual([{ path: '', message: 'A page may contain at most 500 blocks, this one has 510' }])
  })

  it('refuses keys that are not part of a node, and a tree of another version', () => {
    expect(issuesOf({ version: SCHEMA_VERSION, nodes: [{ ...component({ id: 's' }), onclick: 'alert(1)' }] })).toEqual([expect.objectContaining({ path: '0' })])
    expect(issuesOf({ version: 99, nodes: [] })).toEqual([{ path: 'version', message: expect.stringMatching(/newer SHADE/) }])
  })
})

describe('the operations on node trees', () => {
  const tree = () => toNodeTree([{ id: 'top', type: 'spacer', variant: 'space', props: { size: 'md' } }, section, { id: 'end', type: 'spacer', variant: 'space', props: { size: 'sm' } }])
  const spacer = (id: string) => blockToNode({ id, type: 'spacer', variant: 'space', props: { size: 'md' } })

  it('insert, move, update, duplicate and remove blocks, sharing what they leave alone', () => {
    const before = tree()
    const inserted = insertBlockNode(before, spacer('new'), { parentId: 'column-2', index: 0 })
    expect(blockView(inserted)[1]!.children![0]!.children![1]!.children).toEqual([{ id: 'new', type: 'spacer', variant: 'space', props: { size: 'md' } }])
    // Untouched subtrees are the same objects (undo and redo keep old trees intact and cheap).
    expect(inserted.nodes[0]).toBe(before.nodes[0])
    expect(blockView(before)[1]!.children![0]!.children![1]!.children).toEqual([])

    const moved = moveBlockNode(inserted, 'new', { parentId: null, index: 0 })
    expect(moved.nodes.map(node => node.id)).toEqual(['new', 'top', 'section-1', 'end'])
    expect(moveBlockNode(moved, 'new', { parentId: null, index: 0 })).toBe(moved)

    const updated = updateBlockNode(moved, 'new', { props: { size: 'xl' }, variant: 'divider' })
    expect(blockView(updated)[0]).toEqual({ id: 'new', type: 'spacer', variant: 'divider', props: { size: 'xl' } })

    const duplicated = duplicateBlockNode(updated, 'section-1')
    expect(duplicated.tree.nodes.map(node => node.id)).toEqual(['new', 'top', 'section-1', duplicated.id, 'end'])
    expect(blockView(duplicated.tree)[3]!.children![0]!.id).not.toBe('columns-1')

    expect(removeBlockNode(updated, 'section-1').nodes.map(node => node.id)).toEqual(['new', 'top', 'end'])
  })

  it('keep the blocks\' rules, in their words', () => {
    expect(() => insertBlockNode(tree(), blockToNode({ id: 'c', type: 'column', variant: 'default', props: {}, children: [] }), { parentId: null, index: 0 })).toThrow('Column cannot be placed at the top level')
    expect(() => insertBlockNode(tree(), blockToNode({ id: 'c3', type: 'column', variant: 'default', props: {}, children: [] }), { parentId: 'columns-1', index: 2 })).toThrow('Columns holds at most 2 blocks')
    expect(() => removeBlockNode(tree(), 'column-1')).toThrow('Columns needs at least 2 blocks')
    expect(() => moveBlockNode(tree(), 'section-1', { parentId: 'column-1', index: 0 })).toThrow('A block cannot be moved into itself')
    expect(() => updateBlockNode(tree(), 'ghost', { props: {} })).toThrow('Block "ghost" does not exist')
  })

  it('add only blocks: an embed, an element or a text node is refused', () => {
    for (const node of [{ id: 'raw', type: 'embed', html: '<b>x</b>' }, { id: 'p', type: 'element', tag: 'p' }, { id: 't', type: 'text', value: literal({ en: 'x' }) }] as TreeNode[]) {
      expect(() => insertBlockNode(tree(), node, { parentId: null, index: 0 })).toThrow(TreeOperationError)
    }
  })

  it('refuse an untrusted node too large or of the wrong shape before reading it', () => {
    let deep: unknown = spacer('leaf')
    for (let level = 0; level < 50_000; level++) deep = { ...section, id: `d${level}`, type: 'component', component: 'section', props: {}, slots: { children: [deep] } }
    expect(() => insertBlockNode(tree(), deep as TreeNode, { parentId: null, index: 0 })).toThrow(/nested too deeply/)
    expect(() => insertBlockNode(tree(), { ...spacer('odd'), onclick: 'x' } as TreeNode, { parentId: null, index: 0 })).toThrow(TreeOperationError)
  })

  it('paste copied blocks with their children under new ids, in order, checked as any insert', () => {
    const before = tree()
    const copied = [before.nodes[1]!, before.nodes[0]!]
    const { tree: pasted, ids } = pasteBlockNodes(before, copied, { parentId: null, index: 3 })
    expect(pasted.nodes.map(node => node.id)).toEqual(['top', 'section-1', 'end', ...ids])
    expect(ids).toHaveLength(2)
    const pastedIds = [...idsIn(pasted.nodes.slice(3))]
    // Every id new, the section's children's too: nothing of the copy meets the original.
    expect(pastedIds.filter(id => idsIn(before.nodes).has(id))).toEqual([])
    expect(blockView({ version: SCHEMA_VERSION, nodes: pasted.nodes.slice(3) }).map(block => block.type)).toEqual(['section', 'spacer'])
    expect(() => pasteBlockNodes(before, [blockToNode({ id: 'c', type: 'column', variant: 'default', props: {}, children: [] })], { parentId: null, index: 0 })).toThrow('Column cannot be placed at the top level')
    for (const given of [{ id: 'p', type: 'element', tag: 'script' }, { ...spacer('odd'), onclick: 'x' }, 'not a node', null]) {
      expect(() => pasteBlockNodes(before, [given], { parentId: null, index: 0 })).toThrow(TreeOperationError)
    }
  })
})

describe('diffBlockNodes: what reviews and AI changes compare', () => {
  it('lists blocks added, removed, moved and changed, with every changed prop', () => {
    const before = toNodeTree([hero, faq, cards])
    const after = updateBlockNode(moveBlockNode(removeBlockNode(before, 'cards-1'), 'faq-1', { parentId: null, index: 0 }), 'hero-1', { props: { headline: 'Nieuw' }, variant: 'centered' })
    // FAQ and hero swapped places: both moved (removing the cards moved neither).
    expect(diffBlockNodes(before, after)).toEqual([
      { kind: 'moved', block: expect.objectContaining({ id: 'faq-1' }) },
      { kind: 'changed', block: expect.objectContaining({ id: 'hero-1', variant: 'centered', props: expect.objectContaining({ headline: 'Nieuw' }) }), props: ['headline'], variant: true },
      { kind: 'moved', block: expect.objectContaining({ id: 'hero-1' }) },
      { kind: 'removed', block: expect.objectContaining({ id: 'cards-1' }) }
    ])
  })

  it('shows a script smuggled deep into a prop, a changed block type and a node that is no block: nothing passes unseen', () => {
    const before = toNodeTree([faq, hero])
    const smuggled = updateBlockNode(before, 'faq-1', { props: { items: [{ ...(faq.props.items as object[])[0], answer: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '<script>alert(1)</script>' }] }] } }, (faq.props.items as object[])[1]] } })
    expect(diffBlockNodes(before, smuggled)).toEqual([{ kind: 'changed', block: expect.objectContaining({ id: 'faq-1' }), props: ['items'], variant: false }])

    const retyped: NodeTree = { ...before, nodes: [before.nodes[0]!, { ...before.nodes[1]!, component: 'cta' } as TreeNode] }
    expect(diffBlockNodes(before, retyped)).toEqual([{ kind: 'changed', block: expect.objectContaining({ id: 'hero-1', type: 'cta' }), props: ['component'], variant: false }])

    const embedded: NodeTree = { ...before, nodes: [...before.nodes, { id: 'raw', type: 'embed', html: '<iframe src="https://evil.example"></iframe>' }] }
    expect(diffBlockNodes(before, embedded)).toEqual([{ kind: 'added', block: { id: 'raw', type: 'embed', props: {} } }])
  })
})
