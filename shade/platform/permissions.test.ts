import type { Actor } from '../features/users/shared/auth'
import { CORE_ACTIONS, type Action } from './actions'
import { afterEach, describe, expect, it } from 'vitest'
import { assertCan, can, registerActions, registerCollectionActions, resetPermissions, ROLE_PERMISSIONS } from './permissions'
import { ShadeError } from './errors'
import { builtinCollections } from '../features/entries/shared'

const actor = (role: Actor['role']): Actor => ({ id: '00000000-0000-4000-8000-000000000000', role, name: role })

describe('ai role', () => {
  const ai = actor('ai')

  it.each(CORE_ACTIONS.filter(a => a.endsWith('.publish')))('cannot %s', (action) => {
    expect(can(ai, action)).toBe(false)
  })

  it.each(CORE_ACTIONS.filter(a => a.endsWith('.delete')))('cannot %s', (action) => {
    expect(can(ai, action)).toBe(false)
  })

  it.each<Action>(['users.manage', 'tokens.manage', 'settings.update', 'theme.update', 'deploy.trigger', 'media.upload'])(
    'cannot %s',
    (action) => {
      expect(can(ai, action)).toBe(false)
    }
  )

  it('can read the site and draft pages, like any collection that grants it (cleanup step 4)', () => {
    expect(can(ai, 'site.read')).toBe(true)
    registerCollectionActions(builtinCollections)
    try {
      expect(can(ai, 'collections.pages.read' as Action)).toBe(true)
      expect(can(ai, 'collections.pages.update' as Action)).toBe(true)
      expect(can(ai, 'collections.pages.publish' as Action)).toBe(false)
    } finally {
      resetPermissions()
    }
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
    registerCollectionActions(builtinCollections)
    try {
      expect(can(editor, 'collections.pages.publish' as Action)).toBe(true)
      expect(can(editor, 'collections.pages.delete' as Action)).toBe(true)
      expect(can(editor, 'media.delete')).toBe(true)
    } finally {
      resetPermissions()
    }
  })
})

describe('data tokens (decision 0041)', () => {
  it('reach only their collections, read or write, within the role of their owner', () => {
    registerCollectionActions([{ slug: 'posts' }, { slug: 'forms' }] as never)
    try {
      const writer = { role: 'editor' as const, grants: { posts: 'write' as const } }
      const reader = { role: 'admin' as const, grants: { posts: 'read' as const } }
      expect(can(writer, 'collections.posts.update' as Action)).toBe(true)
      expect(can(writer, 'collections.posts.publish' as Action)).toBe(true)
      expect(can(writer, 'collections.forms.read' as Action)).toBe(false)
      expect(can(writer, 'site.read')).toBe(false)
      expect(can(writer, 'media.upload')).toBe(false)
      // An admin's token with a read grant reads that collection and nothing more.
      expect(can(reader, 'collections.posts.read' as Action)).toBe(true)
      expect(can(reader, 'collections.posts.create' as Action)).toBe(false)
      expect(can(reader, 'users.manage')).toBe(false)
      // Still within the owner's role: an ai user's write grant never publishes.
      expect(can({ role: 'ai', grants: { posts: 'write' } }, 'collections.posts.publish' as Action)).toBe(false)
    } finally {
      resetPermissions()
    }
  })
})

describe('admin role', () => {
  it('can do everything', () => {
    expect(ROLE_PERMISSIONS.admin).toEqual(CORE_ACTIONS)
    // Except reporting builds: that is the build token's alone.
    for (const action of CORE_ACTIONS) expect(can(actor('admin'), action), action).toBe(action !== 'deploy.report')
  })
})

describe('read tokens', () => {
  it('only read, whatever the owner may do', () => {
    const token = { ...actor('admin'), readOnly: true as const }
    for (const action of CORE_ACTIONS) expect(can(token, action)).toBe(action.endsWith('.read'))
    expect(() => assertCan(token, 'users.manage')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(can({ ...actor('ai'), readOnly: true }, 'deploy.read')).toBe(false) // never more than the role
  })

  it('never report builds; only a build token does', () => {
    expect(can({ ...actor('admin'), readOnly: true }, 'deploy.report')).toBe(false)
    expect(can(actor('admin'), 'deploy.report')).toBe(false) // a session is not a build either
    expect(can(actor('editor'), 'deploy.report')).toBe(false)
    const build = { ...actor('admin'), readOnly: true as const, build: true as const }
    for (const action of CORE_ACTIONS) expect(can(build, action), action).toBe(action.endsWith('.read') || action === 'deploy.report')
    expect(can({ ...actor('editor'), readOnly: true, build: true }, 'deploy.report')).toBe(true)
    expect(can({ ...actor('ai'), readOnly: true, build: true }, 'deploy.report')).toBe(false) // never more than the role
  })
})

describe('assertCan', () => {
  it('throws UNAUTHORIZED for anonymous callers', () => {
    expect(() => assertCan(null, 'site.read')).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
  })

  it('throws FORBIDDEN when the role lacks the action', () => {
    expect(() => assertCan(actor('ai'), 'media.delete')).toThrow(ShadeError)
    expect(() => assertCan(actor('ai'), 'media.delete')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
  })

  it('passes silently when allowed', () => {
    expect(() => assertCan(actor('editor'), 'media.delete')).not.toThrow()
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

describe('collection actions', () => {
  afterEach(() => resetPermissions())

  it('adds the actions of collections registered later, keeping the earlier ones (the admin adds packages’ later)', () => {
    registerCollectionActions([{ slug: 'posts' }] as never)
    registerCollectionActions([{ slug: 'shop-items' }] as never)
    expect(can({ role: 'editor' }, 'collections.posts.update' as Action)).toBe(true)
    expect(can({ role: 'editor' }, 'collections.shop-items.update' as Action)).toBe(true)
  })
})
