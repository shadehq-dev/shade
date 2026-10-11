import { describe, expect, it } from 'vitest'
import { createBlockNode, walkBlocks, withItemIds, withTreeItemIds } from '../index'
import { hero } from '../definitions'

describe('createBlockNode', () => {
  it('uses the default variant and a copy of the default props', () => {
    const node = createBlockNode('hero')
    expect(node.variant).toBe('centered')
    expect(node.props).toEqual(hero.defaultProps)
    expect(node.props).not.toBe(hero.defaultProps)
    expect(node.children).toBeUndefined()
  })

  it('creates default children for containers', () => {
    const node = createBlockNode('columns')
    expect(node.children?.map(child => child.type)).toEqual(['column', 'column'])
    expect(new Set([node.id, ...node.children!.map(child => child.id)]).size).toBe(3)
  })

  it('throws for unknown types', () => {
    expect(() => createBlockNode('nope')).toThrow()
  })
})

describe('built-in definitions', () => {
  it('have default props that pass their own schema', async () => {
    const { builtinBlocks } = await import('../definitions')
    for (const block of builtinBlocks) {
      expect(block.props.safeParse(block.defaultProps).success, block.type).toBe(true)
      expect(block.variants.map(v => v.value), block.type).toContain(block.defaultVariant)
    }
  })
})

describe('walkBlocks', () => {
  it('visits depth-first with paths', () => {
    const tree = [
      { id: 'a', type: 'x', props: {}, children: [{ id: 'b', type: 'x', props: {} }] },
      { id: 'c', type: 'x', props: {} }
    ]
    const seen: string[] = []
    walkBlocks(tree, (node, { path, depth }) => {
      seen.push(`${node.id}:${path.join('.')}:${depth}`)
    })
    expect(seen).toEqual(['a:0:0', 'b:0.0:1', 'c:1:0'])
  })
})

describe('withItemIds', () => {
  it('gives every repeater item its own id, keeping existing ones', () => {
    const props = { headline: 'FAQ', items: [{ id: 'keep', question: 'A' }, { question: 'B' }, { id: 'keep', question: 'C' }] }
    const out = withItemIds('faq', props)
    const ids = (out.items as { id: string }[]).map(item => item.id)
    expect(ids[0]).toBe('keep')
    expect(new Set(ids).size).toBe(3)
    expect(out.headline).toBe('FAQ')
    // Nothing missing: the same object, so the editor's history sees no change.
    expect(withItemIds('faq', out)).toBe(out)
    expect(withItemIds('hero', { headline: 'Hi' })).toEqual({ headline: 'Hi' })
  })

  it('works through a whole tree and leaves complete trees alone', () => {
    const tree = [createBlockNode('section', {}), { ...createBlockNode('faq'), props: { ...createBlockNode('faq').props, items: [{ question: 'A' }] } }]
    const out = withTreeItemIds(tree)
    expect(((out[1]!.props.items as { id?: string }[])[0]!.id)).toBeTypeOf('string')
    expect(withTreeItemIds(out)).toBe(out)
  })
})
