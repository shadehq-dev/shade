import { can, resetPermissions } from '../../../../kernel/permissions.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { clearCollections, getCollection } from '../../../../features/entries/shared/index.ts'
import { registerContentModel } from '../../../../features/entries/server/content-model.ts'

const actor = (role: 'admin' | 'editor' | 'ai') => ({ role })

describe('registerContentModel', () => {
  afterEach(() => {
    clearCollections()
    resetPermissions()
  })

  it('registers the built-in collections and their permissions: forms, and nothing of a website (decision 0013)', () => {
    registerContentModel()
    expect(getCollection('forms')?.labels.plural).toBe('Forms')
    expect(can(actor('admin'), 'collections.forms.publish')).toBe(true)
    expect(can(actor('editor'), 'collections.forms.update')).toBe(true)
    expect(can(actor('ai'), 'collections.forms.read')).toBe(false)
    for (const slug of ['pages', 'posts', 'navigation', 'footer']) expect(getCollection(slug), slug).toBeUndefined()
  })

  it('rejects typos in collection actions at compile time', () => {
    // @ts-expect-error — not a registered action
    expect(can(actor('admin'), 'collections.formz.read')).toBe(false)
  })
})
