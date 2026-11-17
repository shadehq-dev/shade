// The alert rule it raises, registered by its part as the API loads it (review foundation 9).
import '../../../../features/users/server/alerts.ts'
import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { loadPlugins, loadDevPlugins, type ShadePlugin } from '../../../../exports/plugins.ts'
import { forPlugin, bindRequestUser } from '../../../../kernel/context.ts'
import { pluginActor } from '../../../../kernel/actor.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { can, mayHold } from '../../../../kernel/permissions.ts'
import { assignUserRole, inScope } from '../../../../plugin-sdk/server.ts'
import { checkAlerts } from '../../../../features/errors/server/alerts.ts'
import { erasePersonalData, exportOwnPersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { isAssignable } from '../../../../features/team/shared/roles.ts'
import { forgetUserRolesOf } from '../../../../features/users/server/index.ts'
import { userProbeTasks } from '../../../testing/fixtures/plugins/user-probe/server/places.sql.ts'
import { assignUserRoleAs, giveUserRole, listUserRoleOptions, listUserMemberships, takeUserRole, userRolesFor } from '../../../../features/users/server/roles.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * User roles (decision 0011) on Postgres, with core's user-probe fixture: helpers of a place read its tasks,
 * keepers of a place also give the helper role there, members ping. Admins give and take roles on the user's
 * screen; a user only through the SDK's `assignUserRole`.
 */

const fixtures = fileURLToPath(new URL('../../../testing/fixtures/plugins', import.meta.url))

/** Builds on the probe: reads what its helpers may do, through the role it shares. */
const reader: ShadePlugin = {
  name: 'probe-reader',
  version: '1.0.0',
  description: 'Test only',
  requires: { 'user-probe': '^0.1.0' },
  server: { routes: [{ method: 'GET', path: '/tasks', auth: { user: 'user-probe:tasks.read' }, handler: async () => [] }] }
}
/** Roles, but none that can give: its members can give nothing. */
const flat: ShadePlugin = {
  name: 'flat-roles',
  version: '1.0.0',
  description: 'Test only',
  users: { roles: { fan: { can: ['cheer'] } } }
}
/** A default role every confirmed account has, and one above it that is given (decision 0011 point 11). */
const everyone: ShadePlugin = {
  name: 'everyone-roles',
  version: '1.0.0',
  description: 'Test only',
  users: { roles: { regular: { default: true, can: ['visit'] }, vip: { includes: ['regular'], can: ['skip'] } } }
}
/** No roles of its own and no requirements: sees nobody's roles. */
const stranger: ShadePlugin = { name: 'stranger', version: '1.0.0', description: 'Test only' }

describe('user roles (decision 0011)', () => {
  let test: TestDatabase
  let places: { a: string, b: string }
  let admin: { id: string }

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevPlugins([`${fixtures}/user-probe`])
    await loadPlugins([probe!.plugin, reader, flat, everyone, stranger], { db: test.db, migrate: true, pluginsDir: fixtures })
    const rows = await test.db.execute<{ id: string, name: string }>(sql`insert into user_probe_places (name) values ('Zuid'), ('Noord') returning id, name`)
    places = { a: rows.find(row => row.name === 'Zuid')!.id, b: rows.find(row => row.name === 'Noord')!.id }
    ;[admin] = await test.db.insert(tables.teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin' }).returning() as unknown as [{ id: string }]
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.users)
    await test.db.delete(tables.auditLog)
    await test.db.delete(tables.securityAlerts)
    await test.db.delete(tables.providerSettings)
    await test.db.delete(userProbeTasks)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: admin.id, role, name: 'Anna' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
  /** What a plugin's user route gets: its own actor, in a context core made for it. */
  const pluginCtx = (plugin: string) => forPlugin(Object.create(ctx(), { actor: { value: pluginActor(plugin), enumerable: true } }) as ServiceContext, plugin)
  /** What the dispatcher hands a user route of `plugin` called by `userId`: that context, bound to them. */
  const userCtx = (plugin: string, userId: string) => forPlugin(bindRequestUser(Object.create(ctx(), { actor: { value: pluginActor(plugin), enumerable: true } }) as ServiceContext, userId, plugin), plugin)

  const user = async (email: string, confirmed = true) => (await test.db.insert(tables.users).values({ email, name: email.split('@')[0]!, emailVerified: confirmed }).returning())[0]!
  const rolesOf = async (id: string) => (await test.db.select().from(tables.userMemberships).where(eq(tables.userMemberships.userId, id))).map(row => `${row.role}${row.scope ? `@${row.scope === places.a ? 'a' : 'b'}` : ''}`).sort()

  it('lets admins only give and take roles: a permission no custom role and no plugin can hold', async () => {
    const ann = await user('ann@example.test')
    await expect(giveUserRole(ctx('editor'), ann.id, { role: 'user-probe:member' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(isAssignable('users.roles')).toBe(false)
    expect(!mayHold('plugin', 'users.roles')).toBe(true)
    expect(can({ role: 'admin' }, 'users.roles')).toBe(true)

    const given = await giveUserRole(ctx(), ann.id, { role: 'user-probe:keeper', scope: places.a })
    expect(given).toMatchObject([{ role: 'user-probe:keeper', known: true, scope: places.a, scopeLabel: 'Zuid', givenBy: { kind: 'admin', name: 'Anna' } }])
    await expect(takeUserRole(ctx('editor'), ann.id, given[0]!.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await takeUserRole(ctx(), ann.id, given[0]!.id)).toEqual([])
    await expect(takeUserRole(ctx(), ann.id, given[0]!.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // Each change is audited: who, which user, which role and scope.
    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'users.roles'))
    expect(audit.map(entry => [entry.targetId, entry.actorId, (entry.meta as { change: string }).change, (entry.meta as { role: string }).role, (entry.meta as { scope: string }).scope]))
      .toEqual([[ann.id, admin.id, 'give', 'user-probe:keeper', places.a], [ann.id, admin.id, 'take', 'user-probe:keeper', places.a]])
  })

  it('gives a scoped role only for a row of its scope table, an unscoped one without, to a confirmed account, once', async () => {
    const ann = await user('ann@example.test')
    const unconfirmed = await user('una@example.test', false)
    await expect(giveUserRole(ctx(), ann.id, { role: 'user-probe:helper' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveUserRole(ctx(), ann.id, { role: 'user-probe:helper', scope: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveUserRole(ctx(), ann.id, { role: 'user-probe:member', scope: places.a })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveUserRole(ctx(), ann.id, { role: 'user-probe:nobody' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveUserRole(ctx(), unconfirmed.id, { role: 'user-probe:member' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveUserRole(ctx(), '00000000-0000-4000-8000-000000000000', { role: 'user-probe:member' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:member' })
    await expect(giveUserRole(ctx(), ann.id, { role: 'user-probe:member' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:helper', scope: places.a })
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:helper', scope: places.b })
    expect(await rolesOf(ann.id)).toEqual(['user-probe:helper@a', 'user-probe:helper@b', 'user-probe:member'])
  })

  it('offers every loaded plugin\'s roles with what they give and can give, and the rows a scoped one is given for', async () => {
    const options = await listUserRoleOptions(ctx())
    // Never a default role: every confirmed account has it already.
    expect(options.map(option => option.role)).toEqual(['everyone-roles:vip', 'flat-roles:fan', 'user-probe:helper', 'user-probe:keeper', 'user-probe:member'])
    expect(options.find(option => option.role === 'user-probe:keeper')).toEqual({
      role: 'user-probe:keeper',
      plugin: 'user-probe',
      name: 'keeper',
      abilities: ['user-probe.tasks.manage', 'user-probe.tasks.read'],
      includes: ['user-probe:helper'],
      gives: ['user-probe:helper'],
      scope: 'places',
      scopes: [{ id: places.b, label: 'Noord' }, { id: places.a, label: 'Zuid' }]
    })
    await expect(listUserRoleOptions(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('raises a security alert when a role that can give others is given, never for one that can give none', async () => {
    const ann = await user('ann@example.test')
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:helper', scope: places.a })
    expect(await checkAlerts(ctx(), new Date(Date.now() + 1))).toEqual([])
    await new Promise(resolve => setTimeout(resolve, 5))
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:keeper', scope: places.a })
    expect(await checkAlerts(ctx(), new Date(Date.now() + 1))).toEqual(['user-roles'])
  })

  it('lets a keeper give and take the helper role only in their own places, never their own level, another plugin\'s role or their own roles', async () => {
    const kim = await user('kim@example.test')
    const bob = await user('bob@example.test')
    const una = await user('una@example.test', false)
    await giveUserRole(ctx(), kim.id, { role: 'user-probe:keeper', scope: places.a })
    const as = (change: Parameters<typeof assignUserRoleAs>[3], by = kim.id, plugin = 'user-probe') => assignUserRoleAs(userCtx(plugin, by), plugin, by, change)

    expect(await as({ user: { email: 'BOB@example.test' }, role: 'helper', scope: places.a })).toEqual({ changed: true })
    expect(await as({ user: { id: bob.id }, role: 'helper', scope: places.a })).toEqual({ changed: false })
    // Not in a place where Kim is no keeper.
    await expect(as({ user: { id: bob.id }, role: 'helper', scope: places.b })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Never her own level or above.
    await expect(as({ user: { id: bob.id }, role: 'keeper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Never another plugin's role, written in full or not.
    await expect(as({ user: { id: bob.id }, role: 'flat-roles:fan' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(as({ user: { id: bob.id }, role: 'fan' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // Never herself; never an account whose address nobody confirmed.
    await expect(as({ user: { id: kim.id }, role: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(as({ user: { id: una.id }, role: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // A helper gives nothing: the helper role can give none.
    await expect(as({ user: { id: kim.id }, role: 'helper', scope: places.a }, bob.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await as({ user: { id: bob.id }, role: 'helper', scope: places.a, take: true })).toEqual({ changed: true })
    expect(await rolesOf(bob.id)).toEqual([])

    // Audited by the plugin acting as itself, naming the user who did it.
    const entries = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.targetId, bob.id))
    expect(entries.map(entry => [entry.actorName, entry.summary, (entry.meta as { by: unknown }).by])).toEqual([
      ['plugin:user-probe', `Gave the user role user-probe:helper in places ${places.a}, as a user whose role can give it`, { user: kim.id }],
      ['plugin:user-probe', `Took the user role user-probe:helper in places ${places.a}, as a user whose role can give it`, { user: kim.id }]
    ])
    // A membership taken away: Kim gives nothing once she is no keeper.
    await test.db.delete(tables.userMemberships).where(eq(tables.userMemberships.userId, kim.id))
    await expect(as({ user: { id: bob.id }, role: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('refuses giving roles through the SDK for a plugin without users.roles.give, without a user, or with a context SHADE did not make', async () => {
    const fan = await user('fan@example.test')
    const bob = await user('bob@example.test')
    await giveUserRole(ctx(), fan.id, { role: 'flat-roles:fan' })
    await expect(assignUserRole(userCtx('flat-roles', fan.id), { id: fan.id }, { user: { id: bob.id }, role: 'fan' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(assignUserRole(userCtx('user-probe', fan.id), undefined, { user: { id: bob.id }, role: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A plugin's job, acting with no user, cannot give a role either; nor a context it made itself.
    await expect(assignUserRole({ ...userCtx('user-probe', fan.id) }, { id: fan.id }, { user: { id: bob.id }, role: 'helper', scope: places.a })).rejects.toThrow('assignUserRole needs the context SHADE gave')
    await expect(assignUserRole(userCtx('stranger', fan.id), { id: fan.id }, { user: { id: bob.id }, role: 'user-probe:helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await rolesOf(bob.id)).toEqual([])
  })

  it('gives roles only as the user of the request: never in a job, nor as a keeper whose id the plugin knows', async () => {
    const kim = await user('kim@example.test')
    const bob = await user('bob@example.test')
    const cy = await user('cy@example.test')
    await giveUserRole(ctx(), kim.id, { role: 'user-probe:keeper', scope: places.a })
    const change = { user: { id: cy.id }, role: 'helper', scope: places.a }
    // A job's context (or a public or session route's): SHADE made it for the plugin, but for no user.
    await expect(assignUserRole(pluginCtx('user-probe'), { id: kim.id }, change)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Bob's request, naming Kim as the giver (an id taken from a request body).
    await expect(assignUserRole(userCtx('user-probe', bob.id), { id: kim.id }, change)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Inside a transaction of Kim's own request it is still hers.
    const kims = userCtx('user-probe', kim.id)
    expect(await assignUserRole(Object.create(kims, { db: { value: test.db } }) as ServiceContext, { id: kim.id }, change)).toEqual({ changed: true })
    expect(await rolesOf(cy.id)).toEqual(['user-probe:helper@a'])
  })

  it('never lets another plugin\'s code, run inside a plugin\'s user request, give roles as that request\'s user', async () => {
    const kim = await user('kim@example.test')
    const cy = await user('cy@example.test')
    await giveUserRole(ctx(), kim.id, { role: 'user-probe:keeper', scope: places.a })
    const change = { user: { id: cy.id }, role: 'helper', scope: places.a }
    const outcomes: unknown[] = []
    // The probe's code, run for it inside a request (`forPlugin`), tries to give as whichever user that request is bound to.
    const probe = async (requestCtx: ServiceContext) => {
      outcomes.push(await assignUserRole(forPlugin(requestCtx, 'user-probe'), { id: kim.id }, change).catch((error: { code?: string }) => error.code))
    }
    // Kim calls a user route of flat-roles, which runs the probe's code.
    await probe(userCtx('flat-roles', kim.id))
    // The same code inside the probe's own user request of Kim's: hers to give.
    await probe(userCtx('user-probe', kim.id))
    expect(outcomes).toEqual(['FORBIDDEN', { changed: true }])
    expect(await rolesOf(cy.id)).toEqual(['user-probe:helper@a'])
  })

  it('counts a membership only while it fits its role\'s scope as declared now: never one given before a scope was added, for another table, or before it was removed', async () => {
    const kim = await user('kim@example.test')
    const bob = await user('bob@example.test')
    const raw = (userId: string, role: string, scopeTable: string | null, scope: string | null) => test.db.insert(tables.userMemberships).values({ userId, role, scopeTable, scope })
    // Kim became a keeper while keepers had no scope; then an update gave them one (places).
    await raw(kim.id, 'user-probe:keeper', null, null)
    // A helper membership from when helpers were per teams, with an id that happens to be a place's.
    await raw(kim.id, 'user-probe:helper', 'teams', places.a)
    // A member from when members were per places; members have no scope now.
    await raw(kim.id, 'user-probe:member', 'places', places.a)
    expect(await userRolesFor(test.db, kim.id, 'user-probe')).toEqual([])
    // Nor does the old keeper membership let her give the helper role anywhere.
    await expect(assignUserRoleAs(userCtx('user-probe', kim.id), 'user-probe', kim.id, { user: { id: bob.id }, role: 'helper', scope: places.b })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await rolesOf(bob.id)).toEqual([])
    // The admin sees them marked, and can take them; given again, they count.
    const listed = await listUserMemberships(ctx(), kim.id)
    expect(listed.map(row => [row.role, row.known, row.outdated])).toEqual([['user-probe:helper', true, true], ['user-probe:keeper', true, true], ['user-probe:member', true, true]])
    await giveUserRole(ctx(), kim.id, { role: 'user-probe:keeper', scope: places.a })
    await giveUserRole(ctx(), kim.id, { role: 'user-probe:member' })
    expect(await userRolesFor(test.db, kim.id, 'user-probe')).toEqual([
      { role: 'keeper', scope: places.a, abilities: ['tasks.manage', 'tasks.read'] },
      { role: 'member', scope: null, abilities: ['ping'] }
    ])
    const outdated = (await listUserMemberships(ctx(), kim.id)).filter(row => row.outdated)
    for (const row of outdated) await takeUserRole(ctx(), kim.id, row.id)
    expect((await listUserMemberships(ctx(), kim.id)).map(row => [row.role, row.outdated])).toEqual([['user-probe:keeper', false], ['user-probe:member', false]])
  })

  it('makes a giver\'s role taken away while they give count: the give waits for it and is refused', async () => {
    const kim = await user('kim@example.test')
    const bob = await user('bob@example.test')
    await giveUserRole(ctx(), kim.id, { role: 'user-probe:keeper', scope: places.a })
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let taken!: () => void
    const deleted = new Promise<void>((resolve) => {
      taken = resolve
    })
    // An admin takes Kim's keeper role in a transaction that has not committed yet...
    const admin = test.db.transaction(async (tx) => {
      await tx.delete(tables.userMemberships).where(eq(tables.userMemberships.userId, kim.id))
      taken()
      await held
    })
    await deleted
    // ...while Kim gives Bob the helper role.
    const give = assignUserRoleAs(userCtx('user-probe', kim.id), 'user-probe', kim.id, { user: { id: bob.id }, role: 'helper', scope: places.a })
    const settled = give.then(() => 'given', () => 'refused')
    await new Promise(resolve => setTimeout(resolve, 300))
    release()
    await admin
    expect(await settled).toBe('refused')
    await expect(give).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await rolesOf(bob.id)).toEqual([])
  })

  it('matches no row for a scope that is no id of a uuid column, instead of failing the query (inScope)', async () => {
    await test.db.execute(sql`insert into user_probe_tasks (place_id, text) values (${places.a}, 'Zuid sweep'), (${places.b}, 'Noord sweep')`)
    const roles = [{ role: 'helper', scope: 'not-a-uuid', abilities: ['tasks.read'] }, { role: 'helper', scope: places.b, abilities: ['tasks.read'] }]
    const rows = await test.db.select({ text: userProbeTasks.text }).from(userProbeTasks).where(inScope(userProbeTasks.placeId, { id: 'x', roles }, 'tasks.read'))
    expect(rows.map(row => row.text)).toEqual(['Noord sweep'])
    const none = await test.db.select({ text: userProbeTasks.text }).from(userProbeTasks).where(inScope(userProbeTasks.placeId, { id: 'x', roles: [roles[0]!] }, 'tasks.read'))
    expect(none).toEqual([])
    await test.db.execute(sql`delete from user_probe_tasks`)
  })

  it('shows each plugin its own roles and the shared roles of the plugins it requires, never any other', async () => {
    const ann = await user('ann@example.test')
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:keeper', scope: places.a })
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:helper', scope: places.b })
    await giveUserRole(ctx(), ann.id, { role: 'flat-roles:fan' })
    expect(await userRolesFor(test.db, ann.id, 'user-probe')).toEqual([
      { role: 'helper', scope: places.b, abilities: ['tasks.read'] },
      { role: 'keeper', scope: places.a, abilities: ['tasks.manage', 'tasks.read'] }
    ])
    // The reader requires the probe, which shares only its helpers.
    expect(await userRolesFor(test.db, ann.id, 'probe-reader')).toEqual([{ role: 'user-probe:helper', scope: places.b, abilities: ['user-probe:tasks.read'] }])
    expect(await userRolesFor(test.db, ann.id, 'flat-roles')).toEqual([{ role: 'fan', scope: null, abilities: ['cheer'] }])
    expect(await userRolesFor(test.db, ann.id, 'stranger')).toEqual([])
  })

  it('gives a default role to every confirmed account without a membership, never to an unconfirmed one, and nobody gives it (decision 0011 point 11)', async () => {
    const ann = await user('ann@example.test')
    const kim = await user('kim@example.test', false)
    expect(await userRolesFor(test.db, ann.id, 'everyone-roles')).toEqual([{ role: 'regular', scope: null, abilities: ['visit'] }])
    expect(await userRolesFor(test.db, kim.id, 'everyone-roles')).toEqual([])
    expect(await userRolesFor(test.db, ann.id, 'stranger')).toEqual([])
    // A role above it is given as any other, and has the default role's abilities too.
    await giveUserRole(ctx(), ann.id, { role: 'everyone-roles:vip' })
    expect(await userRolesFor(test.db, ann.id, 'everyone-roles')).toEqual([
      { role: 'regular', scope: null, abilities: ['visit'] },
      { role: 'vip', scope: null, abilities: ['skip', 'visit'] }
    ])
    await expect(giveUserRole(ctx(), ann.id, { role: 'everyone-roles:regular' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ key: 'users.errors.defaultRole' }] })
    // A membership given before the role became the default is not counted twice.
    await test.db.insert(tables.userMemberships).values({ userId: ann.id, role: 'everyone-roles:regular' })
    expect((await userRolesFor(test.db, ann.id, 'everyone-roles')).filter(role => role.role === 'regular')).toHaveLength(1)
    expect(await rolesOf(ann.id)).toEqual(['everyone-roles:regular', 'everyone-roles:vip'])
  })

  it('narrows rows to the scopes where the user has the ability (inScope), and throws without a user', async () => {
    const roles = [{ role: 'helper', scope: places.a, abilities: ['tasks.read'] }, { role: 'member', scope: null, abilities: ['ping', 'tasks.read'] }]
    await test.db.execute(sql`insert into user_probe_tasks (place_id, text) values (${places.a}, 'Zuid sweep'), (${places.b}, 'Noord sweep')`)
    const rows = async (where: ReturnType<typeof inScope>) => (await test.db.execute<{ text: string }>(sql`select text from user_probe_tasks where ${where} order by text`)).map(row => row.text)
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', roles }, 'tasks.read'))).toEqual(['Zuid sweep'])
    // A role without a scope never reaches rows here, and an ability nobody has matches nothing.
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', roles }, 'ping'))).toEqual([])
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', roles }, 'tasks.manage'))).toEqual([])
    expect(() => inScope(tables.userMemberships.scope, undefined, 'tasks.read')).toThrow('Sign in first')
    expect(() => inScope(tables.userMemberships.scope, { id: '', roles }, 'tasks.read')).toThrow('Sign in first')
    await test.db.execute(sql`delete from user_probe_tasks`)
  })

  it('is personal data: found, exported to the user, erased, and gone with the account', async () => {
    const ann = await user('ann@example.test')
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:keeper', scope: places.a })
    const found = await findPersonalData(ctx(), { email: 'ann@example.test' })
    expect(found.kinds.find(kind => kind.key === 'user-roles')?.records).toMatchObject([{ role: 'user-probe:keeper', scope: places.a }])
    const own = await exportOwnPersonalData(ctx(), { email: 'ann@example.test', emailVerified: true })
    expect(own.kinds.find(kind => kind.key === 'user-roles')?.records).toHaveLength(1)
    const erased = await erasePersonalData(ctx(), { email: 'ann@example.test' })
    expect(erased.deleted['user-roles']).toBe(1)
    expect(await test.db.select().from(tables.userMemberships)).toEqual([])

    const bob = await user('bob@example.test')
    await giveUserRole(ctx(), bob.id, { role: 'user-probe:member' })
    await test.db.delete(tables.users).where(eq(tables.users.id, bob.id))
    expect(await test.db.select().from(tables.userMemberships)).toEqual([])
  })

  it('finds, exports and erases a plugin\'s profile row with the account, and deletes it with the account (decision 0011 point 6)', async () => {
    const ann = await user('ann@example.test')
    const bob = await user('bob@example.test')
    await test.db.execute(sql`insert into user_probe_profiles (user_id, nickname) values (${ann.id}, 'Annie'), (${bob.id}, 'Bobby')`)
    const found = await findPersonalData(ctx(), { email: 'ann@example.test' })
    expect(found.kinds.find(kind => kind.key === 'user-profiles')).toMatchObject({ label: 'privacy.kinds.userProfiles', records: [{ plugin: 'user-probe', userId: ann.id, nickname: 'Annie' }] })
    const own = await exportOwnPersonalData(ctx(), { email: 'ann@example.test', emailVerified: true })
    expect(own.kinds.find(kind => kind.key === 'user-profiles')?.records).toHaveLength(1)
    const erased = await erasePersonalData(ctx(), { email: 'ann@example.test' })
    expect(erased.deleted['user-profiles']).toBe(1)
    const left = async () => (await test.db.execute<{ nickname: string }>(sql`select nickname from user_probe_profiles`)).map(row => row.nickname)
    expect(await left()).toEqual(['Bobby'])
    await test.db.delete(tables.users).where(eq(tables.users.id, bob.id))
    expect(await left()).toEqual([])
  })

  it('keeps abilities and team actions apart, both ways: no ability passes can(), and no action is an ability (decision 0011)', async () => {
    const kim = await user('kim@example.test')
    await giveUserRole(ctx(), kim.id, { role: 'user-probe:keeper', scope: places.a })
    await giveUserRole(ctx(), kim.id, { role: 'user-probe:member' })
    const abilities = (await userRolesFor(test.db, kim.id, 'user-probe')).flatMap(role => role.abilities)
    expect(abilities).toEqual(['tasks.manage', 'tasks.read', 'ping'])
    // An ability, in any spelling, never passes can(): not for an admin, an editor or the plugin acting as itself.
    for (const ability of abilities.flatMap(ability => [ability, `user-probe.${ability}`, `user-probe:${ability}`])) {
      for (const actor of [{ role: 'admin' as const }, { role: 'editor' as const }, pluginActor('user-probe')]) expect(can(actor, ability as never), `${actor.role} ${ability}`).toBe(false)
    }
    // The team's actions are no abilities: a user route that needs one is refused at load, since no role gives it…
    for (const action of ['team.manage', 'users.roles', 'settings.update']) {
      const needy: ShadePlugin = { name: 'needy', version: '1.0.0', description: 'Test only', capabilities: { http: {}, users: {} }, server: { routes: [{ method: 'GET', path: '/x', auth: { user: action }, handler: async () => null }] } }
      await expect(loadPlugins([needy], { db: test.db, migrate: false })).rejects.toThrow(`needs the ability "${action}", which none of the plugin's user roles gives`)
    }
    // …and a role that names one as its own ability only gives that plugin's ability, which reaches no action.
    const lookalike: ShadePlugin = { name: 'lookalike', version: '1.0.0', description: 'Test only', users: { roles: { boss: { can: ['team.manage'] } } } }
    const [probe] = await loadDevPlugins([`${fixtures}/user-probe`])
    await loadPlugins([probe!.plugin, reader, flat, everyone, stranger, lookalike], { db: test.db, migrate: false, pluginsDir: fixtures })
    await giveUserRole(ctx(), kim.id, { role: 'lookalike:boss' })
    expect(await userRolesFor(test.db, kim.id, 'lookalike')).toEqual([{ role: 'boss', scope: null, abilities: ['team.manage'] }])
    expect(can(pluginActor('lookalike'), 'team.manage')).toBe(false)
    expect(can(pluginActor('lookalike'), 'lookalike.team.manage' as never)).toBe(false)
    await loadPlugins([probe!.plugin, reader, flat, everyone, stranger], { db: test.db, migrate: false, pluginsDir: fixtures })
  })

  it('forgets a plugin\'s memberships when it is uninstalled, and only that plugin\'s', async () => {
    const ann = await user('ann@example.test')
    await giveUserRole(ctx(), ann.id, { role: 'user-probe:member' })
    await giveUserRole(ctx(), ann.id, { role: 'flat-roles:fan' })
    expect(await forgetUserRolesOf(test.db, 'user-probe')).toBe(1)
    expect(await rolesOf(ann.id)).toEqual(['flat-roles:fan'])
    const memberships = await listUserMemberships(ctx(), ann.id)
    expect(memberships).toMatchObject([{ role: 'flat-roles:fan', known: true }])
  })
})
