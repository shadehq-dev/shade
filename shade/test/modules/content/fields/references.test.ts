import { describe, expect, it } from 'vitest'
import { findEntryLinks, findMediaReferences, walkJson } from '../../../../modules/content/fields/references.ts'

describe('references in stored values (review foundation 15)', () => {
  it('finds links and media in document order, with their dotted locations', () => {
    const value = { nodes: [{ src: { mediaId: 'm1' }, link: { kind: 'entry', collection: 'pages', id: 'p1' } }, { src: { mediaId: 'm2' } }] }
    expect(findMediaReferences(value)).toEqual([{ mediaId: 'm1', location: 'nodes.0.src' }, { mediaId: 'm2', location: 'nodes.1.src' }])
    expect(findEntryLinks(value, 'data')).toEqual([{ collection: 'pages', id: 'p1', location: 'data.nodes.0.link' }])
  })

  it('walks a value nested deeper than the call stack allows', () => {
    let deep: unknown = { mediaId: 'bottom' }
    for (let level = 0; level < 20_000; level++) deep = { child: deep }
    let seen = 0
    walkJson(deep, () => void seen++)
    expect(seen).toBe(20_001)
    expect(findMediaReferences(deep)).toHaveLength(1)
  })
})
