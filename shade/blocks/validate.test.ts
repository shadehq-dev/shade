import type { BlockNode } from './types'
import { describe, expect, it } from 'vitest'
import { createBlockNode } from './tree'
import { canContain } from './tree/operations'
import { validateBlockTree } from './validate'

// The built-in blocks are registered by importing the package entry.
import './index'

let next = 0
const node = (type: string, overrides: Partial<BlockNode> = {}): BlockNode => {
  const created = createBlockNode(type)
  return { ...created, id: `b${++next}`, children: undefined, ...overrides }
}
const columns = (count: number, variant = String(count)) =>
  node('columns', { variant, children: Array.from({ length: count }, () => node('column', { children: [] })) })

function issues(input: unknown, options?: Parameters<typeof validateBlockTree>[1]) {
  const result = validateBlockTree(input, options)
  if (result.ok) throw new Error('expected issues')
  return result.issues
}

describe('validateBlockTree', () => {
  it('accepts a valid tree and fills in defaults', () => {
    const hero = node('hero', { variant: undefined, props: { ...node('hero').props, headline: '  Welcome  ' } })
    const result = validateBlockTree([hero, columns(2)])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.tree[0]).toMatchObject({ variant: 'centered', props: { headline: 'Welcome' } })
    expect(result.tree[1]!.children).toHaveLength(2)
  })

  it('returns structural issues before anything else', () => {
    expect(issues([{ id: 'has space', type: 'hero', props: {} }])).toEqual([
      expect.objectContaining({ path: '0.id' })
    ])
    expect(issues('not a tree')).toHaveLength(1)
  })

  it('reports duplicate ids anywhere in the tree', () => {
    const grid = node('grid', { children: [node('hero', { id: 'same' })] })
    expect(issues([node('spacer', { id: 'same' }), grid])).toEqual([
      { path: '1.children.0.id', message: 'Duplicate block id "same" (also used at 0)' }
    ])
  })

  it('reports unknown types and variants', () => {
    expect(issues([node('hero', { type: 'nope' })])).toEqual([{ path: '0.type', message: 'Unknown block type "nope"' }])
    expect(issues([node('hero', { variant: 'sideways' })])[0]).toMatchObject({
      path: '0.variant',
      message: expect.stringContaining('Hero: unknown variant "sideways"')
    })
  })

  it('maps props issues to paths and readable messages', () => {
    const hero = node('hero', { props: { ...node('hero').props, headline: '' } })
    const faq = node('faq')
    const faqProps = faq.props as { items: { question: string }[] }
    faqProps.items = [{ ...faqProps.items[0]!, question: 'x'.repeat(201) }]
    const found = issues([hero, faq])
    expect(found).toContainEqual({ path: '0.props.headline', message: 'Hero: Headline is required' })
    expect(found).toContainEqual(expect.objectContaining({
      path: '1.props.items.0.question',
      message: expect.stringMatching(/^FAQ: Questions › 1 › Question: /)
    }))

    const { headline: _dropped, ...withoutHeadline } = node('hero').props
    expect(issues([node('hero', { props: withoutHeadline })])).toContainEqual({ path: '0.props.headline', message: 'Hero: Headline is required' })
    expect(issues([node('hero', { props: { ...node('hero').props, extra: 1 } })])[0]!.path).toBe('0.props')
  })

  it('enforces nesting rules', () => {
    expect(issues([node('hero', { children: [node('spacer')] })])).toContainEqual({ path: '0.children', message: 'Hero cannot contain other blocks' })
    expect(issues([node('column', { children: [] })])).toContainEqual({ path: '0', message: 'Column cannot be placed at the top level' })
    expect(issues([node('grid', { children: [node('section', { children: [] })] })]))
      .toContainEqual({ path: '0.children.0', message: 'Section can only be placed at the top level' })
    expect(issues([node('columns', { variant: '2', children: [node('column', { children: [] }), node('spacer')] })]))
      .toContainEqual({ path: '0.children.1', message: 'Columns cannot contain Spacer' })

    const nested = columns(2)
    nested.children![0]!.children = [columns(2)]
    expect(issues([nested])).toContainEqual({ path: '0.children.0.children.0', message: 'Columns cannot be placed inside another Columns' })
  })

  it('checks child counts per variant', () => {
    expect(issues([columns(3, '2')])).toContainEqual({ path: '0.children', message: 'Columns (2) must have exactly 2 child blocks, not 3' })
    expect(validateBlockTree([columns(3)]).ok).toBe(true)
  })

  it('limits depth and total size', () => {
    const deep = node('section', { children: [node('grid', { children: [node('spacer')] })] })
    expect(validateBlockTree([deep]).ok).toBe(true)
    expect(issues([deep], { maxDepth: 1 })).toContainEqual({ path: '0.children.0.children.0', message: 'Spacer: blocks may be nested at most 1 levels deep' })
    const many = Array.from({ length: 4 }, () => node('spacer'))
    expect(issues(many, { maxBlocks: 3 })[0]).toEqual({ path: '', message: 'A page may contain at most 3 blocks, this one has 4' })
  })

  it('collects every issue in one pass', () => {
    const found = issues([node('hero', { variant: 'x', props: {} }), node('spacer', { type: 'nope' })])
    expect(found.length).toBeGreaterThan(3)
  })
})

describe('canContain', () => {
  it('allows leaf blocks at the top level', () => {
    expect(canContain(null, 'hero')).toBe(true)
  })
  it('refuses blocks whose allowTopLevel is false at the top level (column)', () => {
    expect(canContain(null, 'column')).toBe(false)
  })
  it('refuses children for leaf blocks', () => {
    expect(canContain('hero', 'spacer')).toBe(false)
  })
  it('respects accepts lists (columns only accepts column)', () => {
    expect(canContain('columns', 'column')).toBe(true)
    expect(canContain('columns', 'hero')).toBe(false)
  })
  it('respects allowedParents (column only inside columns)', () => {
    expect(canContain('grid', 'column')).toBe(false)
  })
  it('refuses columns anywhere inside another columns block (noSelfNesting)', () => {
    expect(canContain('column', 'columns', ['section', 'columns'])).toBe(false)
    expect(canContain('column', 'columns', ['section'])).toBe(true)
  })
  it('refuses a section inside anything (top level only)', () => {
    expect(canContain('grid', 'section')).toBe(false)
    expect(canContain(null, 'section')).toBe(true)
  })
  it('returns false for unknown types', () => {
    expect(canContain(null, 'nope')).toBe(false)
    expect(canContain('nope', 'hero')).toBe(false)
  })
})

describe('bindings in data blocks', () => {
  const sourceFields = (source: string) => (source === 'collection:team' ? [{ name: 'name', kind: 'text' }, { name: 'photo', kind: 'image' }] : undefined)
  const heroBound = (headline: unknown) => node('hero', { props: { ...createBlockNode('hero').props, headline } })
  const list = (source: string, children: BlockNode[]) => node('list', { props: { source, parameters: {}, columns: '3', empty: '' }, children })

  it('accepts bindings to item fields inside a list and keeps them', () => {
    const result = validateBlockTree([list('collection:team', [heroBound({ bind: 'name' })])], { sourceFields })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.tree[0]!.children![0]!.props.headline).toEqual({ bind: 'name' })
  })

  it('refuses bindings outside a list, to unknown fields, or before a source is chosen', () => {
    expect(issues([heroBound({ bind: 'name' })], { sourceFields })[0]!.message).toMatch(/only show an item field inside a List/)
    expect(issues([list('collection:team', [heroBound({ bind: 'salary' })])], { sourceFields })[0]!.message).toMatch(/"salary"/)
    expect(issues([list('', [heroBound({ bind: 'name' })])], { sourceFields })[0]!.message).toMatch(/choose the list's data first/)
    expect(issues([list('collection:gone', [heroBound({ bind: 'name' })])], { sourceFields })[0]!.message).toMatch(/does not exist/)
  })

  it('refuses an item field that does not fit the block field (decision 0013)', () => {
    // An image in a headline, a text in an image.
    expect(issues([list('collection:team', [heroBound({ bind: 'photo' })])], { sourceFields })[0]!.message).toMatch(/cannot show "photo", a field of kind image/)
    const imageBound = node('hero', { props: { ...createBlockNode('hero').props, image: { bind: 'name' } } })
    expect(issues([list('collection:team', [imageBound])], { sourceFields })[0]!.message).toMatch(/cannot show "name"/)
    const photo = node('hero', { props: { ...createBlockNode('hero').props, image: { bind: 'photo' } } })
    expect(validateBlockTree([list('collection:team', [photo])], { sourceFields }).ok).toBe(true)
  })

  it('never nests a list in a list', () => {
    expect(issues([list('collection:team', [list('collection:team', [])])], { sourceFields })[0]!.message).toMatch(/List/)
  })
})
