import { afterEach, describe, expect, it } from 'vitest'
import { isAvailable, isPluginOn, pluginOf, setCatalogSwitch, setCollectionOwners, setPluginSwitch } from '../../../kernel/plugins/switch.ts'

describe('pluginOf (architecture review, bug 4)', () => {
  afterEach(() => {
    setPluginSwitch([], [])
    setCollectionOwners([])
  })

  it('gives a collection to the plugin with the longest matching name, so shop and shop-extra don’t collide', () => {
    setPluginSwitch(['shop', 'shop-extra'], ['shop-extra'])
    expect(pluginOf('shop-items')).toBe('shop')
    expect(pluginOf('shop-extra-items')).toBe('shop-extra')
    expect(pluginOf('shop-extra.read')).toBe('shop-extra')
    expect(isAvailable('shop-extra-items')).toBe(true)
    expect(isAvailable('shop-items')).toBe(false)
    expect(pluginOf('posts')).toBeUndefined()
    // A collection's action is not read by its name: its owner is recorded as it registers (`ownerOf`).
    expect(pluginOf('collections.shop-extra-items.read')).toBeUndefined()
  })

  it('gives a collection the content model recorded to its declarer before any name rule', () => {
    setPluginSwitch(['shop', 'shop-extra'], ['shop-extra'])
    setCollectionOwners([['shop-extra-notes', 'shop']])
    expect(pluginOf('shop-extra-notes')).toBe('shop')
    expect(isAvailable('shop-extra-notes')).toBe(false)
    // A slug it does not know still goes by name.
    expect(pluginOf('shop-extra-items')).toBe('shop-extra')
    setCollectionOwners([])
    expect(pluginOf('shop-extra-notes')).toBe('shop-extra')
  })

  it('hides nothing before the switch is set, with or without a recorded owner, as isPluginOn answers', () => {
    setPluginSwitch([], [])
    setCollectionOwners([['shop-items', 'shop']])
    expect(pluginOf('shop-items')).toBe('shop')
    expect(isAvailable('shop-items')).toBe(true)
    expect(isAvailable('shop-extra-items')).toBe(true)
    expect(isAvailable('shop.orders')).toBe(true)
    expect(isPluginOn('shop')).toBe(true)
  })
})

describe('isPluginOn (second architecture review)', () => {
  afterEach(() => setPluginSwitch([], []))

  it('is on for known plugins that are on, and off for names the catalog does not know', () => {
    // Not set (tests, scripts): nothing is off.
    expect(isPluginOn('anything')).toBe(true)
    setPluginSwitch(['shop', 'blog'], ['shop'])
    expect(isPluginOn('shop')).toBe(true)
    expect(isPluginOn('blog')).toBe(false)
    // A plugin that failed to load, or was removed: nothing of it stays reachable.
    expect(isPluginOn('ghost')).toBe(false)
    // No names: the switch is reset.
    setPluginSwitch([], [])
    expect(isPluginOn('ghost')).toBe(true)
  })

  it('is off for every name once set from an empty catalog: the last plugin removed leaves nothing on', () => {
    setCatalogSwitch([], [])
    expect(isPluginOn('ghost')).toBe(false)
    setCatalogSwitch(['shop'], ['shop'])
    expect(isPluginOn('shop')).toBe(true)
    expect(isPluginOn('ghost')).toBe(false)
  })
})
