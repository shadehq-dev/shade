import { describe, expect, it } from 'vitest'
import type { BlockNode } from '@shadestack/core/schema'
import { prepareBlocks } from './blocks'

const hero = { id: 'h1', type: 'hero', variant: 'centered', props: { headline: 'Welkom' } } as BlockNode
const columns = { id: 'c1', type: 'columns', variant: '2', props: {}, children: [{ id: 'col', type: 'column', props: {}, children: [hero] }] } as unknown as BlockNode
const offer = { id: 'o1', type: 'shop.offer', props: { product: 'Zeilcursus' } } as BlockNode
const templates = { 'shop.offer': [{ id: 'cta', type: 'cta', variant: 'card', props: { headline: 'Nu: {{product}}' } }] as BlockNode[] }

describe('prepareBlocks (decision 0017)', () => {
  it('keeps the tree, and marks every block for the editor only in the preview', () => {
    const plain = prepareBlocks([columns])
    expect(plain[0]).toMatchObject({ id: 'c1', type: 'columns', children: [{ type: 'column', children: [{ type: 'hero', props: { headline: 'Welkom' } }] }] })
    expect(plain[0]!.selectId).toBeUndefined()
    const preview = prepareBlocks([columns], { preview: true })
    expect(preview[0]!.children[0]!.children[0]!.selectId).toBe('h1')
  })

  it('renders a block built from existing blocks as its template, selected as a whole', () => {
    const [block] = prepareBlocks([offer], { templates, preview: true })
    expect(block).toMatchObject({ id: 'o1', type: '#template', selectId: 'o1' })
    expect(block!.children).toEqual([{ id: 'o1-0', type: 'cta', variant: 'card', props: { headline: 'Nu: Zeilcursus' }, children: [] }])
    // Without its template (its plugin is off) it stays as it is: the renderer skips unknown types.
    expect(prepareBlocks([offer])[0]!.type).toBe('shop.offer')
  })
})
