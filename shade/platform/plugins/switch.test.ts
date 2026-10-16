import { afterEach, describe, expect, it } from 'vitest'
import { isAvailable, pluginOf, setPluginSwitch } from './switch'

describe('pluginOf (architecture review, bug 4)', () => {
  afterEach(() => setPluginSwitch([], []))

  it('gives a collection to the plugin with the longest matching name, so shop and shop-extra don’t collide', () => {
    setPluginSwitch(['shop', 'shop-extra'], ['shop-extra'])
    expect(pluginOf('shop-items')).toBe('shop')
    expect(pluginOf('shop-extra-items')).toBe('shop-extra')
    expect(pluginOf('collections.shop-extra-items.read')).toBe('shop-extra')
    expect(pluginOf('shop-extra.read')).toBe('shop-extra')
    expect(isAvailable('shop-extra-items')).toBe(true)
    expect(isAvailable('shop-items')).toBe(false)
    expect(pluginOf('posts')).toBeUndefined()
  })
})
