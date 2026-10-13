import type { Actor } from '../features/users/shared/auth'
import { ACTIONS, type Action } from './actions'
import { afterEach, describe, expect, it } from 'vitest'
import { assertCan, can, registerActions, resetPermissions, ROLE_PERMISSIONS } from './permissions'
import { ShadeError } from './errors'

const actor = (role: Actor['role']): Actor => ({ id: '00000000-0000-4000-8000-000000000000', role, name: role })

describe('ai role', () => {
  const ai = actor('ai')

  it.each(ACTIONS.filter(a => a.endsWith('.publish')))('cannot %s', (action) => {
    expect(can(ai, action)).toBe(false)
  })

  it.each(ACTIONS.filter(a => a.endsWith('.delete')))('cannot %s', (action) => {
    expect(can(ai, action)).toBe(false)
  })

  it.each<Action>(['users.manage', 'tokens.manage', 'settings.update', 'theme.update', 'deploy.trigger', 'media.upload'])(
    'cannot %s',
    (action) => {
      expect(can(ai, action)).toBe(false)
    }
  )

  it('can read and draft pages', () => {
    expect(can(ai, 'pages.read')).toBe(true)
    expect(can(ai, 'pages.update')).toBe(true)
  })
})

describe('editor role', () => {
  const editor = actor('editor')

  it.each<Action>(['users.read', 'users.manage', 'tokens.manage', 'settings.update', 'theme.update', 'audit.read'])(
    'cannot %s',
    (action) => {
      expect(can(editor, action)).toBe(false)
    }
  )

  it('can publish and delete content', () => {
    expect(can(editor, 'pages.publish')).toBe(true)
    expect(can(editor, 'pages.delete')).toBe(true)
    expect(can(editor, 'media.delete')).toBe(true)
  })
})

describe('admin role', () => {
  it('can do everything', () => {
    expect(ROLE_PERMISSIONS.admin).toEqual(ACTIONS)
    for (const action of ACTIONS) expect(can(actor('admin'), action)).toBe(true)
  })
})

describe('read tokens', () => {
  it('only read, whatever the owner may do', () => {
    const token = { ...actor('admin'), readOnly: true as const }
    for (const action of ACTIONS) expect(can(token, action)).toBe(action.endsWith('.read'))
    expect(() => assertCan(token, 'users.manage')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(can({ ...actor('ai'), readOnly: true }, 'deploy.read')).toBe(false) // never more than the role
  })
})

describe('assertCan', () => {
  it('throws UNAUTHORIZED for anonymous callers', () => {
    expect(() => assertCan(null, 'pages.read')).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  })

  it('throws FORBIDDEN when the role lacks the action', () => {
    expect(() => assertCan(actor('ai'), 'pages.publish')).toThrow(ShadeError)
    expect(() => assertCan(actor('ai'), 'pages.publish')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
  })

  it('passes silently when allowed', () => {
    expect(() => assertCan(actor('editor'), 'pages.publish')).not.toThrow()
  })
})

// A test-only module action, added the same way a real module does it.
declare module './actions' {
  interface ActionRegistry {
    'test-module.things.read': true
    'test-module.things.manage': true
  }
}

describe('registerActions (modules)', () => {
  afterEach(() => resetPermissions())

  it('grants module actions to admin automatically and to other roles only when listed', () => {
    registerActions('test-module', ['test-module.things.read', 'test-module.things.manage'], {
      editor: ['test-module.things.read']
    })
    expect(can(actor('admin'), 'test-module.things.manage')).toBe(true)
    expect(can(actor('editor'), 'test-module.things.read')).toBe(true)
    expect(can(actor('editor'), 'test-module.things.manage')).toBe(false)
    expect(can(actor('ai'), 'test-module.things.read')).toBe(false)
  })

  it('denies unregistered module actions, even for admin', () => {
    expect(can(actor('admin'), 'test-module.things.read')).toBe(false)
  })

  it('refuses actions outside the module namespace and duplicates', () => {
    // @ts-expect-error — the type system already rejects foreign namespaces
    expect(() => registerActions('other', ['test-module.things.read'])).toThrow()
    registerActions('test-module', ['test-module.things.read'])
    expect(() => registerActions('test-module', ['test-module.things.read'])).toThrow()
  })
})
