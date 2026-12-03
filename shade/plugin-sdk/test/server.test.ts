import { afterEach, describe, expect, it } from 'vitest'
import { registerActions, resetPermissions } from '../../kernel/permissions.ts'
import { setCustomRoles } from '../../features/team/shared/roles.ts'
import { assertPluginAdmin } from '../server.ts'

/*
 * What a plugin's settings section saves through (decision 0012): only admins configure plugins, whatever the
 * plugin's own actions, which editors and custom roles can hold.
 */

afterEach(() => {
  resetPermissions()
  setCustomRoles([])
})

describe('assertPluginAdmin', () => {
  it('lets admins through, and refuses everyone else, the plugin’s own actions or not', () => {
    registerActions('shop', { 'shop.manage': [] } as never, { editor: ['shop.manage'] as never[] })
    setCustomRoles([{ key: 'shop-keeper', actions: ['shop.manage', 'settings.read', 'settings.update'] }])
    expect(() => assertPluginAdmin({ actor: { id: 'a', role: 'admin', name: 'Ada' } })).not.toThrow()
    expect(() => assertPluginAdmin({ actor: { id: 'e', role: 'editor', name: 'Eva' } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(() => assertPluginAdmin({ actor: { id: 'c', role: 'editor', name: 'Cas', customRole: 'shop-keeper' } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(() => assertPluginAdmin({ actor: { id: 'p', role: 'plugin', name: 'plugin:shop', plugin: 'shop' } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(() => assertPluginAdmin({ actor: { id: 'r', role: 'admin', name: 'Token', token: { kind: 'read', actions: [] } } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(() => assertPluginAdmin({ actor: null })).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  })
})
