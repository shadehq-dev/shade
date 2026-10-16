import { afterEach, describe, expect, it } from 'vitest'
import type { Action } from '../actions'
import { can, registerCollectionActions, resetPermissions } from '../permissions'
import { isAvailable, pluginOf, setOwnSite, setPluginSwitch } from './switch'

describe('without an own website (decision 0042)', () => {
  afterEach(() => {
    setOwnSite(true)
    setPluginSwitch([], [])
    resetPermissions()
  })

  it('switches off what only serves the own website, like a plugin that is off', () => {
    registerCollectionActions([{ slug: 'navigation' }, { slug: 'footer' }, { slug: 'posts' }, { slug: 'pages' }] as never)
    const admin = { role: 'admin' as const }
    expect(can(admin, 'theme.update')).toBe(true)

    setOwnSite(false)
    for (const id of ['theme.update', 'theme.read', 'redirects.manage', 'collections.navigation.update', 'collections.footer.read', 'navigation', 'footer']) {
      expect(isAvailable(id)).toBe(false)
    }
    expect(can(admin, 'theme.update')).toBe(false)
    expect(can(admin, 'redirects.read')).toBe(false)
    expect(can(admin, 'collections.navigation.update' as Action)).toBe(false)
    // Content, media and the rest stay.
    expect(can(admin, 'collections.pages.publish' as Action)).toBe(true)
    expect(can(admin, 'collections.posts.update' as Action)).toBe(true)
    expect(can(admin, 'media.upload')).toBe(true)

    setOwnSite(true)
    expect(can(admin, 'theme.update')).toBe(true)
  })
})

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
