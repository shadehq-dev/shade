import { describe, expect, it } from 'vitest'
import { styleReferences } from './references'
import { siteStyles, valid } from './test-helpers'

describe('styleReferences', () => {
  it('says which classes are missing or unused, and which local styles lost their node', () => {
    const styles = valid(siteStyles())
    expect(styleReferences(styles, { classes: ['card', 'button', 'ghost'], nodeIds: ['hero01'] })).toEqual({ missingClasses: ['ghost'], unusedClasses: ['card-grid'], orphanLocalStyles: [] })
    expect(styleReferences(styles, { classes: new Set(['card-grid', 'card', 'button']), nodeIds: [] }).orphanLocalStyles).toEqual(['hero01'])
  })
})
