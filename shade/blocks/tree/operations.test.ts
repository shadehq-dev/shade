import { describe, expect, it } from 'vitest'
import type { BlockNode, BlockTree } from '../types'
import { duplicateBlock, findBlock, insertBlock, moveBlock, removeBlock, TreeOperationError, updateBlock } from './operations'
import { createBlockNode } from './utils'

const node = (id: string, type: string, overrides: Partial<BlockNode> = {}): BlockNode => ({ ...createBlockNode(type), id, ...overrides })
const spacer = (id: string) => node(id, 'spacer')
const columns = (id: string, a: BlockNode[] = [], b: BlockNode[] = []) =>
  node(id, 'columns', { variant: '2', children: [node(`${id}-a`, 'column', { children: a }), node(`${id}-b`, 'column', { children: b })] })
const section = (id: string, children: BlockNode[] = []) => node(id, 'section', { children })

/** A page: spacer, section(columns(col-a: [inner], col-b: [])), spacer. */
const sample = (): BlockTree => [spacer('top'), section('sec', [columns('cols', [spacer('inner')])]), spacer('end')]
const ids = (tree: BlockTree): string[] => tree.flatMap(item => [item.id, ...ids(item.children ?? [])])
const frozen = (tree: BlockTree) => JSON.stringify(tree)

describe('findBlock', () => {
  it('finds a top-level block with parent null and its index', () => {
    expect(findBlock(sample(), 'end')).toMatchObject({ node: { id: 'end' }, parent: null, index: 2, path: [2] })
  })
  it('finds a nested block with its parent and full path', () => {
    expect(findBlock(sample(), 'inner')).toMatchObject({ parent: { id: 'cols-a' }, index: 0, path: [1, 0, 0, 0] })
  })
  it('returns null for an unknown id', () => {
    expect(findBlock(sample(), 'nope')).toBeNull()
  })
})

describe('insertBlock', () => {
  it('inserts at the top level at the given index', () => {
    expect(ids(insertBlock(sample(), spacer('new'), { parentId: null, index: 1 })).slice(0, 2)).toEqual(['top', 'new'])
  })
  it('inserts into a container', () => {
    expect(findBlock(insertBlock(sample(), spacer('new'), { parentId: 'cols-b', index: 0 }), 'new')?.parent?.id).toBe('cols-b')
  })
  it('clamps the index to the list length', () => {
    const tree = insertBlock(sample(), spacer('new'), { parentId: null, index: 99 })
    expect(tree.at(-1)!.id).toBe('new')
    expect(insertBlock(sample(), spacer('first'), { parentId: null, index: -3 })[0]!.id).toBe('first')
  })
  it('throws when the parent does not exist', () => {
    expect(() => insertBlock(sample(), spacer('new'), { parentId: 'ghost', index: 0 })).toThrow(TreeOperationError)
  })
  it('throws when nesting rules forbid the placement', () => {
    // A column only goes in columns; a section only at the top level; columns never inside columns.
    expect(() => insertBlock(sample(), node('c', 'column'), { parentId: null, index: 0 })).toThrow(TreeOperationError)
    expect(() => insertBlock(sample(), section('s2'), { parentId: 'cols-a', index: 0 })).toThrow(TreeOperationError)
    expect(() => insertBlock(sample(), columns('c2'), { parentId: 'cols-a', index: 0 })).toThrow(/columns/i)
  })
  it('throws when the parent is at maxChildren', () => {
    expect(() => insertBlock(sample(), node('c3', 'column'), { parentId: 'cols', index: 2 })).toThrow(/at most 2/)
  })
  it('throws when an id in the inserted node already exists', () => {
    expect(() => insertBlock(sample(), spacer('inner'), { parentId: null, index: 0 })).toThrow(/is already used/)
  })
  it('does not mutate the input tree', () => {
    const tree = sample()
    const before = frozen(tree)
    insertBlock(tree, spacer('new'), { parentId: 'cols-b', index: 0 })
    expect(frozen(tree)).toBe(before)
  })
})

describe('moveBlock', () => {
  it('reorders within the same parent (index after removal)', () => {
    expect(ids(moveBlock(sample(), 'top', { parentId: null, index: 2 })).filter(id => ['top', 'end'].includes(id))).toEqual(['end', 'top'])
  })
  it('moves a block into another container', () => {
    const tree = moveBlock(sample(), 'top', { parentId: 'cols-b', index: 0 })
    expect(findBlock(tree, 'top')?.parent?.id).toBe('cols-b')
    expect(tree).toHaveLength(2)
  })
  it('moves a nested block to the top level', () => {
    const tree = moveBlock(sample(), 'inner', { parentId: null, index: 0 })
    expect(tree[0]!.id).toBe('inner')
    expect(findBlock(tree, 'cols-a')?.node.children).toEqual([])
  })
  it('returns the same tree reference when the position does not change', () => {
    const tree = sample()
    expect(moveBlock(tree, 'end', { parentId: null, index: 2 })).toBe(tree)
    expect(moveBlock(tree, 'end', { parentId: null, index: 50 })).toBe(tree)
  })
  it('throws when moving a block into itself or a descendant', () => {
    expect(() => moveBlock(sample(), 'sec', { parentId: 'sec', index: 0 })).toThrow(/into itself/)
    expect(() => moveBlock(sample(), 'cols', { parentId: 'cols-a', index: 0 })).toThrow(/into itself/)
  })
  it('throws when the old parent would drop below minChildren', () => {
    expect(() => moveBlock(sample(), 'cols-a', { parentId: null, index: 0 })).toThrow(TreeOperationError)
  })
  it('throws when the destination refuses the block type', () => {
    expect(() => moveBlock(sample(), 'sec', { parentId: 'cols-b', index: 0 })).toThrow(TreeOperationError)
  })
  it('does not mutate the input tree', () => {
    const tree = sample()
    const before = frozen(tree)
    moveBlock(tree, 'inner', { parentId: null, index: 0 })
    expect(frozen(tree)).toBe(before)
  })
})

describe('removeBlock', () => {
  it('removes a block and its subtree', () => {
    expect(ids(removeBlock(sample(), 'sec'))).toEqual(['top', 'end'])
  })
  it('throws for an unknown id', () => {
    expect(() => removeBlock(sample(), 'ghost')).toThrow(TreeOperationError)
  })
  it('throws when the parent would drop below minChildren', () => {
    expect(() => removeBlock(sample(), 'cols-b')).toThrow(/at least 2/)
  })
  it('does not mutate the input tree', () => {
    const tree = sample()
    const before = frozen(tree)
    removeBlock(tree, 'inner')
    expect(frozen(tree)).toBe(before)
  })
})

describe('duplicateBlock', () => {
  it('inserts the copy directly after the original', () => {
    const { tree, id } = duplicateBlock(sample(), 'top')
    expect(tree[1]!.id).toBe(id)
    expect(tree[1]!.type).toBe('spacer')
  })
  it('regenerates every id in the copied subtree', () => {
    const { tree } = duplicateBlock(sample(), 'sec')
    const all = ids(tree)
    expect(new Set(all).size).toBe(all.length)
    expect(ids([tree[2]!])).toHaveLength(ids([tree[1]!]).length)
  })
  it('deep-clones props (editing the copy does not affect the original)', () => {
    const original = sample()
    const { tree, id } = duplicateBlock(original, 'top')
    ;(findBlock(tree, id)!.node.props as { size: string }).size = 'xl'
    expect(findBlock(tree, 'top')!.node.props.size).not.toBe('xl')
  })
  it('returns the id of the copy', () => {
    const { tree, id } = duplicateBlock(sample(), 'inner')
    expect(findBlock(tree, id)?.parent?.id).toBe('cols-a')
  })
  it('throws when the parent is at maxChildren', () => {
    expect(() => duplicateBlock(sample(), 'cols-a')).toThrow(/at most 2/)
  })
})

describe('updateBlock', () => {
  it('merges props shallowly', () => {
    const tree = updateBlock(sample(), 'sec', { props: { padding: 'lg' } })
    expect(findBlock(tree, 'sec')!.node.props).toMatchObject({ padding: 'lg', background: 'none' })
  })
  it('sets the variant', () => {
    expect(findBlock(updateBlock(sample(), 'top', { variant: 'divider' }), 'top')!.node.variant).toBe('divider')
  })
  it('throws for an unknown id', () => {
    expect(() => updateBlock(sample(), 'ghost', { props: {} })).toThrow(TreeOperationError)
  })
  it('does not mutate the input tree', () => {
    const tree = sample()
    const before = frozen(tree)
    updateBlock(tree, 'inner', { props: { size: 'xl' } })
    expect(frozen(tree)).toBe(before)
  })
})
