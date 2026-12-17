import { can, decide, ownerOf, resetPermissions } from '../../../../../kernel/permissions.ts'
import type { ShadeModule } from '../../../../../kernel/modules/define.ts'
import { isAvailable, installedModuleOf, setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { clearCollections, getCollection, listCollections } from '../../../../../modules/content/entries/shared/index.ts'
import { registerContentModel } from '../../../../../modules/content/entries/server/content-model.ts'

const actor = (role: 'admin' | 'editor' | 'ai') => ({ role })

describe('registerContentModel', () => {
  afterEach(() => {
    registerContentModel()
    setInstalledModuleSwitch([], [])
    clearCollections()
    resetPermissions()
  })

  it('registers no built-in collection: core has none since the forms moved to a module (decision 0002 point 3)', () => {
    registerContentModel()
    expect(listCollections()).toEqual([])
    for (const slug of ['forms', 'pages', 'posts', 'navigation', 'footer']) expect(getCollection(slug), slug).toBeUndefined()
  })

  it('gives a module\'s collection to the module that declares it, whatever the collection or its slug says', () => {
    // `shop` declares a collection named like `shop-extra`'s, carrying a stray `plugin` of its own.
    const notes = { slug: 'shop-extra-notes', labels: { singular: 'Note', plural: 'Notes' }, fields: [{ name: 'title', kind: 'text' }], plugin: 'other' }
    registerContentModel([{ name: 'shop', collections: [notes] }, { name: 'shop-extra' }] as unknown as ShadeModule[])
    expect(ownerOf('collections.shop-extra-notes.read')).toEqual({ kind: 'package', name: 'shop' })
    expect(installedModuleOf('shop-extra-notes')).toBe('shop')
    // `shop` off and `shop-extra` on: its actions are refused and its data source and paths hidden alike.
    setInstalledModuleSwitch(['shop', 'shop-extra'], ['shop-extra'])
    expect(decide(actor('admin'), 'collections.shop-extra-notes.read')).toEqual({ allowed: false, reason: 'switched-off' })
    expect(isAvailable('shop-extra-notes')).toBe(false)
    // The other way round, both are open.
    setInstalledModuleSwitch(['shop', 'shop-extra'], ['shop'])
    expect(decide(actor('admin'), 'collections.shop-extra-notes.read')).toEqual({ allowed: true })
    expect(isAvailable('shop-extra-notes')).toBe(true)
    // A model without it forgets the record: the slug goes back to the name rule.
    registerContentModel()
    expect(installedModuleOf('shop-extra-notes')).toBe('shop-extra')
  })

  it('rejects typos in collection actions at compile time', () => {
    // @ts-expect-error — not a registered action
    expect(can(actor('admin'), 'collections.formz.read')).toBe(false)
  })
})
