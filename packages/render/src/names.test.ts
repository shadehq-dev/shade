import { TAGS } from '@shadestack/tree'
import { describe, expect, it } from 'vitest'
import { HTML_VOID_ELEMENTS, VOID_TAGS } from './names'

describe('void tags', () => {
  // names.ts imports nothing (the islands load it in the browser), so its list is held to the tree's here.
  it('are the tree\'s tags without content, every one of them', () => {
    const tree = Object.entries(TAGS).filter(([, spec]) => spec.content === 'none').map(([tag]) => tag).sort()
    expect([...VOID_TAGS].sort()).toEqual(tree)
  })

  it('are all void in HTML too', () => {
    for (const tag of VOID_TAGS) expect(HTML_VOID_ELEMENTS.has(tag), tag).toBe(true)
  })
})
