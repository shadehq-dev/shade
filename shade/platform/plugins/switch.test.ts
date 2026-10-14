import { afterEach, describe, expect, it } from 'vitest'
import type { Action } from '../actions'
import { can, registerCollectionActions, resetPermissions } from '../permissions'
import { isAvailable, setOwnSite, setPluginSwitch } from './switch'

describe('without an own website (decision 0042)', () => {
  afterEach(() => {
    setOwnSite(true)
    setPluginSwitch([], [])
    resetPermissions()
  })

  it('switches off what only serves the own website, like a plugin that is off', () => {
    registerCollectionActions([{ slug: 'navigation' }, { slug: 'footer' }, { slug: 'posts' }] as never)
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
    expect(can(admin, 'pages.publish')).toBe(true)
    expect(can(admin, 'collections.posts.update' as Action)).toBe(true)
    expect(can(admin, 'media.upload')).toBe(true)

    setOwnSite(true)
    expect(can(admin, 'theme.update')).toBe(true)
  })
})
