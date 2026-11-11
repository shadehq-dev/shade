import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import type { Action } from '../../../../kernel/actions.ts'
import { can, registerCollectionActions, resetPermissions } from '../../../../kernel/permissions.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { builtinCollections, clearCollections, registerCollections } from '../../../../features/entries/shared/index.ts'
// Collections with a site's pages and posts (decision 0013: no longer built in): the entry-probe fixture's.
import { probeCollections } from '../../../testing/fixtures/plugins/entry-probe/shared/collections.ts'
import { isAssignable } from '../../../../features/team/shared/roles.ts'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { createCustomRole, deleteCustomRole, listAssignableActions, listCustomRoles, loadCustomRoles, updateCustomRole } from '../../../../features/team/server/roles.ts'
import { createTeamMember, getCurrentTeamMember, resolveSession, signIn, updateTeamMember } from '../../../../features/team/server/team.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const PASSWORD = 'a-long-enough-password'

describe('what a custom role may hold', () => {
  it('keeps users, tokens, the audit log, settings and plugins with admins', () => {
    for (const action of ['team.manage', 'team.read', 'tokens.manage', 'audit.read', 'settings.update', 'plugins.manage', 'plugins.read', 'private.read']) expect(isAssignable(action)).toBe(false)
    for (const action of ['collections.entry-probe-pages.update', 'collections.entry-probe-posts.publish', 'settings.read', 'bookings.read']) expect(isAssignable(action)).toBe(true)
  })
})

describe.skipIf(!TEST_DATABASE_URL)('custom roles', () => {
  let test: TestDatabase
  let auth: TeamAuth

  beforeAll(() => {
    registerCollections([...builtinCollections, ...probeCollections])
    registerCollectionActions([...builtinCollections, ...probeCollections])
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
    await loadCustomRoles(test.db)
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    get rebuild(): never {
      throw new Error('unused')
    },
    hooks: noopHooks
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })

  const blogEditor = { key: 'blog-editor', name: 'Blog editor', description: 'Only posts', actions: ['collections.entry-probe-posts.read', 'collections.entry-probe-posts.create', 'collections.entry-probe-posts.update', 'media.read', 'media.upload'] }

  it('lets a role read the settings, but not the records with personal data behind them', async () => {
    // Visitors, payments and the email log need private.read, which stays with admins (architecture review 2, bug 4).
    await createCustomRole(admin(), { key: 'office', name: 'Office', description: '', actions: ['settings.read', 'content.read'] })
    await expect(createCustomRole(admin(), { key: 'snoop', name: 'Snoop', description: '', actions: ['private.read'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    const actor = { id: SYSTEM_ACTOR_ID, role: 'editor' as const, name: 'Olga', customRole: 'office' }
    expect(can(actor, 'settings.read')).toBe(true)
    expect(can(actor, 'private.read')).toBe(false)
    expect(can({ role: 'admin' }, 'private.read')).toBe(true)
  })

  it('gives an editor exactly the role\'s actions instead of the editor defaults', async () => {
    const role = await createCustomRole(admin(), blogEditor)
    expect(role).toMatchObject({ key: 'blog-editor', users: 0, actions: [...blogEditor.actions].sort() })
    const eva = await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor', password: PASSWORD })
    expect(eva.customRole).toEqual({ key: 'blog-editor', name: 'Blog editor', actions: [...blogEditor.actions].sort() })

    const actor = { id: eva.id, role: 'editor' as const, name: 'Eva', customRole: 'blog-editor' }
    expect(can(actor, 'collections.entry-probe-posts.update' as Action)).toBe(true)
    expect(can(actor, 'collections.entry-probe-posts.publish' as Action)).toBe(false)
    expect(can(actor, 'collections.entry-probe-pages.update' as Action)).toBe(false)
    // A plain editor keeps the defaults.
    expect(can({ role: 'editor' }, 'collections.entry-probe-pages.update' as Action)).toBe(true)
    expect((await listCustomRoles(admin()))[0]!.users).toBe(1)
  })

  it('reaches the session: a signed-in editor carries the role', async () => {
    await createCustomRole(admin(), blogEditor)
    await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor', password: PASSWORD })
    const result = await signIn(context(null), auth, { email: 'eva@example.test', password: PASSWORD }, new Headers())
    const cookie = new Headers({ cookie: result.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') })
    const actor = (await resolveSession(context(null), auth, cookie)).value
    expect(actor).toMatchObject({ role: 'editor', customRole: 'blog-editor' })
    expect((await getCurrentTeamMember(context(actor))).customRole?.key).toBe('blog-editor')
  })

  it('changes take effect at once, and the role can be taken away', async () => {
    await createCustomRole(admin(), blogEditor)
    const eva = await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor' })
    const actor = { id: eva.id, role: 'editor' as const, name: 'Eva', customRole: 'blog-editor' }
    await updateCustomRole(admin(), 'blog-editor', { ...blogEditor, actions: [...blogEditor.actions, 'collections.entry-probe-posts.publish'] })
    expect(can(actor, 'collections.entry-probe-posts.publish' as Action)).toBe(true)
    const audit = (await test.db.select().from(tables.auditLog)).find(entry => entry.action === 'roles.update')
    expect(audit?.meta).toEqual({ added: ['collections.entry-probe-posts.publish'], removed: [] })

    expect((await updateTeamMember(admin(), eva.id, { customRole: null })).customRole).toBeNull()
    // Becoming an admin clears it too.
    await updateTeamMember(admin(), eva.id, { customRole: 'blog-editor' })
    expect((await updateTeamMember(admin(), eva.id, { role: 'admin' })).customRole).toBeNull()
  })

  it('refuses admins\' actions, unknown actions and keys, roles for non-editors, and deleting a role in use', async () => {
    await expect(createCustomRole(admin(), { ...blogEditor, actions: ['team.manage'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createCustomRole(admin(), { ...blogEditor, actions: ['pages.fly'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createCustomRole(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'E' }), blogEditor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await createCustomRole(admin(), blogEditor)
    await expect(createCustomRole(admin(), blogEditor)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(createTeamMember(admin(), { email: 'ai@example.test', name: 'Bot', role: 'ai', customRole: 'blog-editor' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createTeamMember(admin(), { email: 'x@example.test', name: 'X', role: 'editor', customRole: 'nope' })).rejects.toMatchObject({ code: 'VALIDATION' })

    const eva = await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor' })
    await expect(deleteCustomRole(admin(), 'blog-editor')).rejects.toMatchObject({ code: 'CONFLICT' })
    await updateTeamMember(admin(), eva.id, { customRole: null })
    await deleteCustomRole(admin(), 'blog-editor')
    expect(await listCustomRoles(admin())).toEqual([])
    expect(can({ role: 'editor', customRole: 'blog-editor' }, 'collections.entry-probe-posts.read' as Action)).toBe(false)

    const assignable = await listAssignableActions(admin())
    expect(assignable).toContain('collections.entry-probe-posts.publish')
    expect(assignable).not.toContain('team.manage')
  })
})
