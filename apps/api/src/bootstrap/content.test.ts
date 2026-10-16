import { can, resetPermissions } from '@shadecms/shade/core/permissions'
import { afterEach, describe, expect, it } from 'vitest'
import { clearCollections, getCollection } from '@shadecms/shade/collections'
import { registerContentModel } from './content'

const actor = (role: 'admin' | 'editor' | 'ai') => ({ role })

describe('registerContentModel', () => {
  afterEach(() => {
    clearCollections()
    resetPermissions()
  })

  it('registers the built-in collections and their permissions', () => {
    registerContentModel()
    expect(getCollection('pages')?.labels.plural).toBe('Pages')
    expect(can(actor('admin'), 'collections.footer.publish')).toBe(true)
    expect(can(actor('editor'), 'collections.navigation.update')).toBe(true)
    // Pages are a collection like any other (cleanup step 4): the ai role reads and drafts them, a person publishes.
    expect(can(actor('ai'), 'collections.pages.update')).toBe(true)
    expect(can(actor('ai'), 'collections.pages.publish')).toBe(false)
  })

  it('rejects typos in collection actions at compile time', () => {
    // @ts-expect-error — not a registered action
    expect(can(actor('admin'), 'collections.pagez.read')).toBe(false)
  })
})
