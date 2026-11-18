import { can, resetPermissions } from '../../../../kernel/permissions.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { clearCollections, getCollection, listCollections } from '../../../../features/entries/shared/index.ts'
import { registerContentModel } from '../../../../features/entries/server/content-model.ts'

const actor = (role: 'admin' | 'editor' | 'ai') => ({ role })

describe('registerContentModel', () => {
  afterEach(() => {
    clearCollections()
    resetPermissions()
  })

  it('registers no built-in collection: core has none since the forms moved to a plugin (decision 0049 point 3)', () => {
    registerContentModel()
    expect(listCollections()).toEqual([])
    for (const slug of ['forms', 'pages', 'posts', 'navigation', 'footer']) expect(getCollection(slug), slug).toBeUndefined()
  })

  it('rejects typos in collection actions at compile time', () => {
    // @ts-expect-error — not a registered action
    expect(can(actor('admin'), 'collections.formz.read')).toBe(false)
  })
})
