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
    // ai users never get collection permissions directly; MCP goes through the `ai` option.
    expect(can(actor('ai'), 'collections.pages.read')).toBe(false)
  })

  it('rejects typos in collection actions at compile time', () => {
    // @ts-expect-error — not a registered action
    expect(can(actor('admin'), 'collections.pagez.read')).toBe(false)
  })
})
