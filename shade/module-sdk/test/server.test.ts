import { afterEach, describe, expect, it } from 'vitest'
import { registerActions, resetPermissions } from '../../kernel/permissions.ts'
import { setCustomRoles } from '../../modules/team/team/shared/roles.ts'
import { assertModuleDash } from '../server.ts'

/*
 * What a module's settings section saves through (decision 0012): only admins configure modules, whatever the
 * module's own actions, which editors and custom roles can hold.
 */

afterEach(() => {
  resetPermissions()
  setCustomRoles([])
})

describe('assertModuleDash', () => {
  it('lets admins through, and refuses everyone else, the module’s own actions or not', () => {
    registerActions('shop', { 'shop.manage': [] } as never, { editor: ['shop.manage'] as never[] })
    setCustomRoles([{ key: 'shop-keeper', actions: ['shop.manage', 'settings.read', 'settings.update'] }])
    expect(() => assertModuleDash({ actor: { id: 'a', role: 'admin', name: 'Ada' } })).not.toThrow()
    expect(() => assertModuleDash({ actor: { id: 'e', role: 'editor', name: 'Eva' } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(() => assertModuleDash({ actor: { id: 'c', role: 'editor', name: 'Cas', customRole: 'shop-keeper' } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(() => assertModuleDash({ actor: { id: 'p', role: 'package', name: 'package:shop', plugin: 'shop' } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(() => assertModuleDash({ actor: { id: 'r', role: 'admin', name: 'Token', token: { kind: 'read', actions: [] } } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(() => assertModuleDash({ actor: null })).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  })
})
