import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { Action } from '../../../../kernel/actions.ts'
import { can, entryLimitOf, fieldRulesOf, registerCollectionActions, resetPermissions, roleView } from '../../../../kernel/permissions.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { builtinCollections, clearCollections, registerCollections } from '../../../../features/entries/shared/index.ts'
// Collections with a site's pages and posts (decision 0013: no longer built in): the entry-probe fixture's.
import { probeCollections } from '../../../testing/fixtures/plugins/entry-probe/shared/collections.ts'
import { isAssignable } from '../../../../features/team/shared/roles.ts'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { createCustomRole, deleteCustomRole, listAssignableActions, listCustomRoles, loadCustomRoles, removePluginRoles, syncPluginRoles, updateCustomRole } from '../../../../features/team/server/roles.ts'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'
// Through the entry that loads every feature's manifest part first, as the API does.
import { loadPlugins } from '../../../../exports/plugins.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { createTeamMember, getCurrentTeamMember, listTeamMembers, resolveSession, signIn, updateTeamMember } from '../../../../features/team/server/team.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const PASSWORD = 'a-long-enough-password'
const unusedDb = {} as never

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
    }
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

  it('refuses a save from a form read before another admin changed the role (concurrency pass CP1)', async () => {
    const { key, ...form } = blogEditor
    const read = await createCustomRole(admin(), blogEditor)
    // One admin takes uploading off; another, whose form was open from before, adds the settings.
    const withoutUploads = form.actions.filter(action => action !== 'media.upload')
    const changed = await updateCustomRole(admin(), key, { ...form, actions: withoutUploads, baseUpdatedAt: read.updatedAt })
    expect(changed.updatedAt).not.toBe(read.updatedAt)
    await expect(updateCustomRole(admin(), key, { ...form, actions: [...form.actions, 'settings.read'], baseUpdatedAt: read.updatedAt }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect((await listCustomRoles(admin()))[0]!.actions).toEqual([...withoutUploads].sort())
    // From the role as it is now, the save goes through.
    expect((await updateCustomRole(admin(), key, { ...form, actions: [...withoutUploads, 'settings.read'], baseUpdatedAt: changed.updatedAt })).actions).toContain('settings.read')
  })

  it('answers CONFLICT, not a database error, for a role made with the same key at the same moment (concurrency pass CP1)', async () => {
    let creating: Promise<unknown> | null = null
    await test.db.transaction(async (tx) => {
      // Another admin's create of the same key, not yet committed.
      await tx.insert(tables.customRoles).values({ key: blogEditor.key, name: 'Other', description: '', grants: [] })
      creating = createCustomRole(admin(), blogEditor).catch((error: unknown) => error)
      await new Promise(resolve => setTimeout(resolve, 150))
    })
    expect(await creating).toMatchObject({ name: 'ShadeError', code: 'CONFLICT', key: 'team.errors.roleTaken' })
  })

  it('refuses a member given a role that is being deleted, as a role that does not exist (concurrency pass CP1)', async () => {
    await createCustomRole(admin(), blogEditor)
    const eva = await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor' })
    const saves: Promise<unknown>[] = []
    await test.db.transaction(async (tx) => {
      // The role's delete, as deleteCustomRole does it: the role held, nobody has it, gone; not yet committed.
      await tx.select().from(tables.customRoles).where(eq(tables.customRoles.key, blogEditor.key)).for('update')
      await tx.delete(tables.customRoles).where(eq(tables.customRoles.key, blogEditor.key))
      saves.push(
        createTeamMember(admin(), { email: 'finn@example.test', name: 'Finn', role: 'editor', customRole: blogEditor.key }).catch((error: unknown) => error),
        updateTeamMember(admin(), eva.id, { customRole: blogEditor.key }).catch((error: unknown) => error)
      )
      await new Promise(resolve => setTimeout(resolve, 150))
    })
    for (const outcome of await Promise.all(saves)) expect(outcome).toMatchObject({ name: 'ShadeError', code: 'VALIDATION', issues: [{ path: 'customRole', key: 'team.errors.roleMissing' }] })
  })

  it('gives an editor exactly the role\'s actions instead of the editor defaults', async () => {
    const role = await createCustomRole(admin(), blogEditor)
    expect(role).toMatchObject({ key: 'blog-editor', users: 0, actions: [...blogEditor.actions].sort() })
    const eva = await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor', password: PASSWORD })
    // The member carries the role's grants (decision 0050 point 3), one per action.
    expect(eva.customRole).toEqual({ key: 'blog-editor', name: 'Blog editor', grants: [...blogEditor.actions].sort().map(action => ({ action })) })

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

  it('keeps field rules per collection, which reach the permission check, the session and the audit (decision 0006 point 16)', async () => {
    const rules = { 'entry-probe-posts': { excerpt: 'hidden', date: 'read', title: 'edit' } } as const
    const created = await createCustomRole(admin(), { ...blogEditor, fieldRules: rules })
    // `edit` is the collection's own permission: never stored.
    expect(created.fieldRules).toEqual({ 'entry-probe-posts': { excerpt: 'hidden', date: 'read' } })
    const actor = { id: SYSTEM_ACTOR_ID, role: 'editor' as const, name: 'Eva', customRole: 'blog-editor' }
    expect(fieldRulesOf(actor, 'entry-probe-posts')).toEqual({ excerpt: 'hidden', date: 'read' })
    const eva = await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor' })
    expect(roleView((await getCurrentTeamMember(context({ ...actor, id: eva.id }))).customRole!.grants).fieldRules).toEqual({ 'entry-probe-posts': { excerpt: 'hidden', date: 'read' } })

    const changed = await updateCustomRole(admin(), 'blog-editor', { ...blogEditor, fieldRules: { 'entry-probe-posts': { excerpt: 'read' }, 'entry-probe-pages': {} } })
    expect(changed.fieldRules).toEqual({ 'entry-probe-posts': { excerpt: 'read' } })
    expect(fieldRulesOf(actor, 'entry-probe-posts')).toEqual({ excerpt: 'read' })
    const audit = (await test.db.select().from(tables.auditLog)).find(entry => entry.action === 'roles.update')
    expect(audit?.meta).toEqual({ added: [], removed: [], fieldRules: { 'entry-probe-posts': { excerpt: 'read' } } })
    // Left out, the rules stay as they are; an empty object takes them all off.
    expect((await updateCustomRole(admin(), 'blog-editor', blogEditor)).fieldRules).toEqual({ 'entry-probe-posts': { excerpt: 'read' } })
    expect((await updateCustomRole(admin(), 'blog-editor', { ...blogEditor, fieldRules: {} })).fieldRules).toEqual({})
    expect(fieldRulesOf(actor, 'entry-probe-posts')).toEqual({})

    // Only top-level fields of registered collections.
    await expect(updateCustomRole(admin(), 'blog-editor', { ...blogEditor, fieldRules: { nope: { title: 'read' } } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'fieldRules' }] })
    await expect(updateCustomRole(admin(), 'blog-editor', { ...blogEditor, fieldRules: { 'entry-probe-pages': { 'seo.title': 'hidden' } } })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A collection's title field may be read only, never hidden.
    await expect(updateCustomRole(admin(), 'blog-editor', { ...blogEditor, fieldRules: { 'entry-probe-posts': { title: 'hidden' } } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'fieldRules', message: expect.stringContaining('title field') }] })
  })

  it('keeps entry limits per collection, which reach the permission check and the audit (decision 0006 point 17)', async () => {
    const created = await createCustomRole(admin(), { ...blogEditor, entryLimits: { 'entry-probe-posts': 'own', 'entry-probe-pages': 'all' } })
    // `all` is every entry: never stored.
    expect(created.entryLimits).toEqual({ 'entry-probe-posts': 'own' })
    const actor = { id: SYSTEM_ACTOR_ID, role: 'editor' as const, name: 'Eva', customRole: 'blog-editor' }
    expect(entryLimitOf(actor, 'entry-probe-posts')).toBe('own')
    const audit = async (action: string) => (await test.db.select().from(tables.auditLog)).find(entry => entry.action === action)?.meta
    expect(await audit('roles.create')).toMatchObject({ entryLimits: { 'entry-probe-posts': 'own' } })

    expect((await updateCustomRole(admin(), 'blog-editor', { ...blogEditor, entryLimits: { 'entry-probe-posts': 'group' } })).entryLimits).toEqual({ 'entry-probe-posts': 'group' })
    expect(entryLimitOf(actor, 'entry-probe-posts')).toBe('group')
    expect(await audit('roles.update')).toEqual({ added: [], removed: [], entryLimits: { 'entry-probe-posts': 'group' } })
    // Left out, the limits stay; an empty object takes them all off.
    expect((await updateCustomRole(admin(), 'blog-editor', blogEditor)).entryLimits).toEqual({ 'entry-probe-posts': 'group' })
    expect((await updateCustomRole(admin(), 'blog-editor', { ...blogEditor, entryLimits: {} })).entryLimits).toEqual({})
    expect(entryLimitOf(actor, 'entry-probe-posts')).toBeNull()

    // Only registered collections of more than one entry.
    await expect(updateCustomRole(admin(), 'blog-editor', { ...blogEditor, entryLimits: { nope: 'own' } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'entryLimits' }] })
    await expect(updateCustomRole(admin(), 'blog-editor', { ...blogEditor, entryLimits: { 'entry-probe-menu': 'own' } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'entryLimits', message: expect.stringContaining('single entry') }] })
    await expect(createCustomRole(admin(), { ...blogEditor, key: 'other', entryLimits: { 'entry-probe-posts': 'mine' as never } })).rejects.toMatchObject({ code: 'VALIDATION' })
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

describe.skipIf(!TEST_DATABASE_URL)('plugin roles', () => {
  let test: TestDatabase

  const ACTIONS = ['my-shop.orders.read', 'my-shop.orders.refund', 'my-shop.orders.manage', 'my-shop.stock.manage']
  const ROLES = {
    manager: { label: 'myShop.roles.manager', description: 'Runs the shop', required: ['my-shop.orders.read', 'my-shop.orders.refund'], actions: ['my-shop.orders.manage'], manages: ['manager', 'clerk'] },
    clerk: { label: 'myShop.roles.clerk', required: ['my-shop.stock.manage'] }
  }
  /** A plugin with team roles; tests change one part of a role at a time. */
  const shop = (roles: Record<string, unknown> = ROLES, name = 'my-shop', actions = ACTIONS): ShadePlugin => ({
    name,
    version: '1.0.0',
    description: 'Test shop',
    permissions: { actions: Object.fromEntries(actions.map(action => [action, []])) as never, grants: { editor: [actions[0]] as never[] }, roles: roles as never }
  })

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await loadPlugins([], { db: unusedDb, migrate: false })
    setPluginSwitch([], [])
    resetPermissions()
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
    }
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  /** Loads the plugins, as the API does at start, then keeps their roles. */
  async function start(...plugins: ShadePlugin[]) {
    const loaded = await loadPlugins(plugins, { db: unusedDb, migrate: false })
    await syncPluginRoles(test.db, loaded.plugins)
    await loadCustomRoles(test.db)
  }
  const roleOf = async (key: string) => (await listCustomRoles(admin())).find(role => role.key === key)

  it('keeps a plugin\'s roles under <plugin>.<role>, with the required and default actions, and what they manage', async () => {
    await start(shop())
    expect(await listCustomRoles(admin())).toEqual([
      expect.objectContaining({ key: 'my-shop.clerk', name: 'myShop.roles.clerk', plugin: 'my-shop', required: ['my-shop.stock.manage'], actions: ['my-shop.stock.manage'], manages: [] }),
      expect.objectContaining({ key: 'my-shop.manager', name: 'myShop.roles.manager', description: 'Runs the shop', plugin: 'my-shop', required: ['my-shop.orders.read', 'my-shop.orders.refund'], actions: ['my-shop.orders.manage', 'my-shop.orders.read', 'my-shop.orders.refund'], manages: ['my-shop.clerk', 'my-shop.manager'] })
    ])
    const manager = { id: SYSTEM_ACTOR_ID, role: 'editor' as const, name: 'Mia', customRole: 'my-shop.manager' }
    expect(can(manager, 'my-shop.orders.refund' as Action)).toBe(true)
    expect(can(manager, 'my-shop.stock.manage' as Action)).toBe(false)
    // An admin's own roles keep none of a plugin's parts.
    await createCustomRole(admin(), { key: 'office', name: 'Office', description: '', actions: ['my-shop.orders.read'] })
    expect(await roleOf('office')).toMatchObject({ plugin: null, required: [], manages: [] })
  })

  it('lets an admin rename a plugin role and change its other actions, never its required ones or anything outside the plugin', async () => {
    await start(shop())
    const changed = await updateCustomRole(admin(), 'my-shop.manager', { name: 'Shop boss', description: 'Runs it', actions: ['my-shop.orders.read', 'my-shop.orders.refund', 'my-shop.stock.manage'] })
    expect(changed).toMatchObject({ name: 'Shop boss', actions: ['my-shop.orders.read', 'my-shop.orders.refund', 'my-shop.stock.manage'], manages: ['my-shop.clerk', 'my-shop.manager'] })
    // A required action can't be taken off, even by a request the screen never makes.
    await expect(updateCustomRole(admin(), 'my-shop.manager', { name: 'Shop boss', actions: ['my-shop.orders.read'] })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'actions', message: expect.stringContaining('my-shop.orders.refund') }] })
    // Core's actions, the team's and another plugin's never join a plugin role.
    for (const action of ['media.read', 'content.read', 'team.manage', 'other-shop.orders.read']) {
      await expect(updateCustomRole(admin(), 'my-shop.manager', { name: 'Shop boss', actions: ['my-shop.orders.read', 'my-shop.orders.refund', action] }), action).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    expect(await roleOf('my-shop.manager')).toMatchObject({ actions: ['my-shop.orders.read', 'my-shop.orders.refund', 'my-shop.stock.manage'] })
    // It holds no collection's actions, so no field rules either (decision 0006 point 16).
    await expect(updateCustomRole(admin(), 'my-shop.manager', { name: 'Shop boss', actions: ['my-shop.orders.read', 'my-shop.orders.refund'], fieldRules: { 'entry-probe-posts': { excerpt: 'hidden' } } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'fieldRules' }] })
    // Only a plugin makes its roles: an admin can't make one in its name.
    await expect(createCustomRole(admin(), { key: 'my-shop.boss', name: 'Boss', description: '', actions: [] })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('refuses deleting a plugin role while the plugin is installed', async () => {
    await start(shop())
    await expect(deleteCustomRole(admin(), 'my-shop.clerk')).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await roleOf('my-shop.clerk')).toBeDefined()
  })

  it('on an update adds what the plugin newly declares, and never puts back what an admin took off', async () => {
    await start(shop())
    // The admin takes the default action off and adds another.
    await updateCustomRole(admin(), 'my-shop.manager', { name: 'Shop boss', actions: ['my-shop.orders.read', 'my-shop.orders.refund', 'my-shop.stock.manage'] })
    // The update makes the default action required, declares one more default and manages one role less.
    const updated = shop({ ...ROLES, manager: { ...ROLES.manager, required: [...ROLES.manager.required, 'my-shop.orders.manage'], actions: ['my-shop.stock.manage'], manages: ['clerk'] } })
    await start(updated)
    expect(await roleOf('my-shop.manager')).toMatchObject({
      name: 'Shop boss',
      required: ['my-shop.orders.manage', 'my-shop.orders.read', 'my-shop.orders.refund'],
      actions: ['my-shop.orders.manage', 'my-shop.orders.read', 'my-shop.orders.refund', 'my-shop.stock.manage'],
      manages: ['my-shop.clerk']
    })
    // The admin takes the new default off: loading again doesn't put it back.
    await updateCustomRole(admin(), 'my-shop.manager', { name: 'Shop boss', actions: ['my-shop.orders.manage', 'my-shop.orders.read', 'my-shop.orders.refund'] })
    await start(updated)
    expect(await roleOf('my-shop.manager')).toMatchObject({ actions: ['my-shop.orders.manage', 'my-shop.orders.read', 'my-shop.orders.refund'] })
  })

  it('removing the plugin takes its roles away and deactivates their members, who keep their history', async () => {
    await start(shop())
    const mia = await createTeamMember(admin(), { email: 'mia@example.test', name: 'Mia', role: 'editor', customRole: 'my-shop.manager' })
    const eva = await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor' })
    await loadPlugins([], { db: unusedDb, migrate: false })
    expect(await test.db.transaction(tx => removePluginRoles(tx, admin(), 'my-shop'))).toEqual({ roles: 2, deactivated: 1 })
    expect(await listCustomRoles(admin())).toEqual([])
    const rows = await test.db.select().from(tables.teamMembers)
    expect(rows.find(row => row.id === mia.id)).toMatchObject({ active: false, customRole: null, role: 'editor', needsRole: true })
    expect(rows.find(row => row.id === eva.id)).toMatchObject({ active: true, needsRole: false })
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.filter(entry => entry.action === 'roles.delete').map(entry => entry.targetId).sort()).toEqual(['my-shop.clerk', 'my-shop.manager'])
    expect(audit.find(entry => entry.action === 'team.manage' && entry.targetId === mia.id && entry.summary.startsWith('Deactivated'))?.meta).toMatchObject({ plugin: 'my-shop', changes: { active: { from: true, to: false } } })
  })

  it('reactivates a member whose plugin role went only with a role chosen in the same request', async () => {
    await start(shop())
    const mia = await createTeamMember(admin(), { email: 'mia@example.test', name: 'Mia', role: 'editor', customRole: 'my-shop.manager' })
    const eva = await createTeamMember(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor' })
    await loadPlugins([], { db: unusedDb, migrate: false })
    await test.db.transaction(tx => removePluginRoles(tx, admin(), 'my-shop'))
    expect((await listTeamMembers(admin(), { role: 'editor' })).items.find(item => item.id === mia.id)).toMatchObject({ active: false, needsRole: true })
    // Without a role she would fall back to the editor defaults: refused, also with the role alone.
    await expect(updateTeamMember(admin(), mia.id, { active: true })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'customRole', key: 'team.errors.needsRole' }] })
    await expect(updateTeamMember(admin(), mia.id, { active: true, role: 'editor' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // The editor defaults chosen on purpose, or another role, are fine; and she is no longer marked.
    expect(await updateTeamMember(admin(), mia.id, { active: true, customRole: null })).toMatchObject({ active: true, customRole: null, needsRole: false })
    // Someone deactivated by hand is reactivated as before.
    await updateTeamMember(admin(), eva.id, { active: false })
    expect(await updateTeamMember(admin(), eva.id, { active: true })).toMatchObject({ active: true, needsRole: false })
  })

  it('turning the plugin off changes nothing: the roles and their members stay', async () => {
    await start(shop())
    const mia = await createTeamMember(admin(), { email: 'mia@example.test', name: 'Mia', role: 'editor', customRole: 'my-shop.manager' })
    setPluginSwitch(['my-shop'], [])
    await start(shop())
    expect((await roleOf('my-shop.manager'))?.users).toBe(1)
    expect((await test.db.select().from(tables.teamMembers)).find(row => row.id === mia.id)).toMatchObject({ active: true, customRole: 'my-shop.manager' })
  })

  it('leaves the roles of a plugin that did not load alone', async () => {
    // A package left out at start keeps its roles until it is removed.
    await start(shop({ boss: { label: 'Boss' } }, 'other-shop', ['other-shop.orders.read']))
    await start(shop())
    expect(await roleOf('other-shop.boss')).toMatchObject({ plugin: 'other-shop' })
  })

  it('drops a role an update no longer declares, deactivating its members', async () => {
    await start(shop())
    const carl = await createTeamMember(admin(), { email: 'carl@example.test', name: 'Carl', role: 'editor', customRole: 'my-shop.clerk' })
    await start(shop({ manager: { ...ROLES.manager, manages: ['manager'] } }))
    expect(await roleOf('my-shop.clerk')).toBeUndefined()
    expect((await test.db.select().from(tables.teamMembers)).find(row => row.id === carl.id)).toMatchObject({ active: false, customRole: null })
  })
})
