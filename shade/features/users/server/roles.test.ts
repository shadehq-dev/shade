import { readFileSync } from 'node:fs'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { can, registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { isAssignable } from '../shared/roles'
import { createEditorAuth, type EditorAuth } from './auth'
import { createCustomRole, deleteCustomRole, listAssignableActions, listCustomRoles, loadCustomRoles, updateCustomRole } from './roles'
import { createUser, getCurrentUser, resolveSession, signIn, updateUser } from './users'

const PASSWORD = 'a-long-enough-password'

describe('what a custom role may hold', () => {
  it('keeps users, tokens, the audit log, settings and plugins with admins', () => {
    for (const action of ['users.manage', 'users.read', 'tokens.manage', 'audit.read', 'settings.update', 'plugins.manage', 'plugins.read', 'private.read']) expect(isAssignable(action)).toBe(false)
    for (const action of ['collections.pages.update', 'collections.posts.publish', 'settings.read', 'bookings.read']) expect(isAssignable(action)).toBe(true)
  })
})

describe.skipIf(!TEST_DATABASE_URL)('custom roles', () => {
  let test: TestDatabase
  let auth: EditorAuth

  beforeAll(() => {
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    auth = createEditorAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
    await loadCustomRoles(test.db)
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    actor,
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    get deploy(): never {
      throw new Error('unused')
    },
    hooks: noopHooks
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })

  it('renames the page actions roles hold when pages became a collection (migration 0001, cleanup step 4)', async () => {
    await test.db.insert(tables.customRoles).values([
      { key: 'old-writer', name: 'Writer', actions: ['pages.read', 'pages.update', 'media.read'] },
      { key: 'old-media', name: 'Media', actions: ['media.read'] }
    ])
    const migration = readFileSync(new URL('../../../platform/db/migrations/0001_pages_actions_to_collection_actions.sql', import.meta.url), 'utf8')
    await test.db.execute(sql.raw(migration))
    const actionsOf = async (key: string) => (await test.db.select().from(tables.customRoles).where(eq(tables.customRoles.key, key)))[0]!.actions
    expect(await actionsOf('old-writer')).toEqual(['collections.pages.read', 'collections.pages.update', 'media.read', 'site.read'])
    expect(await actionsOf('old-media')).toEqual(['media.read'])
  })
  const blogEditor = { key: 'blog-editor', name: 'Blog editor', description: 'Only posts', actions: ['collections.posts.read', 'collections.posts.create', 'collections.posts.update', 'media.read', 'media.upload'] }

  it('lets a role read the settings, but not the records with personal data behind them', async () => {
    // Visitors, payments and the email log need private.read, which stays with admins (architecture review 2, bug 4).
    await createCustomRole(admin(), { key: 'office', name: 'Office', description: '', actions: ['settings.read', 'site.read'] })
    await expect(createCustomRole(admin(), { key: 'snoop', name: 'Snoop', description: '', actions: ['private.read'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    const actor = { id: SYSTEM_ACTOR_ID, role: 'editor' as const, name: 'Olga', customRole: 'office' }
    expect(can(actor, 'settings.read')).toBe(true)
    expect(can(actor, 'private.read')).toBe(false)
    expect(can({ role: 'admin' }, 'private.read')).toBe(true)
  })

  it('gives an editor exactly the role\'s actions instead of the editor defaults', async () => {
    const role = await createCustomRole(admin(), blogEditor)
    expect(role).toMatchObject({ key: 'blog-editor', users: 0, actions: [...blogEditor.actions].sort() })
    const eva = await createUser(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor', password: PASSWORD })
    expect(eva.customRole).toEqual({ key: 'blog-editor', name: 'Blog editor', actions: [...blogEditor.actions].sort() })

    const actor = { id: eva.id, role: 'editor' as const, name: 'Eva', customRole: 'blog-editor' }
    expect(can(actor, 'collections.posts.update')).toBe(true)
    expect(can(actor, 'collections.posts.publish')).toBe(false)
    expect(can(actor, 'collections.pages.update')).toBe(false)
    // A plain editor keeps the defaults.
    expect(can({ role: 'editor' }, 'collections.pages.update')).toBe(true)
    expect((await listCustomRoles(admin()))[0]!.users).toBe(1)
  })

  it('reaches the session: a signed-in editor carries the role', async () => {
    await createCustomRole(admin(), blogEditor)
    await createUser(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor', password: PASSWORD })
    const result = await signIn(context(null), auth, { email: 'eva@example.test', password: PASSWORD }, new Headers())
    const cookie = new Headers({ cookie: result.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') })
    const actor = (await resolveSession(context(null), auth, cookie)).value
    expect(actor).toMatchObject({ role: 'editor', customRole: 'blog-editor' })
    expect((await getCurrentUser(context(actor))).customRole?.key).toBe('blog-editor')
  })

  it('changes take effect at once, and the role can be taken away', async () => {
    await createCustomRole(admin(), blogEditor)
    const eva = await createUser(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor' })
    const actor = { id: eva.id, role: 'editor' as const, name: 'Eva', customRole: 'blog-editor' }
    await updateCustomRole(admin(), 'blog-editor', { ...blogEditor, actions: [...blogEditor.actions, 'collections.posts.publish'] })
    expect(can(actor, 'collections.posts.publish')).toBe(true)
    const audit = (await test.db.select().from(tables.auditLog)).find(entry => entry.action === 'roles.update')
    expect(audit?.meta).toEqual({ added: ['collections.posts.publish'], removed: [] })

    expect((await updateUser(admin(), eva.id, { customRole: null })).customRole).toBeNull()
    // Becoming an admin clears it too.
    await updateUser(admin(), eva.id, { customRole: 'blog-editor' })
    expect((await updateUser(admin(), eva.id, { role: 'admin' })).customRole).toBeNull()
  })

  it('refuses admins\' actions, unknown actions and keys, roles for non-editors, and deleting a role in use', async () => {
    await expect(createCustomRole(admin(), { ...blogEditor, actions: ['users.manage'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createCustomRole(admin(), { ...blogEditor, actions: ['pages.fly'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createCustomRole(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'E' }), blogEditor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await createCustomRole(admin(), blogEditor)
    await expect(createCustomRole(admin(), blogEditor)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(createUser(admin(), { email: 'ai@example.test', name: 'Bot', role: 'ai', customRole: 'blog-editor' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createUser(admin(), { email: 'x@example.test', name: 'X', role: 'editor', customRole: 'nope' })).rejects.toMatchObject({ code: 'VALIDATION' })

    const eva = await createUser(admin(), { email: 'eva@example.test', name: 'Eva', role: 'editor', customRole: 'blog-editor' })
    await expect(deleteCustomRole(admin(), 'blog-editor')).rejects.toMatchObject({ code: 'CONFLICT' })
    await updateUser(admin(), eva.id, { customRole: null })
    await deleteCustomRole(admin(), 'blog-editor')
    expect(await listCustomRoles(admin())).toEqual([])
    expect(can({ role: 'editor', customRole: 'blog-editor' }, 'collections.posts.read')).toBe(false)

    const assignable = await listAssignableActions(admin())
    expect(assignable).toContain('collections.posts.publish')
    expect(assignable).not.toContain('users.manage')
  })
})
