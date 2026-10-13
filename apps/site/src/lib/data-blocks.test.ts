import '@shadecms/shade/blocks'
import { describe, expect, it } from 'vitest'
import type { BlockNode } from '@shadecms/shade/schema'
import { dataBlocksIn } from './data-blocks'

const node = (id: string, type: string, props: Record<string, unknown> = {}, children?: BlockNode[]): BlockNode =>
  ({ id, type, variant: 'cards', props, ...(children ? { children } : {}) }) as BlockNode

describe('dataBlocksIn', () => {
  it('finds data blocks with a source at any depth, also inside a List', () => {
    const tree = [
      node('list', 'list', { source: 'collection:posts' }, [node('cards', 'cards', { source: 'collection:pages' }), node('text', 'rich-text')]),
      node('section', 'section', {}, [node('nested', 'cards', { source: 'collection:posts' })]),
      node('unset', 'cards', { source: '' })
    ]
    expect(dataBlocksIn(tree).map(found => found.id)).toEqual(['list', 'cards', 'nested'])
  })
})
