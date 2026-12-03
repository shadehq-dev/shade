import { afterEach, describe, expect, it } from 'vitest'
import { isAvailable, isPluginOn, pluginOf, setCatalogSwitch, setPluginSwitch } from '../../../kernel/plugins/switch.ts'

describe('pluginOf (architecture review, bug 4)', () => {
  afterEach(() => setPluginSwitch([], []))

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
