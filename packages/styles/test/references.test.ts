import { describe, expect, it } from 'vitest'
import { styleReferences } from '../src/references.ts'
import { siteStyles, valid } from './testing/helpers.ts'

describe('styleReferences', () => {
  it('says which classes are missing or unused, and which local styles lost their node', () => {
    const styles = valid(siteStyles())
    expect(styleReferences(styles, { classes: ['card', 'button', 'ghost'], trees: [{ treeId: 'page-1', nodeIds: ['hero01'] }] })).toEqual({ missingClasses: ['ghost'], unusedClasses: ['card-grid'], orphanLocalStyles: [] })
    expect(styleReferences(styles, { classes: new Set(['card-grid', 'card', 'button']), trees: [] }).orphanLocalStyles).toEqual([{ treeId: 'page-1', nodeId: 'hero01' }])
  })

  it('keeps node ids apart per tree: the same id in another tree is not the styled node', () => {
    const styles = valid(siteStyles())
    expect(styleReferences(styles, { classes: [], trees: [{ treeId: 'page-2', nodeIds: ['hero01'] }] }).orphanLocalStyles).toEqual([{ treeId: 'page-1', nodeId: 'hero01' }])
    expect(styleReferences(styles, { classes: [], trees: [{ treeId: 'page-2', nodeIds: ['hero01'] }, { treeId: 'page-1', nodeIds: ['a', 'hero01'] }] }).orphanLocalStyles).toEqual([])
  })
})
