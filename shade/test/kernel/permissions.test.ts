import { CreateTeamMemberInput, UpdateTeamMemberInput, type Actor } from '../../modules/team/team/shared/auth.ts'
import { ACTION_CLASSES, KERNEL_ACTIONS, type Action } from '../../kernel/actions.ts'
import { MODULE_PERMISSIONS, type CoreStep } from '../../exports/permissions.ts'
import type { ModulePermissions } from '../../kernel/module.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertCan, assertSignedIn, builtInGrantsOf, can, canOnEntry, ceilingOf, CEILINGS, TOKEN_PRESETS, classesOf, conditionOf, customRoleOf, declaredNamespaces, decide, entriesConditionOf, givableRolesOf, isRegistered, listActions, listSteps, mayHold, ownerOf, registerActions, registerModuleActions, registerModulePermissions, resetPermissions, ROLE_PERMISSIONS, setModuleGrants, systemActions, unregisterActions } from '../../kernel/permissions.ts'
import { collectionVerbClasses, dataTokenActions, entryLimitOf, entryLimitProblem, fieldRuleProblem, fieldRulesOf, registerCollectionActions } from '../../modules/content/entries/shared/permissions.ts'
import { roleGrants, roleView, setCustomRoles, isAssignable } from '../../modules/team/team/shared/roles.ts'
import { moduleActor, programActor, systemActor } from '../../kernel/actor.ts'
import { refusedAction, refusedModule, refusedReason, ShadeError } from '../../kernel/errors.ts'
import { setInstalledModuleSwitch } from '../../kernel/modules/switch.ts'
// Collections with a site's pages (decision 0012: no longer built in): the entry-probe fixture's.
import { probeCollections } from '../testing/fixtures/modules/entry-probe/shared/collections.ts'

/** The kernel's and the modules' actions, as declared (`KERNEL_ACTIONS`, `shade/exports/permissions.ts`). */
const CORE_ACTIONS = [...Object.keys(KERNEL_ACTIONS), ...MODULE_PERMISSIONS.flatMap(module => Object.keys(module.actions))] as Action[]
/** The modules' steps with their classes, as declared. */
const STEPS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(MODULE_PERMISSIONS.flatMap(module => Object.entries(module.steps ?? {})))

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

  it('deletes only from a collection whose definition lets it (aiDeletes), only over its MCP token, and never publishes (Dimitri, 27 November 2026)', () => {
    registerCollectionActions([
      { slug: 'parts', aiDeletes: true, access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'update', 'delete'] } },
      { slug: 'posts', access: { editor: ['read', 'create', 'update', 'publish', 'delete'] } }
    ] as never)
    try {
      const overMcp = { ...ai, token: { kind: 'mcp' as const, actions: [] } }
      const dataToken = { ...ai, token: { kind: 'data' as const, actions: dataTokenActions({ parts: 'write' as const }) } }
      // The delete keeps `never-ai`; the opt-in lifts it for the AI member's MCP token alone, and entries' `can()` then
      // asks for a context core made for the owning module (decision 0010 point 4).
      expect(classesOf('collections.parts.delete')).toEqual(['never-ai'])
      expect(can(overMcp, 'collections.parts.delete' as Action)).toBe(true)
      expect(can(ai, 'collections.parts.delete' as Action)).toBe(false)
      expect(can(dataToken, 'collections.parts.delete' as Action)).toBe(false)
      expect(mayHold('ai', 'collections.parts.delete')).toBe(false)
      expect(can(overMcp, 'collections.parts.publish' as Action)).toBe(false)
      // Another collection keeps it over MCP too, and can't grant it.
      expect(can(overMcp, 'collections.posts.delete' as Action)).toBe(false)
      expect(() => registerCollectionActions([{ slug: 'notes', access: { ai: ['delete'] } }] as never)).toThrow(/ai/)
      // A collection's classes still apply to its delete.
      registerCollectionActions([{ slug: 'private', aiDeletes: true, classes: ['admin'], access: { editor: [] } }] as never)
      expect(can({ ...overMcp }, 'collections.private.delete' as Action)).toBe(false)
    } finally {
      resetPermissions()
    }
  })
})

describe('editor role', () => {
  const editor = actor('editor')

  it.each<Action>(['team.read', 'team.manage', 'tokens.manage', 'settings.update', 'packages.manage', 'audit.read'])(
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

describe('data tokens (decision 0010)', () => {
  it('reach only their collections, read or write, within the role of their owner', () => {
    registerCollectionActions([{ slug: 'posts' }, { slug: 'notes' }] as never)
    try {
      const writer = { role: 'editor' as const, token: { kind: 'data' as const, actions: dataTokenActions({ posts: 'write' as const }) } }
      const reader = { role: 'admin' as const, token: { kind: 'data' as const, actions: dataTokenActions({ posts: 'read' as const }) } }
      expect(can(writer, 'collections.posts.update' as Action)).toBe(true)
      expect(can(writer, 'collections.posts.publish' as Action)).toBe(true)
      expect(can(writer, 'collections.notes.read' as Action)).toBe(false)
      expect(can(writer, 'content.read')).toBe(false)
      expect(can(writer, 'media.upload')).toBe(false)
      // An admin's token with a read grant reads that collection and nothing more.
      expect(can(reader, 'collections.posts.read' as Action)).toBe(true)
      expect(can(reader, 'collections.posts.create' as Action)).toBe(false)
      expect(can(reader, 'team.manage')).toBe(false)
      // Still within the owner's role: an ai user's write grant never publishes.
      expect(can({ role: 'ai', token: { kind: 'data' as const, actions: dataTokenActions({ posts: 'write' }) } }, 'collections.posts.publish' as Action)).toBe(false)
    } finally {
      resetPermissions()
    }
  })
})

describe('admin role', () => {
  it('can do everything', () => {
    expect(ROLE_PERMISSIONS.admin).toBe('all')
    expect(builtInGrantsOf('admin')).toEqual([...CORE_ACTIONS].sort())
    // Except reporting builds: that is the build token's alone.
    for (const action of CORE_ACTIONS) expect(can(actor('admin'), action), action).toBe(action !== 'build.report')
  })
})

describe('read tokens', () => {
  it('only read, whatever the owner may do, and never what a person reads only in person (decision 0010)', () => {
    const token = { ...actor('admin'), token: { kind: 'read' as const, actions: [] } }
    const inPerson = ['team.read', 'tokens.read', 'programs.read', 'upgrades.read']
    for (const action of CORE_ACTIONS) expect(can(token, action), action).toBe(action.endsWith('.read') && !inPerson.includes(action))
    expect(() => assertCan(token, 'team.manage')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    expect(can({ ...actor('ai'), token: { kind: 'read', actions: [] } }, 'rebuild.read')).toBe(false) // never more than the role
  })

  it('never report builds; only a build token does', () => {
    expect(can({ ...actor('admin'), token: { kind: 'read', actions: [] } }, 'build.report')).toBe(false)
    expect(can(actor('admin'), 'build.report')).toBe(false) // a session is not a build either
    expect(can(actor('editor'), 'build.report')).toBe(false)
    const build = { ...actor('admin'), token: { kind: 'build' as const, actions: [] } }
    for (const action of CORE_ACTIONS) expect(can(build, action), action).toBe((action.endsWith('.read') && mayHold('token', action)) || action === 'build.report')
    expect(can({ ...actor('editor'), token: { kind: 'build', actions: [] } }, 'build.report')).toBe(true)
    expect(can({ ...actor('ai'), token: { kind: 'build', actions: [] } }, 'build.report')).toBe(false) // never more than the role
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

  it('carries the action, the module and the reason decide() gave, for the refusal\'s audit entry (plan F2)', () => {
    const refusalOf = (run: () => void): unknown => {
      try {
        run()
      } catch (error) {
        return error
      }
      throw new Error('not refused')
    }
    const editor = refusalOf(() => assertCan(actor('ai'), 'media.delete'))
    expect([refusedAction(editor), refusedModule(editor), refusedReason(editor)]).toEqual(['media.delete', null, 'ceiling'])
    const plugin = refusalOf(() => assertCan(moduleActor('quiet'), 'media.read'))
    expect([refusedAction(plugin), refusedModule(plugin), refusedReason(plugin)]).toEqual(['media.read', 'quiet', 'not-granted'])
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
    registerActions('test-module', { 'test-module.things.read': [], 'test-module.things.manage': [] }, {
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
    expect(() => registerActions('other', { 'test-module.things.read': [] })).toThrow()
    registerActions('test-module', { 'test-module.things.read': [] })
    expect(() => registerActions('test-module', { 'test-module.things.read': [] })).toThrow()
  })

  it('refuses an action without decided classes, or with unknown ones (decision 0010 point 4)', () => {
    expect(() => registerActions('test-module', { 'test-module.things.read': undefined as never })).toThrow('"test-module.things.read" needs its classes')
    expect(() => registerActions('test-module', { 'test-module.things.read': ['sometimes'] as never })).toThrow('unknown classes: sometimes')
    expect(listActions()).not.toContain('test-module.things.read')
  })

  it('keeps each action\'s classes, and refuses a default grant above the role\'s ceiling', () => {
    registerActions('test-module', { 'test-module.things.read': [], 'test-module.things.manage': ['admin'] })
    expect(classesOf('test-module.things.manage')).toEqual(['admin'])
    resetPermissions()
    expect(() => registerActions('test-module', { 'test-module.things.read': ['never-ai'], 'test-module.things.manage': ['admin'] }, { editor: ['test-module.things.manage'] }))
      .toThrow('Cannot grant "test-module.things.manage" to the editor role: it is admin')
    expect(() => registerActions('test-module', { 'test-module.things.read': ['never-ai'] }, { ai: ['test-module.things.read'] }))
      .toThrow('Cannot grant "test-module.things.read" to the ai role: it is never-ai')
    // A refused grant registers nothing.
    expect(listActions()).not.toContain('test-module.things.read')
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

describe('plugin actors (decision 0011)', () => {
  afterEach(() => resetPermissions())

  it('hold nothing by default, and are refused with what to declare', () => {
    expect(ROLE_PERMISSIONS.package).toEqual([])
    for (const action of CORE_ACTIONS) expect(can(moduleActor('quiet'), action)).toBe(false)
    expect(() => assertCan(moduleActor('quiet'), 'media.read')).toThrow('Module "quiet" may not perform "media.read": it is not in the manifest\'s uses')
  })

  it('hold exactly what their plugin was granted, and never what stays with admins', () => {
    registerCollectionActions([{ slug: 'posts' }] as never)
    setModuleGrants('reader', ['collections.posts.read', 'media.read'])
    expect(can(moduleActor('reader'), 'collections.posts.read' as Action)).toBe(true)
    expect(can(moduleActor('reader'), 'media.read')).toBe(true)
    expect(can(moduleActor('reader'), 'collections.posts.update' as Action)).toBe(false)
    expect(() => setModuleGrants('reader', ['team.manage'])).toThrow('"team.manage" can never be granted to a module')
    expect(() => setModuleGrants('reader', ['collections.nope.read'])).toThrow('is not an action SHADE knows')
    // A refused grant changes nothing.
    expect(can(moduleActor('reader'), 'media.read')).toBe(true)
  })

  it('are never given actions through a module\'s or a collection\'s default grants', () => {
    expect(() => registerActions('lavish', { 'lavish.things.read': [] } as never, { package: ['lavish.things.read'] } as never)).toThrow('Cannot grant actions to the package role')
    registerCollectionActions([{ slug: 'notes', access: { plugin: ['read'], editor: ['read'] } }] as never)
    expect(can(moduleActor('lavish'), 'collections.notes.read' as Action)).toBe(false)
  })
})

describe('the system actor (decision 0010 point 16)', () => {
  afterEach(() => resetPermissions())
  const system = systemActor('retention')

  it('is named for its work in the audit log', () => {
    expect(system).toMatchObject({ role: 'system', name: 'system: retention' })
  })

  it('holds exactly the modules\' system grants of core\'s actions', () => {
    expect(systemActions().sort()).toEqual(['content.read', 'email.send', 'errors.read', 'media.read', 'packages.manage', 'packages.read', 'settings.read', 'settings.update'])
    for (const action of CORE_ACTIONS) expect(can(system, action), action).toBe(systemActions().includes(action))
    expect(() => assertCan(system, 'team.manage')).toThrow('Core\'s own work (system: retention) may not perform "team.manage": it is not among the modules\' system grants')
  })

  it('reads every collection but never writes, publishes or deletes, and gets no module\'s actions', () => {
    registerCollectionActions(probeCollections)
    registerActions('probe', { 'probe.read': [] } as never, { editor: ['probe.read' as never] })
    const slug = probeCollections[0]!.slug
    expect(can(system, `collections.${slug}.read` as Action)).toBe(true)
    for (const verb of ['create', 'update', 'publish', 'delete']) expect(can(system, `collections.${slug}.${verb}` as Action)).toBe(false)
    expect(can(system, 'probe.read' as Action)).toBe(false)
    expect(() => registerActions('other', { 'other.read': [] } as never, { system: ['other.read'] } as never)).toThrow('Cannot grant actions to the system role')
  })

  it('is nobody signed in', () => {
    expect(() => assertSignedIn(system)).toThrow('Core\'s own work is not a signed-in user')
  })
})

describe('the package role is no user’s (decision 0011)', () => {
  it('cannot be given to an account, so it never gets a custom role either (0010)', () => {
    expect(CreateTeamMemberInput.safeParse({ email: 'bot@example.test', name: 'Bot', role: 'package' }).success).toBe(false)
    expect(UpdateTeamMemberInput.safeParse({ role: 'package' }).success).toBe(false)
    // A module actor that says it has a custom role still holds only its module's grants.
    expect(can({ role: 'package', plugin: 'quiet', customRole: 'blog-editor' }, 'media.read')).toBe(false)
  })
})

describe('custom roles (decision 0010)', () => {
  afterEach(() => resetPermissions())

  it('never grant an action that stays with admins, whatever the stored role lists', () => {
    // A role saved before an action became admin-only, or written past the role service, still lists it.
    const adminOnly: Action[] = ['settings.update', 'private.read', 'accounts.roles', 'accounts.organisations.read', 'accounts.organisations.manage', 'backups.download', 'instance.export', 'instance.import', 'email.send', 'team.manage', 'tokens.manage', 'audit.read', 'packages.manage']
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

describe('field rules of custom roles (decision 0010 point 18)', () => {
  afterEach(() => resetPermissions())
  const rules = { 'entry-probe-posts': { excerpt: 'hidden', date: 'read' } } as const

  it('apply to an editor with the role and to every token of theirs, and to nobody else', () => {
    setCustomRoles([{ key: 'writer', actions: ['collections.entry-probe-posts.read'], fieldRules: rules }])
    const editor: Actor = { ...actor('editor'), customRole: 'writer' }
    expect(fieldRulesOf(editor, 'entry-probe-posts')).toEqual({ excerpt: 'hidden', date: 'read' })
    const tokens: Actor[] = [{ ...editor, token: { kind: 'read', actions: [] } }, { ...editor, token: { kind: 'data' as const, actions: dataTokenActions({ 'entry-probe-posts': 'write' }) } }, { ...editor, token: { kind: 'automation', actions: ['collections.entry-probe-posts.read'] } }]
    for (const token of tokens) expect(fieldRulesOf(token, 'entry-probe-posts')).toEqual({ excerpt: 'hidden', date: 'read' })
    expect(fieldRulesOf(editor, 'entry-probe-pages')).toEqual({})
    expect(fieldRulesOf(actor('admin'), 'entry-probe-posts')).toEqual({})
    expect(fieldRulesOf(actor('editor'), 'entry-probe-posts')).toEqual({})
    expect(fieldRulesOf({ ...actor('ai'), customRole: 'writer' }, 'entry-probe-posts')).toEqual({})
    expect(fieldRulesOf(null, 'entry-probe-posts')).toEqual({})
    expect(roleView(customRoleOf('writer')!.grants).fieldRules).toEqual(rules)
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

describe('entry limits of custom roles (decision 0010 point 19)', () => {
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
    for (const token of [{ ...holder, token: { kind: 'data' as const, actions: dataTokenActions({ 'entry-probe-posts': 'write' as const }) } }, { ...holder, token: { kind: 'automation' as const, actions: posts('update') } }]) {
      expect(entryLimitOf(token, 'entry-probe-posts')).toBe('own')
      expect(canOnEntry(token, update, { createdBy: other, groups: [] }, [])).toBe(false)
    }
    expect(entryLimitOf(holder, 'entry-probe-pages')).toBeNull()
    expect(entryLimitOf({ ...actor('admin'), customRole: 'own' }, 'entry-probe-posts')).toBeNull()
    expect(entryLimitOf({ ...actor('ai'), customRole: 'own' }, 'entry-probe-posts')).toBeNull()
    expect(entryLimitOf(actor('editor'), 'entry-probe-posts')).toBeNull()
    expect(entryLimitOf(moduleActor('entry-probe'), 'entry-probe-posts')).toBeNull()
    expect(entryLimitOf(systemActor('x'), 'entry-probe-posts')).toBeNull()
    expect(roleView(customRoleOf('own')!.grants).entryLimits).toEqual({ 'entry-probe-posts': 'own' })
  })

  it('name a registered collection of more than one entry', () => {
    registerCollectionActions(probeCollections)
    expect(entryLimitProblem({ 'entry-probe-posts': 'group' })).toBeNull()
    expect(entryLimitProblem({ nope: 'own' })).toContain('"nope" is not a collection')
    // A singleton has one entry, which nobody owns: it has no limit.
    expect(entryLimitProblem({ 'entry-probe-menu': 'own' })).toContain('single entry')
  })
})

/*
 * The lists `CEILINGS` and the classes replaced (decision 0010 point 4), as they were at shade 2bb5da1f. Each must come
 * out of the classes exactly: the same actions refused to custom roles, modules and programs, automation tokens and MCP.
 * Two changes were decided with 0010 (16 November 2026): a read or build token is a token too, so never holds the
 * `in-person` reads (`read tokens` above), and a collection never grants the ai role publishing or deleting. Added
 * since: `upgrades.*` (batch UP1, 24 November 2026), the admin's in person only, on every list.
 */
const OLD = {
  adminOnly: { actions: ['settings.update', 'private.read', 'accounts.roles', 'accounts.organisations.read', 'accounts.organisations.manage', 'backups.download', 'instance.export', 'instance.import', 'email.send'], prefixes: ['team.', 'tokens.', 'audit.', 'errors.', 'packages.', 'modules.', 'maintenance.', 'programs.', 'roles.', 'upgrades.'] },
  moduleForbidden: { actions: ['email.send', 'backups.download', 'instance.export', 'instance.import', 'settings.read', 'settings.update', 'private.read', 'accounts.roles', 'accounts.organisations.read', 'accounts.organisations.manage', 'media.delete', 'rebuild.read', 'rebuild.trigger', 'build.report'], prefixes: ['team.', 'roles.', 'tokens.', 'audit.', 'errors.', 'packages.', 'modules.', 'maintenance.', 'programs.', 'collections.forms.', 'upgrades.'] },
  automationForbidden: { actions: ['accounts.roles', 'accounts.organisations.manage', 'errors.manage', 'backups.download', 'audit.export', 'instance.export', 'instance.import'], prefixes: ['team.', 'tokens.', 'programs.', 'maintenance.', 'upgrades.'] },
  mcpForbidden: { actions: ['email.send', 'packages.read', 'packages.manage', 'modules.manage', 'maintenance.manage', 'backups.download', 'instance.export', 'instance.import', 'programs.read', 'programs.manage', 'media.upload', 'media.delete', 'settings.read', 'settings.update', 'private.read', 'accounts.roles', 'accounts.organisations.read', 'accounts.organisations.manage', 'team.read', 'team.manage', 'tokens.read', 'tokens.manage', 'audit.read', 'audit.export', 'errors.read', 'errors.manage', 'rebuild.read', 'rebuild.trigger', 'build.report', 'rebuild.request'], prefixes: ['upgrades.'] }
}
const onList = (list: { actions: readonly string[], prefixes: readonly string[] }, action: string) => list.actions.includes(action) || list.prefixes.some(prefix => action.startsWith(prefix))
const catalog = [{ slug: 'forms', classes: ['never-package'] }, { slug: 'notes' }] as never

describe('the classes of every action (decision 0010 point 4)', () => {
  afterEach(() => resetPermissions())

  it('decides the classes of every core action, from the known ones, as its declaration says', () => {
    for (const declaration of [{ actions: KERNEL_ACTIONS }, ...MODULE_PERMISSIONS]) {
      for (const [action, classes] of Object.entries(declaration.actions) as [string, readonly string[]][]) {
        for (const cls of classes) expect(ACTION_CLASSES, action).toContain(cls)
        expect(classesOf(action), action).toEqual(classes)
      }
    }
  })

  it('decides the classes of every registered action: core\'s, collections\' and modules\'', () => {
    registerCollectionActions(probeCollections)
    registerActions('probe', { 'probe.read': [] } as never)
    for (const action of listActions()) expect(Array.isArray(classesOf(action)), action).toBe(true)
    // The classes are those registered: a collection's carry its verb's, and are none until it is registered.
    expect(classesOf('collections.entry-probe-notes.publish')).toEqual(['never-ai'])
    expect(classesOf('collections.anything.publish')).toEqual([])
    // Publishing and deleting are never the AI's, in every collection, registered or not.
    expect(collectionVerbClasses('collections.anything.publish')).toEqual(['never-ai'])
    expect(collectionVerbClasses('collections.anything.delete')).toEqual(['never-ai'])
    expect(collectionVerbClasses('collections.anything.update')).toEqual([])
  })

  it('refuses to custom roles exactly what stayed with admins', () => {
    registerCollectionActions(catalog)
    // Since part 2 (decision 0010 point 3): `team.roles.give` is a module role's, for its own module's roles only
    // (`isAssignable` keeps it from admins' custom roles), as `manages` was.
    for (const action of listActions()) expect(mayHold('member', action), action).toBe(!onList(OLD.adminOnly, action) || action === 'team.roles.give')
  })

  it('refuses to modules and programs exactly what was forbidden to modules', () => {
    registerCollectionActions(catalog)
    for (const action of listActions()) {
      expect(mayHold('package', action), action).toBe(!onList(OLD.moduleForbidden, action))
      expect(mayHold('program', action), action).toBe(!onList(OLD.moduleForbidden, action))
    }
  })

  it('refuses to tokens exactly what was forbidden to automation tokens', () => {
    registerCollectionActions(catalog)
    for (const action of listActions()) expect(mayHold('token', action), action).toBe(!onList(OLD.automationForbidden, action))
  })

  it('refuses to the AI exactly what MCP never reached, with publishing and deleting every collection', () => {
    registerCollectionActions(catalog)
    for (const action of listActions()) {
      // `team.roles.give` (part 2, was `manages`) is never the AI's either.
      const old = onList(OLD.mcpForbidden, action) || /^collections\.[^.]+\.(?:publish|delete)$/.test(action) || action === 'team.roles.give'
      expect(mayHold('ai', action), action).toBe(!old)
    }
  })

  it('keeps nothing from the admin role or core\'s own work', () => {
    expect(CEILINGS.admin).toEqual([])
    expect(CEILINGS.system).toEqual([])
    for (const action of CORE_ACTIONS) expect(ceilingOf('admin', action)).toBeNull()
  })

  it('refuses a collection that grants the AI publishing or deleting, or names unknown classes', () => {
    expect(() => registerCollectionActions([{ slug: 'notes', access: { ai: ['read', 'publish'] } }] as never)).toThrow('Cannot grant "collections.notes.publish" to the ai role: it is never-ai')
    expect(() => registerCollectionActions([{ slug: 'notes', classes: ['private'] }] as never)).toThrow('unknown classes: private')
  })
})

describe('decide (decision 0010 point 7)', () => {
  afterEach(() => resetPermissions())

  it('says why it refuses: the ceiling with its class, before the grants', () => {
    expect(decide(actor('editor'), 'settings.update')).toEqual({ allowed: false, reason: 'ceiling', class: 'admin' })
    expect(decide({ ...actor('admin'), token: { kind: 'automation', actions: ['team.manage'] } }, 'team.manage')).toEqual({ allowed: false, reason: 'ceiling', class: 'in-person' })
    expect(decide(moduleActor('quiet'), 'settings.read')).toEqual({ allowed: false, reason: 'ceiling', class: 'never-package' })
    expect(decide(actor('ai'), 'media.upload')).toEqual({ allowed: false, reason: 'ceiling', class: 'never-ai' })
  })

  it('refuses what no grant holds, and what SHADE doesn\'t know, as not granted', () => {
    expect(decide(actor('editor'), 'media.read')).toEqual({ allowed: true })
    expect(decide(moduleActor('quiet'), 'media.read')).toEqual({ allowed: false, reason: 'not-granted' })
    expect(decide(actor('admin'), 'nobody.knows')).toEqual({ allowed: false, reason: 'not-granted' })
  })

  it('refuses an entry outside the grant\'s condition, and only for the verbs it limits', () => {
    registerCollectionActions([{ slug: 'notes' }] as never)
    setCustomRoles([{ key: 'own-notes', actions: ['collections.notes.read', 'collections.notes.update'], entryLimits: { notes: 'own' } }])
    const editor = { ...actor('editor'), customRole: 'own-notes' }
    const theirs = { entry: { createdBy: 'someone-else', groups: [] }, groups: [] }
    expect(decide(editor, 'collections.notes.update', theirs)).toEqual({ allowed: false, reason: 'condition' })
    expect(decide(editor, 'collections.notes.update', { ...theirs, entry: { createdBy: editor.id, groups: [] } })).toEqual({ allowed: true })
    expect(decide(editor, 'collections.notes.read', theirs)).toEqual({ allowed: true })
    // Without the entry, the grant alone decides.
    expect(decide(editor, 'collections.notes.update')).toEqual({ allowed: true })
  })
})

describe('one owner per action (decision 0010 point 7)', () => {
  afterEach(() => {
    setInstalledModuleSwitch([], [])
    resetPermissions()
  })

  it('records the kernel, the declaring module or the module as each action\'s and step\'s owner', () => {
    registerActions('shop', { 'shop.orders.read': [] } as never)
    registerCollectionActions([{ slug: 'notes' }, { slug: 'shop-items', plugin: 'shop' }])
    expect(ownerOf('modules.manage')).toEqual({ kind: 'kernel' })
    expect(ownerOf('media.read')).toEqual({ kind: 'module', name: 'media' })
    expect(ownerOf('team.sign-in')).toEqual({ kind: 'module', name: 'team' })
    expect(ownerOf('collections.notes.read')).toEqual({ kind: 'module', name: 'content' })
    expect(ownerOf('collections.shop-items.delete')).toEqual({ kind: 'package', name: 'shop' })
    expect(ownerOf('shop.orders.read')).toEqual({ kind: 'package', name: 'shop' })
    expect(ownerOf('nobody.knows')).toBeUndefined()
  })

  it('refuses a module\'s actions and its collections\' while it is off, by owner and never by name', () => {
    registerActions('shop', { 'shop.orders.read': [] } as never)
    // A collection named like another module is still its declarer's.
    registerCollectionActions([{ slug: 'shop-items', plugin: 'shop' }, { slug: 'shop-extra-notes', plugin: 'shop-extra' }, { slug: 'shop-news' }])
    setInstalledModuleSwitch(['shop', 'shop-extra'], ['shop-extra'])
    const admin = actor('admin')
    expect(decide(admin, 'shop.orders.read')).toEqual({ allowed: false, reason: 'switched-off' })
    expect(decide(admin, 'collections.shop-items.read')).toEqual({ allowed: false, reason: 'switched-off' })
    expect(decide(admin, 'collections.shop-extra-notes.read')).toEqual({ allowed: true })
    expect(decide(admin, 'collections.shop-news.read')).toEqual({ allowed: true })
  })

  it('refuses a module\'s actions as switched off once a set switch does not know the module', () => {
    registerActions('ghost', { 'ghost.things.read': [] } as never)
    registerCollectionActions([{ slug: 'ghost-notes', plugin: 'ghost' }])
    // Before the switch is set nothing is off, as `isAvailable` answers.
    expect(decide(actor('admin'), 'ghost.things.read')).toEqual({ allowed: true })
    expect(decide(actor('admin'), 'collections.ghost-notes.read')).toEqual({ allowed: true })
    setInstalledModuleSwitch(['shop'], ['shop'])
    expect(decide(actor('admin'), 'ghost.things.read')).toEqual({ allowed: false, reason: 'switched-off' })
    expect(decide(actor('admin'), 'collections.ghost-notes.read')).toEqual({ allowed: false, reason: 'switched-off' })
  })

  it('forgets the owner of an action unregistered, so a module loaded again owns only what it registers', () => {
    registerActions('shop', { 'shop.orders.read': [] } as never)
    registerCollectionActions([{ slug: 'shop-items', plugin: 'shop' }])
    unregisterActions(['shop.orders.read', 'collections.shop-items.read'])
    expect(ownerOf('shop.orders.read')).toBeUndefined()
    expect(ownerOf('collections.shop-items.read')).toBeUndefined()
    expect(ownerOf('collections.shop-items.update')).toEqual({ kind: 'package', name: 'shop' })
    // Registered again by content alone: content's, not the module's it was before.
    unregisterActions(listActions().filter(action => action.startsWith('collections.')))
    registerCollectionActions([{ slug: 'shop-items' }])
    expect(ownerOf('collections.shop-items.update')).toEqual({ kind: 'module', name: 'content' })
  })

  it('forgets every module\'s and collection\'s owner on a reset, and keeps the kernel\'s and the modules\'', () => {
    registerActions('shop', { 'shop.orders.read': [] } as never)
    registerCollectionActions([{ slug: 'shop-items', plugin: 'shop' }])
    resetPermissions()
    expect(ownerOf('shop.orders.read')).toBeUndefined()
    expect(ownerOf('collections.shop-items.read')).toBeUndefined()
    expect(ownerOf('modules.manage')).toEqual({ kind: 'kernel' })
    expect(ownerOf('media.read')).toEqual({ kind: 'module', name: 'media' })
  })

  it('gives a copy, so a caller cannot change who owns an action', () => {
    const owner = ownerOf('media.read') as { kind: 'module', name: string }
    owner.name = 'team'
    expect(ownerOf('media.read')).toEqual({ kind: 'module', name: 'media' })
  })
})

describe('roles as grants (decision 0010 points 2 and 3)', () => {
  afterEach(() => resetPermissions())

  it('gives the roles of a module role\'s team.roles.give to its holder in person, never to a token of theirs or the AI', () => {
    setCustomRoles([{ key: 'shop.manager', name: 'Manager', plugin: 'shop', grants: [{ action: 'team.roles.give', roles: ['shop.manager', 'shop.clerk'] }] }])
    const holder: Actor = { ...actor('editor'), customRole: 'shop.manager' }
    expect(givableRolesOf(holder)).toEqual(['shop.manager', 'shop.clerk'])
    expect(givableRolesOf({ ...holder, token: { kind: 'automation', actions: ['team.roles.give'] } })).toEqual([])
    expect(givableRolesOf({ ...holder, token: { kind: 'read', actions: [] } })).toEqual([])
    expect(givableRolesOf(actor('editor'))).toEqual([])
    expect(givableRolesOf({ ...actor('ai'), customRole: 'shop.manager' })).toEqual([])
    // A grant without roles gives nothing.
    setCustomRoles([{ key: 'shop.manager', name: 'Manager', plugin: 'shop', grants: [{ action: 'team.roles.give' }] }])
    expect(givableRolesOf(holder)).toEqual([])
  })

  it('keeps an admin\'s own roles from team.roles.give: only a module\'s team role holds it', () => {
    expect(isAssignable('team.roles.give')).toBe(false)
    expect(isAssignable('content.read')).toBe(true)
  })

  it('turns the Roles screen\'s view into grants and back, conditions on the grants they narrow', () => {
    const view = { actions: ['collections.notes.update', 'collections.notes.read', 'content.read'], fieldRules: { notes: { body: 'read' as const } }, entryLimits: { notes: 'group' as const }, gives: ['shop.clerk'] }
    const grants = roleGrants(view)
    expect(grants).toEqual([
      { action: 'collections.notes.read', fields: { body: 'read' } },
      { action: 'collections.notes.update', fields: { body: 'read' }, entries: 'group' },
      { action: 'content.read' },
      { action: 'team.roles.give', roles: ['shop.clerk'] }
    ])
    expect(roleView(grants)).toEqual({ ...view, actions: [...view.actions].sort() })
  })
})

describe('conditions on any grant, and the built-in roles (decision 0010 points 2, 3 and 8)', () => {
  afterEach(() => resetPermissions())

  it('reads a module action\'s entries condition from its grant, and a collection\'s from its limit', () => {
    registerActions('shop', { 'shop.orders.read': [], 'shop.orders.manage': [] } as never)
    registerCollectionActions([{ slug: 'notes' }] as never)
    setCustomRoles([{ key: 'clerk', grants: [{ action: 'shop.orders.read', entries: 'group' }, { action: 'shop.orders.manage' }, { action: 'collections.notes.update', entries: 'own' }, { action: 'collections.notes.read' }] }])
    const clerk: Actor = { ...actor('editor'), customRole: 'clerk' }
    expect(entriesConditionOf(clerk, 'shop.orders.read')).toBe('group')
    expect(entriesConditionOf(clerk, 'shop.orders.manage')).toBeNull()
    expect(entriesConditionOf(clerk, 'collections.notes.update')).toBe('own')
    expect(entriesConditionOf(clerk, 'collections.notes.read')).toBeNull()
    expect(entriesConditionOf(actor('editor'), 'shop.orders.read')).toBeNull()
  })

  it('checks one row with assertCan and its target: the creator, or a group shared with the member', () => {
    registerActions('shop', { 'shop.orders.read': [] } as never)
    setCustomRoles([{ key: 'clerk', grants: [{ action: 'shop.orders.read', entries: 'group' }] }])
    const clerk: Actor = { ...actor('editor'), customRole: 'clerk' }
    const row = (createdBy: string | null, groups: string[]) => ({ entry: { createdBy, groups }, groups: ['north'] })
    expect(() => assertCan(clerk, 'shop.orders.read' as Action, row(clerk.id, []))).not.toThrow()
    expect(() => assertCan(clerk, 'shop.orders.read' as Action, row('someone', ['north']))).not.toThrow()
    expect(() => assertCan(clerk, 'shop.orders.read' as Action, row('someone', ['south']))).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    // Without a row, the grant alone decides.
    expect(() => assertCan(clerk, 'shop.orders.read' as Action)).not.toThrow()
  })

  it('lists what each built-in role holds now', () => {
    registerActions('shop', { 'shop.orders.read': [] } as never, { editor: ['shop.orders.read'] } as never)
    expect(builtInGrantsOf('admin')).toContain('shop.orders.read')
    expect(builtInGrantsOf('admin')).toContain('settings.update')
    expect(builtInGrantsOf('editor')).toContain('shop.orders.read')
    expect(builtInGrantsOf('editor')).not.toContain('settings.update')
    expect(builtInGrantsOf('ai')).toEqual([...builtInGrantsOf('ai')].sort())
  })
})

describe('steps: what only a ceiling limits (decision 0010 point 4)', () => {
  afterEach(() => resetPermissions())

  /** Every kind of principal, with each kind of token on the members that may have one. */
  const principals: [string, Actor][] = [
    ['admin', actor('admin')],
    ['editor', actor('editor')],
    ['custom role granting nothing', { ...actor('editor'), customRole: 'grants-nothing' }],
    ['ai', actor('ai')],
    ...(['read', 'build', 'data', 'automation'] as const).flatMap(kind => (['admin', 'editor'] as const).map((role): [string, Actor] => [`${role}'s ${kind} token`, { ...actor(role), token: { kind, actions: [] } }])),
    ['ai\'s mcp token', { ...actor('ai'), token: { kind: 'mcp', actions: [] } }],
    ['plugin', moduleActor('shop')],
    ['program', programActor('sync', [])],
    ['core\'s own work', systemActor('retention')]
  ]

  /** What the hand-written checks the steps replaced allowed, each as it read the actor. */
  const before: Record<CoreStep, (who: Actor) => boolean> = {
    // auth.ts: an active team member who isn't an AI account; and, where the provider is required, an admin.
    'team.sign-in': who => !who.token && (who.role === 'admin' || who.role === 'editor'),
    'team.sign-in.without-provider': who => !who.token && who.role === 'admin',
    // previews.ts: an admin or an editor, signed in, no token.
    'content.preview.make': who => (who.role === 'admin' || who.role === 'editor') && !who.token,
    // ai-changes.ts and media.ts: anyone but an AI team member (core's own work holds neither update).
    'ai.changes.revert': who => who.role !== 'ai' && who.role !== 'system',
    'media.edit': who => who.role !== 'ai' && who.role !== 'system'
  }

  it.each(Object.keys(STEPS) as CoreStep[])('decides %s as the check it replaced did, for every principal and token', (step) => {
    for (const [name, who] of principals) expect(can(who, step), name).toBe(before[step](who))
  })

  it('refuses a step by its ceiling, never for a missing grant, and core\'s own work for holding only its own set', () => {
    expect(decide(actor('ai'), 'media.edit')).toEqual({ allowed: false, reason: 'ceiling', class: 'never-ai' })
    expect(decide(actor('editor'), 'team.sign-in.without-provider')).toEqual({ allowed: false, reason: 'ceiling', class: 'admin' })
    expect(decide({ ...actor('editor'), token: { kind: 'automation', actions: [] } }, 'content.preview.make')).toEqual({ allowed: false, reason: 'ceiling', class: 'in-person' })
    expect(decide(systemActor('retention'), 'media.edit')).toEqual({ allowed: false, reason: 'not-granted' })
  })

  it('keeps steps out of the actions anyone is granted: not listed, not a role\'s, not a module\'s', () => {
    expect(listSteps().sort()).toEqual(Object.keys(STEPS).sort())
    for (const step of Object.keys(STEPS)) {
      expect(listActions(), step).not.toContain(step)
      expect(builtInGrantsOf('admin'), step).not.toContain(step)
      expect(classesOf(step), step).toEqual(STEPS[step])
      expect(() => setModuleGrants('shop', [step]), step).toThrow()
    }
  })
})

describe('the modules declare their own permissions (decision 0019 point 1.3)', () => {
  afterEach(() => resetPermissions())

  it('registers every module\'s declaration at start: its actions, namespaces, defaults, system grants and steps', () => {
    for (const declaration of MODULE_PERMISSIONS) {
      for (const action of Object.keys(declaration.actions)) expect(listActions(), action).toContain(action)
      for (const namespace of declaration.namespaces) expect(declaredNamespaces(), namespace).toContain(namespace)
    }
    expect(declaredNamespaces()).toContain('modules')
    expect(builtInGrantsOf('editor')).toEqual(['build.report', 'content.read', 'media.delete', 'media.read', 'media.update', 'media.upload', 'rebuild.read', 'rebuild.trigger'])
    expect(builtInGrantsOf('ai')).toEqual(['content.read', 'media.read', 'media.update'])
  })

  it('keeps the modules\' declarations through a reset, and skips one registered again', () => {
    registerModulePermissions(MODULE_PERMISSIONS)
    resetPermissions()
    expect(can(actor('editor'), 'media.upload')).toBe(true)
    expect(listSteps()).toContain('team.sign-in')
  })

  it('refuses a second declaration of a module, an action outside its namespaces, and a namespace someone else declared', () => {
    const declaration = (module: string, rest: Partial<ModulePermissions>): ModulePermissions => ({ module, namespaces: [module], actions: {}, ...rest })
    expect(() => registerModulePermissions([declaration('media', { actions: { 'media.read': [] } })])).toThrow('Module "media" has declared its permissions already')
    expect(() => registerModulePermissions([declaration('probe', { actions: { 'media.crop': [] } })])).toThrow('Action "media.crop" must start with "probe."')
    expect(() => registerModulePermissions([declaration('probe', { steps: { 'other.step': [] } })])).toThrow('Action "other.step" must start with "probe."')
    expect(() => registerModulePermissions([declaration('probe', { namespaces: ['tokens'], actions: { 'tokens.rotate': [] } })])).toThrow('Namespace "tokens" is already declared by module team')
    expect(() => registerModulePermissions([declaration('probe', { namespaces: ['modules'] })])).toThrow('Namespace "modules" is already declared by the kernel')
    expect(() => registerActions('media', { 'media.crop': [] } as never)).toThrow('Namespace "media" is already declared by module media')
    expect(() => registerModulePermissions([declaration('probe', { system: ['media.read'] })])).toThrow('Module "probe" names actions it does not declare: media.read')
    expect(() => registerModulePermissions([declaration('probe', { grants: { editor: ['media.upload'] }, shared: ['team.read'] })])).toThrow('Module "probe" names actions it does not declare: media.upload, team.read')
    expect(() => registerModulePermissions([declaration('probe', { actions: { 'probe.thing': ['admin'] }, grants: { editor: ['probe.thing'] } })])).toThrow('Cannot grant "probe.thing" to the editor role: it is admin')
    // Nothing of a refused declaration stays.
    expect(declaredNamespaces()).not.toContain('probe')
    expect(listActions()).not.toContain('probe.thing')
  })

  it('gives core\'s own work what a module declares as system, and a token-only action to that token kind alone', async () => {
    // A registry of its own, so the probe module never reaches the other tests (a reset keeps the modules\' declarations).
    vi.resetModules()
    const fresh = await import('../../kernel/permissions.ts')
    fresh.registerModulePermissions([{ module: 'probe', namespaces: ['probe'], actions: { 'probe.sweep': [], 'probe.report': [] }, grants: { editor: ['probe.report'] }, system: ['probe.sweep'], tokenOnly: { 'probe.report': 'automation' } }])
    expect(fresh.can(systemActor('probe'), 'probe.sweep' as Action)).toBe(true)
    expect(fresh.can(systemActor('probe'), 'probe.report' as Action)).toBe(false)
    expect(fresh.can(actor('editor'), 'probe.report' as Action)).toBe(false)
    expect(fresh.can({ ...actor('editor'), token: { kind: 'automation', actions: ['probe.report'] } }, 'probe.report' as Action)).toBe(true)
    expect(fresh.can({ ...actor('admin'), token: { kind: 'build', actions: [] } }, 'probe.report' as Action)).toBe(false)
    vi.resetModules()
    expect(declaredNamespaces()).not.toContain('probe')
  })

  it('refuses to decide, register a module\'s actions or name the reserved names before any module declared its permissions, so a start that skipped them fails loudly', async () => {
    vi.resetModules()
    const fresh = await import('../../kernel/permissions.ts')
    const loader = await import('../../kernel/modules/loader.ts')
    expect(fresh.listActions()).toEqual(['modules.manage'])
    expect(() => fresh.decide(actor('admin'), 'content.read')).toThrow('No module has declared its permissions')
    expect(() => fresh.registerActions('shop', { 'shop.read': [] } as never)).toThrow('No module has declared its permissions')
    expect(() => loader.reservedNames()).toThrow('No module has declared its permissions')
    vi.resetModules()
  })
})

describe('actions a module registers as they come (decision 0010 point 4)', () => {
  afterEach(() => resetPermissions())
  const ai = actor('ai')
  const overMcp = { ...ai, token: { kind: 'mcp' as const, actions: [] } }
  const lift = { class: 'never-ai', surface: 'mcp' } as const

  it('never lets a module declare a lift (canary)', () => {
    expect(() => registerActions('probe', { 'probe.items.delete': { classes: ['never-ai'], lift } } as never, { ai: ['probe.items.delete'] } as never)).toThrow('Action "probe.items.delete" declares a lift: only a module may lift a class')
    expect(listActions()).not.toContain('probe.items.delete')
    expect(declaredNamespaces()).not.toContain('probe')
  })

  it('keeps their classes, lifts one over its surface alone, and gives core\'s own work what they say', () => {
    registerModuleActions('content', {
      'collections.parts.read': { classes: [], system: true },
      'collections.parts.delete': { classes: ['never-ai'], lift }
    }, { ai: ['collections.parts.read', 'collections.parts.delete'] })
    expect(classesOf('collections.parts.delete')).toEqual(['never-ai'])
    expect(can(overMcp, 'collections.parts.delete' as Action)).toBe(true)
    expect(can(ai, 'collections.parts.delete' as Action)).toBe(false)
    expect(decide({ ...ai, token: { kind: 'data', actions: ['collections.parts.delete'] } }, 'collections.parts.delete')).toEqual({ allowed: false, reason: 'ceiling', class: 'never-ai' })
    expect(mayHold('ai', 'collections.parts.delete')).toBe(false)
    expect(mayHold('ai', 'collections.parts.delete', ['mcp'])).toBe(true)
    expect(can(systemActor('probe'), 'collections.parts.read' as Action)).toBe(true)
    expect(can(systemActor('probe'), 'collections.parts.delete' as Action)).toBe(false)
    // Forgotten with their lift and their system grant, and registered again as new.
    unregisterActions(['collections.parts.read', 'collections.parts.delete'])
    expect(isRegistered('collections.parts.delete')).toBe(false)
    expect(systemActions()).not.toContain('collections.parts.read')
    registerModuleActions('content', { 'collections.parts.delete': { classes: ['never-ai'] } })
    expect(can(overMcp, 'collections.parts.delete' as Action)).toBe(false)
  })

  it('lifts never-ai over MCP alone: only the ai ceiling holds never-ai, and only the MCP token has the mcp surface', () => {
    expect(Object.entries(CEILINGS).filter(([, classes]) => classes.includes('never-ai')).map(([holder]) => holder)).toEqual(['ai'])
    expect(Object.entries(TOKEN_PRESETS).filter(([, preset]) => preset.surfaces.includes('mcp')).map(([kind]) => kind)).toEqual(['mcp'])
  })

  it('refuses a pattern with the g or y flag, which keeps its place between calls', () => {
    for (const registers of [/^sticky\./g, /^sticky\./y]) {
      const declaration: ModulePermissions = { module: 'sticky', namespaces: ['sticky'], actions: {}, registers }
      expect(() => registerModulePermissions([declaration])).toThrow('Module "sticky" registers its actions by a pattern with the g or y flag')
    }
  })

  it('refuses a module that declared nothing, a name its declaration does not register, and a lift of a class the action lacks', () => {
    expect(() => registerModuleActions('probe', { 'probe.thing': { classes: [] } })).toThrow('Module "probe" has not declared its permissions')
    expect(() => registerModuleActions('content', { 'content.write': { classes: [] } })).toThrow('Action "content.write" is not named as the module "content" registers its actions')
    expect(() => registerModuleActions('content', { 'collections.parts.burn': { classes: [] } })).toThrow('is not named as the module "content" registers its actions')
    expect(() => registerModuleActions('content', { 'collections.parts.update': { classes: [], lift } }, { ai: ['collections.parts.update'] })).toThrow('Action "collections.parts.update" lifts never-ai, which is not one of its classes')
    expect(() => registerModuleActions('content', { 'collections.parts.publish': { classes: ['never-ai'] } }, { ai: ['collections.parts.publish'] })).toThrow('Cannot grant "collections.parts.publish" to the ai role: it is never-ai')
    expect(listActions().filter(action => action.startsWith('collections.'))).toEqual([])
  })

  it('reads a grant\'s conditions, whatever the action', () => {
    registerCollectionActions([{ slug: 'notes' }] as never)
    setCustomRoles([{ key: 'clerk', grants: [{ action: 'collections.notes.update', entries: 'own', fields: { body: 'read' } }] }])
    const clerk = { ...actor('editor'), customRole: 'clerk' }
    expect(conditionOf(clerk, 'collections.notes.update')).toEqual({ action: 'collections.notes.update', entries: 'own', fields: { body: 'read' } })
    expect(conditionOf(clerk, 'collections.notes.read')).toBeNull()
    expect(conditionOf(actor('editor'), 'collections.notes.update')).toBeNull()
  })
})
