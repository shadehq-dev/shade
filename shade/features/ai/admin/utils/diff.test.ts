import { describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../../blocks/types'
import { diffBlocks } from './diff'

const block = (id: string, props: Record<string, unknown> = {}, children?: BlockNode[]): BlockNode => ({ id, type: 'hero', variant: 'centered', props, ...(children ? { children } : {}) })

describe('diffBlocks', () => {
  it('finds added, removed, moved and changed blocks', () => {
    const before = [block('a', { headline: 'Hoi' }), block('b'), block('c')]
    const after = [block('c'), block('a', { headline: 'Hallo' }), block('d')]
    expect(diffBlocks(before, after).map(change => `${change.kind} ${change.block.id}${change.kind === 'changed' ? ` ${change.props.join(',')}` : ''}`)).toEqual([
      'moved c',
      'changed a headline',
      'moved a',
      'added d',
      'removed b'
    ])
  })

  it('sees nested changes and style changes, and nothing when equal', () => {
    const before = [block('s', {}, [block('x', { size: 'sm' })])]
    const after = [block('s', {}, [{ ...block('x', { size: 'sm' }), variant: 'split' }])]
    expect(diffBlocks(before, after)).toMatchObject([{ kind: 'changed', block: { id: 'x' }, props: [], variant: true }])
    expect(diffBlocks(before, before)).toEqual([])
  })
})
