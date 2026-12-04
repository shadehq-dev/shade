import { afterEach, describe, expect, it } from 'vitest'
import { isAvailable, isInstalledModuleOn, installedModuleOf, setCatalogSwitch, setCollectionOwners, setInstalledModuleSwitch } from '../../../kernel/modules/switch.ts'

describe('installedModuleOf (architecture review, bug 4)', () => {
  afterEach(() => {
    setInstalledModuleSwitch([], [])
    setCollectionOwners([])
  })

  it('gives a collection to the plugin with the longest matching name, so shop and shop-extra don’t collide', () => {
    setInstalledModuleSwitch(['shop', 'shop-extra'], ['shop-extra'])
    expect(installedModuleOf('shop-items')).toBe('shop')
    expect(installedModuleOf('shop-extra-items')).toBe('shop-extra')
    expect(installedModuleOf('shop-extra.read')).toBe('shop-extra')
    expect(isAvailable('shop-extra-items')).toBe(true)
    expect(isAvailable('shop-items')).toBe(false)
    expect(installedModuleOf('posts')).toBeUndefined()
    // A collection's action is not read by its name: its owner is recorded as it registers (`ownerOf`).
    expect(installedModuleOf('collections.shop-extra-items.read')).toBeUndefined()
  })

  it('gives a collection the content model recorded to its declarer before any name rule', () => {
    setInstalledModuleSwitch(['shop', 'shop-extra'], ['shop-extra'])
    setCollectionOwners([['shop-extra-notes', 'shop']])
    expect(installedModuleOf('shop-extra-notes')).toBe('shop')
    expect(isAvailable('shop-extra-notes')).toBe(false)
    // A slug it does not know still goes by name.
    expect(installedModuleOf('shop-extra-items')).toBe('shop-extra')
    setCollectionOwners([])
    expect(installedModuleOf('shop-extra-notes')).toBe('shop-extra')
  })

  it('hides nothing before the switch is set, with or without a recorded owner, as isInstalledModuleOn answers', () => {
    setInstalledModuleSwitch([], [])
    setCollectionOwners([['shop-items', 'shop']])
    expect(installedModuleOf('shop-items')).toBe('shop')
    expect(isAvailable('shop-items')).toBe(true)
    expect(isAvailable('shop-extra-items')).toBe(true)
    expect(isAvailable('shop.orders')).toBe(true)
    expect(isInstalledModuleOn('shop')).toBe(true)
  })
})

describe('isInstalledModuleOn (second architecture review)', () => {
  afterEach(() => setInstalledModuleSwitch([], []))

  it('is on for known plugins that are on, and off for names the catalog does not know', () => {
    // Not set (tests, scripts): nothing is off.
    expect(isInstalledModuleOn('anything')).toBe(true)
    setInstalledModuleSwitch(['shop', 'blog'], ['shop'])
    expect(isInstalledModuleOn('shop')).toBe(true)
    expect(isInstalledModuleOn('blog')).toBe(false)
    // A module that failed to load, or was removed: nothing of it stays reachable.
    expect(isInstalledModuleOn('ghost')).toBe(false)
    // No names: the switch is reset.
    setInstalledModuleSwitch([], [])
    expect(isInstalledModuleOn('ghost')).toBe(true)
  })

  it('is off for every name once set from an empty catalog: the last plugin removed leaves nothing on', () => {
    setCatalogSwitch([], [])
    expect(isInstalledModuleOn('ghost')).toBe(false)
    setCatalogSwitch(['shop'], ['shop'])
    expect(isInstalledModuleOn('shop')).toBe(true)
    expect(isInstalledModuleOn('ghost')).toBe(false)
  })
})
