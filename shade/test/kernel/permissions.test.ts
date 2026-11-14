import { CreateTeamMemberInput, UpdateTeamMemberInput, type Actor } from '../../features/team/shared/auth.ts'
import { CORE_ACTIONS, type Action } from '../../kernel/actions.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { assertCan, assertSignedIn, can, canOnEntry, customRoleOf, entryLimitOf, entryLimitProblem, fieldRuleProblem, fieldRulesOf, registerActions, registerCollectionActions, resetPermissions, ROLE_PERMISSIONS, setCustomRoles, setPluginGrants, SYSTEM_ACTIONS } from '../../kernel/permissions.ts'
import { isAssignable } from '../../features/team/shared/roles.ts'
import { pluginActor, systemActor } from '../../kernel/actor.ts'
import { ShadeError } from '../../kernel/errors.ts'
// Collections with a site's pages (decision 0013: no longer built in): the entry-probe fixture's.
import { probeCollections } from '../testing/fixtures/plugins/entry-probe/shared/collections.ts'

const actor = (role: Actor['role']): Actor => ({ id: '00000000-0000-4000-8000-000000000000', role, name: role })

describe('ai role', () => {
  const ai = actor('ai')

  it.each(CORE_ACTIONS.filter(a => a.endsWith('.publish')))('cannot %s', (action) => {
    expect(can(ai, action)).toBe(false)
  })

  it.each(CORE_ACTIONS.filter(a => a.endsWith('.delete')))('cannot %s', (action) => {
    expect(can(ai, action)).toBe(false)
  })

  it.each<Action>(['team.manage', 'tokens.manage', 'settings.update', 'rebuild.trigger', 'rebuild.request', 'media.upload'])(
    'cannot %s',
    (action) => {
      expect(can(ai, action)).toBe(false)
    }
  )

  it('can read the site and draft pages, like any collection that grants it (cleanup step 4)', () => {
    expect(can(ai, 'content.read')).toBe(true)
    registerCollectionActions(probeCollections)
    try {
      expect(can(ai, 'collections.entry-probe-pages.read' as Action)).toBe(true)
      expect(can(ai, 'collections.entry-probe-pages.update' as Action)).toBe(true)
      expect(can(ai, 'collections.entry-probe-pages.publish' as Action)).toBe(false)
    } finally {
      resetPermissions()
    }
  })
})

describe('editor role', () => {
  const editor = actor('editor')

  it.each<Action>(['team.read', 'team.manage', 'tokens.manage', 'settings.update', 'plugins.manage', 'audit.read'])(
    'cannot %s',
    (action) => {
      expect(can(editor, action)).toBe(false)
    }
  )

  it('can publish and delete content', () => {
    registerCollectionActions(probeCollections)
    try {
      expect(can(editor, 'collections.entry-probe-pages.publish' as Action)).toBe(true)
      expect(can(editor, 'collections.entry-probe-pages.delete' as Action)).toBe(true)
      expect(can(editor, 'media.delete')).toBe(true)
    } finally {
      resetPermissions()
    }
  })
})

describe('data tokens (decision 0006)', () => {
  it('reach only their collections, read or write, within the role of their owner', () => {
    registerCollectionActions([{ slug: 'posts' }, { slug: 'forms' }] as never)
    try {
      const writer = { role: 'editor' as const, grants: { posts: 'write' as const } }
      const reader = { role: 'admin' as const, grants: { posts: 'read' as const } }
      expect(can(writer, 'collections.posts.update' as Action)).toBe(true)
      expect(can(writer, 'collections.posts.publish' as Action)).toBe(true)
      expect(can(writer, 'collections.forms.read' as Action)).toBe(false)
      expect(can(writer, 'content.read')).toBe(false)
      expect(can(writer, 'media.upload')).toBe(false)
      // An admin's token with a read grant reads that collection and nothing more.
      expect(can(reader, 'collections.posts.read' as Action)).toBe(true)
      expect(can(reader, 'collections.posts.create' as Action)).toBe(false)
      expect(can(reader, 'team.manage')).toBe(false)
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
    for (const action of CORE_ACTIONS) expect(can(actor('admin'), action), action).toBe(action !== 'build.report')
  })
})

describe('read tokens', () => {
  it('only read, whatever the owner may do', () => {
    const token = { ...actor('admin'), readOnly: true as const }
    for (const action of CORE_ACTIONS) expect(can(token, action)).toBe(action.endsWith('.read'))
    expect(() => assertCan(token, 'team.manage')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(can({ ...actor('ai'), readOnly: true }, 'rebuild.read')).toBe(false) // never more than the role
  })

  it('never report builds; only a build token does', () => {
    expect(can({ ...actor('admin'), readOnly: true }, 'build.report')).toBe(false)
    expect(can(actor('admin'), 'build.report')).toBe(false) // a session is not a build either
    expect(can(actor('editor'), 'build.report')).toBe(false)
    const build = { ...actor('admin'), readOnly: true as const, build: true as const }
    for (const action of CORE_ACTIONS) expect(can(build, action), action).toBe(action.endsWith('.read') || action === 'build.report')
    expect(can({ ...actor('editor'), readOnly: true, build: true }, 'build.report')).toBe(true)
    expect(can({ ...actor('ai'), readOnly: true, build: true }, 'build.report')).toBe(false) // never more than the role
  })
})

describe('assertCan', () => {
  it('throws UNAUTHORIZED for anonymous callers', () => {
    expect(() => assertCan(null, 'content.read')).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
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
declare module '../../kernel/actions' {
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

describe('plugin actors (decision 0008)', () => {
  afterEach(() => resetPermissions())

  it('hold nothing by default, and are refused with what to declare', () => {
    expect(ROLE_PERMISSIONS.plugin).toEqual([])
    for (const action of CORE_ACTIONS) expect(can(pluginActor('quiet'), action)).toBe(false)
    expect(() => assertCan(pluginActor('quiet'), 'media.read')).toThrow('Plugin "quiet" may not perform "media.read": it is not in the manifest\'s uses')
  })

  it('hold exactly what their plugin was granted, and never what stays with admins', () => {
    registerCollectionActions([{ slug: 'posts' }] as never)
    setPluginGrants('reader', ['collections.posts.read', 'media.read'])
    expect(can(pluginActor('reader'), 'collections.posts.read' as Action)).toBe(true)
    expect(can(pluginActor('reader'), 'media.read')).toBe(true)
    expect(can(pluginActor('reader'), 'collections.posts.update' as Action)).toBe(false)
    expect(() => setPluginGrants('reader', ['team.manage'])).toThrow('"team.manage" can never be granted to a plugin')
    expect(() => setPluginGrants('reader', ['collections.nope.read'])).toThrow('is not an action SHADE knows')
    // A refused grant changes nothing.
    expect(can(pluginActor('reader'), 'media.read')).toBe(true)
  })

  it('are never given actions through a plugin\'s or a collection\'s default grants', () => {
    expect(() => registerActions('lavish', ['lavish.things.read' as never], { plugin: ['lavish.things.read'] } as never)).toThrow('Cannot grant actions to the plugin role')
    registerCollectionActions([{ slug: 'notes', access: { plugin: ['read'], editor: ['read'] } }] as never)
    expect(can(pluginActor('lavish'), 'collections.notes.read' as Action)).toBe(false)
  })
})

describe('the system actor (decision 0006 point 14)', () => {
  afterEach(() => resetPermissions())
  const system = systemActor('retention')

  it('is named for its work in the audit log', () => {
    expect(system).toMatchObject({ role: 'system', name: 'system: retention' })
  })

  it('holds exactly SYSTEM_ACTIONS of core\'s actions', () => {
    for (const action of CORE_ACTIONS) expect(can(system, action), action).toBe((SYSTEM_ACTIONS as readonly string[]).includes(action))
    expect(() => assertCan(system, 'team.manage')).toThrow('Core\'s own work (system: retention) may not perform "team.manage": it is not in SYSTEM_ACTIONS')
  })

  it('reads every collection but never writes, publishes or deletes, and gets no plugin\'s actions', () => {
    registerCollectionActions(probeCollections)
    registerActions('probe', ['probe.read' as never], { editor: ['probe.read' as never] })
    const slug = probeCollections[0]!.slug
    expect(can(system, `collections.${slug}.read` as Action)).toBe(true)
    for (const verb of ['create', 'update', 'publish', 'delete']) expect(can(system, `collections.${slug}.${verb}` as Action)).toBe(false)
    expect(can(system, 'probe.read' as Action)).toBe(false)
    expect(() => registerActions('other', ['other.read' as never], { system: ['other.read'] } as never)).toThrow('Cannot grant actions to the system role')
  })

  it('is nobody signed in', () => {
    expect(() => assertSignedIn(system)).toThrow('Core\'s own work is not a signed-in user')
  })
})

describe('the plugin role is no user’s (decision 0008)', () => {
  it('cannot be given to an account, so it never gets a custom role either (0006)', () => {
    expect(CreateTeamMemberInput.safeParse({ email: 'bot@example.test', name: 'Bot', role: 'plugin' }).success).toBe(false)
    expect(UpdateTeamMemberInput.safeParse({ role: 'plugin' }).success).toBe(false)
    // A plugin actor that says it has a custom role still holds only its plugin's grants.
    expect(can({ role: 'plugin', plugin: 'quiet', customRole: 'blog-editor' }, 'media.read')).toBe(false)
  })
})

describe('custom roles (decision 0006)', () => {
  afterEach(() => resetPermissions())

  it('never grant an action that stays with admins, whatever the stored role lists', () => {
    // A role saved before an action became admin-only, or written past the role service, still lists it.
    const adminOnly: Action[] = ['settings.update', 'private.read', 'users.roles', 'backups.download', 'instance.export', 'instance.import', 'email.send', 'team.manage', 'tokens.manage', 'audit.read', 'plugins.manage']
    setCustomRoles([{ key: 'old', actions: [...adminOnly, 'media.read'] }])
    const editor: Actor = { ...actor('editor'), customRole: 'old' }
    for (const action of adminOnly) expect(can(editor, action), action).toBe(false)
    expect(can(editor, 'media.read')).toBe(true)
  })

  it('cannot be given email.send, which only the system and admins hold', () => {
    expect(isAssignable('email.send')).toBe(false)
    expect(can(actor('admin'), 'email.send')).toBe(true)
  })
})

describe('field rules of custom roles (decision 0006 point 16)', () => {
  afterEach(() => resetPermissions())
  const rules = { 'entry-probe-posts': { excerpt: 'hidden', date: 'read' } } as const

  it('apply to an editor with the role and to every token of theirs, and to nobody else', () => {
    setCustomRoles([{ key: 'writer', actions: ['collections.entry-probe-posts.read'], fieldRules: rules }])
    const editor: Actor = { ...actor('editor'), customRole: 'writer' }
    expect(fieldRulesOf(editor, 'entry-probe-posts')).toEqual({ excerpt: 'hidden', date: 'read' })
    const tokens: Actor[] = [{ ...editor, readOnly: true }, { ...editor, grants: { 'entry-probe-posts': 'write' } }, { ...editor, automation: ['collections.entry-probe-posts.read'] }]
    for (const token of tokens) expect(fieldRulesOf(token, 'entry-probe-posts')).toEqual({ excerpt: 'hidden', date: 'read' })
    expect(fieldRulesOf(editor, 'entry-probe-pages')).toEqual({})
    expect(fieldRulesOf(actor('admin'), 'entry-probe-posts')).toEqual({})
    expect(fieldRulesOf(actor('editor'), 'entry-probe-posts')).toEqual({})
    expect(fieldRulesOf({ ...actor('ai'), customRole: 'writer' }, 'entry-probe-posts')).toEqual({})
    expect(fieldRulesOf(null, 'entry-probe-posts')).toEqual({})
    expect(customRoleOf('writer')?.fieldRules).toEqual(rules)
  })

  it('name a registered collection and one of its top-level fields', () => {
    registerCollectionActions(probeCollections)
    expect(fieldRuleProblem(rules)).toBeNull()
    expect(fieldRuleProblem({ nope: { title: 'read' } })).toContain('"nope" is not a collection')
    expect(fieldRuleProblem({ 'entry-probe-pages': { 'seo.title': 'hidden' } })).toContain('Not a field of entry-probe-pages: seo.title')
  })

  it('never hide a collection\'s title field: it shows in pickers, the trash and the audit log, so it may only be read only', () => {
    registerCollectionActions(probeCollections)
    expect(fieldRuleProblem({ 'entry-probe-posts': { title: 'hidden' } })).toContain('title field')
    expect(fieldRuleProblem({ 'entry-probe-posts': { title: 'read' } })).toBeNull()
    // Without a titleField of its own, a collection's title is its first text field: the menu's `note`.
    expect(fieldRuleProblem({ 'entry-probe-menu': { note: 'hidden' } })).toContain('title field')
    expect(fieldRuleProblem({ 'entry-probe-menu': { align: 'hidden' } })).toBeNull()
  })
})

describe('entry limits of custom roles (decision 0006 point 17)', () => {
  afterEach(() => resetPermissions())
  const posts = (...verbs: string[]) => verbs.map(verb => `collections.entry-probe-posts.${verb}`)
  const member = '11111111-1111-4111-8111-111111111111'
  const other = '22222222-2222-4222-8222-222222222222'
  const editor = (role: string): Actor => ({ ...actor('editor'), id: member, customRole: role })
  const update = 'collections.entry-probe-posts.update' as Action

  it('limit editing, deleting and publishing to their own entries, or their groups\' (and their own), never viewing or creating', () => {
    registerCollectionActions(probeCollections)
    setCustomRoles([
      { key: 'own', actions: posts('read', 'create', 'update', 'delete', 'publish'), entryLimits: { 'entry-probe-posts': 'own' } },
      { key: 'group', actions: posts('read', 'create', 'update', 'delete', 'publish'), entryLimits: { 'entry-probe-posts': 'group' } },
      { key: 'all', actions: posts('read', 'create', 'update', 'delete', 'publish') }
    ])
    const mine = { createdBy: member, groups: [] }
    const theirs = { createdBy: other, groups: ['g1'] }
    const elsewhere = { createdBy: other, groups: ['g2'] }
    for (const verb of ['update', 'delete', 'publish']) {
      const action = `collections.entry-probe-posts.${verb}` as Action
      expect(canOnEntry(editor('own'), action, mine, ['g1']), verb).toBe(true)
      expect(canOnEntry(editor('own'), action, theirs, ['g1']), verb).toBe(false)
      expect(canOnEntry(editor('group'), action, theirs, ['g1']), verb).toBe(true)
      expect(canOnEntry(editor('group'), action, mine, ['g1']), verb).toBe(true)
      expect(canOnEntry(editor('group'), action, elsewhere, ['g1']), verb).toBe(false)
      expect(canOnEntry(editor('all'), action, elsewhere, []), verb).toBe(true)
    }
    for (const verb of ['read', 'create']) expect(canOnEntry(editor('own'), `collections.entry-probe-posts.${verb}` as Action, theirs, []), verb).toBe(true)
    // Without the action itself, the entry changes nothing.
    expect(canOnEntry({ ...actor('editor'), customRole: 'none' }, update, mine, [])).toBe(false)
  })

  it('apply to an editor with the role and every token of theirs, and to nobody else', () => {
    registerCollectionActions(probeCollections)
    setCustomRoles([{ key: 'own', actions: posts('read', 'update'), entryLimits: { 'entry-probe-posts': 'own' } }])
    const holder = editor('own')
    expect(entryLimitOf(holder, 'entry-probe-posts')).toBe('own')
    for (const token of [{ ...holder, grants: { 'entry-probe-posts': 'write' as const } }, { ...holder, automation: posts('update') }]) {
      expect(entryLimitOf(token, 'entry-probe-posts')).toBe('own')
      expect(canOnEntry(token, update, { createdBy: other, groups: [] }, [])).toBe(false)
    }
    expect(entryLimitOf(holder, 'entry-probe-pages')).toBeNull()
    expect(entryLimitOf({ ...actor('admin'), customRole: 'own' }, 'entry-probe-posts')).toBeNull()
    expect(entryLimitOf({ ...actor('ai'), customRole: 'own' }, 'entry-probe-posts')).toBeNull()
    expect(entryLimitOf(actor('editor'), 'entry-probe-posts')).toBeNull()
    expect(entryLimitOf(pluginActor('entry-probe'), 'entry-probe-posts')).toBeNull()
    expect(entryLimitOf(systemActor('x'), 'entry-probe-posts')).toBeNull()
    expect(customRoleOf('own')?.entryLimits).toEqual({ 'entry-probe-posts': 'own' })
  })

  it('name a registered collection of more than one entry', () => {
    registerCollectionActions(probeCollections)
    expect(entryLimitProblem({ 'entry-probe-posts': 'group' })).toBeNull()
    expect(entryLimitProblem({ nope: 'own' })).toContain('"nope" is not a collection')
    // A singleton has one entry, which nobody owns: it has no limit.
    expect(entryLimitProblem({ 'entry-probe-menu': 'own' })).toContain('single entry')
  })
})
