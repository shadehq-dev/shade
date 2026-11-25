// The alert rule it raises, registered by its part as the API loads it (review foundation 9).
import { toAccountId, toTeamMemberId } from '../../../../kernel/identity/ids.ts'
import '../../../../features/accounts/server/alerts.ts'
import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { loadPlugins, loadDevPlugins, type ShadePlugin } from '../../../../exports/plugins-all.ts'
import { forPlugin, bindRequestAccount } from '../../../../kernel/context.ts'
import { pluginActor } from '../../../../kernel/actor.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { can, mayHold } from '../../../../kernel/permissions.ts'
import { assignAccountRole, inScope } from '../../../../plugin-sdk/server.ts'
import { checkAlerts } from '../../../../features/errors/server/alerts.ts'
import { erasePersonalData, exportOwnPersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { isAssignable } from '../../../../features/team/shared/roles.ts'
import { forgetAccountRolesOf } from '../../../../features/accounts/server/index.ts'
import { accountProbeTasks } from '../../../testing/fixtures/plugins/account-probe/server/places.sql.ts'
import { assignAccountRoleAs, giveAccountRole, listAccountRoleOptions, listAccountRoleGrants, takeAccountRole, accountRolesFor } from '../../../../features/accounts/server/roles.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { insertAccounts } from '../../../testing/accounts.ts'

/*
 * Account roles (decision 0011) on Postgres, with core's account-probe fixture: helpers of a place read its tasks,
 * keepers of a place also give the helper role there, members ping. Admins give and take roles on the account's
 * screen; an account only through the SDK's `assignAccountRole`.
 */

const fixtures = fileURLToPath(new URL('../../../testing/fixtures/plugins', import.meta.url))

/** Builds on the probe: reads what its helpers may do, through the role it shares. */
const reader: ShadePlugin = {
  name: 'probe-reader',
  version: '1.0.0',
  description: 'Test only',
  requires: { 'account-probe': '^0.1.0' },
  server: { routes: [{ method: 'GET', path: '/tasks', auth: { account: 'account-probe:tasks.read' }, handler: async () => [] }] }
}
/** Roles, but none that can give: its members can give nothing. */
const flat: ShadePlugin = {
  name: 'flat-roles',
  version: '1.0.0',
  description: 'Test only',
  accounts: { roles: { fan: { can: ['cheer'] } } }
}
/** A default role every confirmed account has, and one above it that is given (decision 0011 point 11). */
const everyone: ShadePlugin = {
  name: 'everyone-roles',
  version: '1.0.0',
  description: 'Test only',
  accounts: { roles: { regular: { default: true, can: ['visit'] }, vip: { includes: ['regular'], can: ['skip'] } } }
}
/** No roles of its own and no requirements: sees nobody's roles. */
const stranger: ShadePlugin = { name: 'stranger', version: '1.0.0', description: 'Test only' }

describe('account roles (decision 0011)', () => {
  let test: TestDatabase
  let places: { a: string, b: string }
  let admin: { id: string }

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevPlugins([`${fixtures}/account-probe`])
    await loadPlugins([probe!.plugin, reader, flat, everyone, stranger], { db: test.db, migrate: true, pluginsDir: fixtures })
    const rows = await test.db.execute<{ id: string, name: string }>(sql`insert into account_probe_places (name) values ('Zuid'), ('Noord') returning id, name`)
    places = { a: rows.find(row => row.name === 'Zuid')!.id, b: rows.find(row => row.name === 'Noord')!.id }
    ;[admin] = await test.db.insert(tables.teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin' }).returning() as unknown as [{ id: string }]
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.accounts)
    await test.db.delete(tables.auditLog)
    await test.db.delete(tables.securityAlerts)
    await test.db.delete(tables.providerSettings)
    await test.db.delete(accountProbeTasks)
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
  /** What a plugin's account route gets: its own actor, in a context core made for it. */
  const pluginCtx = (plugin: string) => forPlugin(Object.create(ctx(), { actor: { value: pluginActor(plugin), enumerable: true } }) as ServiceContext, plugin)
  /** What the dispatcher hands an account route of `plugin` called by `accountId`: that context, bound to them. */
  const accountCtx = (plugin: string, accountId: string) => forPlugin(bindRequestAccount(Object.create(ctx(), { actor: { value: pluginActor(plugin), enumerable: true } }) as ServiceContext, accountId, plugin), plugin)

  const account = async (email: string, confirmed = true) => (await insertAccounts(test.db, [{ email, name: email.split('@')[0]!, confirmed }]))[0]!
  const rolesOf = async (id: string) => (await test.db.select().from(tables.accountRoles).where(eq(tables.accountRoles.accountId, id))).map(row => `${row.role}${row.scope ? `@${row.scope === places.a ? 'a' : 'b'}` : ''}`).sort()

  it('lets admins only give and take roles: a permission no custom role and no plugin can hold', async () => {
    const ann = await account('ann@example.test')
    await expect(giveAccountRole(ctx('editor'), toAccountId(ann.id)!, { role: 'account-probe:member' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(isAssignable('accounts.roles')).toBe(false)
    expect(!mayHold('plugin', 'accounts.roles')).toBe(true)
    expect(can({ role: 'admin' }, 'accounts.roles')).toBe(true)

    const given = await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:keeper', scope: places.a })
    expect(given).toMatchObject([{ role: 'account-probe:keeper', known: true, scope: places.a, scopeLabel: 'Zuid', givenBy: { kind: 'admin', teamMemberId: toTeamMemberId(ctx().actor!.id), name: null } }])
    await expect(takeAccountRole(ctx('editor'), toAccountId(ann.id)!, given[0]!.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await takeAccountRole(ctx(), toAccountId(ann.id)!, given[0]!.id)).toEqual([])
    await expect(takeAccountRole(ctx(), toAccountId(ann.id)!, given[0]!.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // Each change is audited: who, which account, which role and scope.
    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'accounts.roles'))
    expect(audit.map(entry => [entry.targetId, entry.actorId, (entry.meta as { change: string }).change, (entry.meta as { role: string }).role, (entry.meta as { scope: string }).scope]))
      .toEqual([[ann.id, admin.id, 'give', 'account-probe:keeper', places.a], [ann.id, admin.id, 'take', 'account-probe:keeper', places.a]])
  })

  it('gives a scoped role only for a row of its scope table, an unscoped one without, to a confirmed account, once', async () => {
    const ann = await account('ann@example.test')
    const unconfirmed = await account('una@example.test', false)
    await expect(giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:helper' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:helper', scope: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:member', scope: places.a })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:nobody' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveAccountRole(ctx(), toAccountId(unconfirmed.id)!, { role: 'account-probe:member' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveAccountRole(ctx(), toAccountId('00000000-0000-4000-8000-000000000000')!, { role: 'account-probe:member' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:member' })
    await expect(giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:member' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:helper', scope: places.a })
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:helper', scope: places.b })
    expect(await rolesOf(ann.id)).toEqual(['account-probe:helper@a', 'account-probe:helper@b', 'account-probe:member'])
  })

  it('offers every loaded plugin\'s roles with what they give and can give, and the rows a scoped one is given for', async () => {
    const options = await listAccountRoleOptions(ctx())
    // Never a default role: every confirmed account has it already.
    expect(options.map(option => option.role)).toEqual(['account-probe:helper', 'account-probe:keeper', 'account-probe:member', 'everyone-roles:vip', 'flat-roles:fan'])
    expect(options.find(option => option.role === 'account-probe:keeper')).toEqual({
      role: 'account-probe:keeper',
      plugin: 'account-probe',
      name: 'keeper',
      abilities: ['account-probe.tasks.manage', 'account-probe.tasks.read'],
      includes: ['account-probe:helper'],
      gives: ['account-probe:helper'],
      scope: 'places',
      scopes: [{ id: places.b, label: 'Noord' }, { id: places.a, label: 'Zuid' }]
    })
    await expect(listAccountRoleOptions(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('raises a security alert when a role that can give others is given, never for one that can give none', async () => {
    const ann = await account('ann@example.test')
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:helper', scope: places.a })
    expect(await checkAlerts(ctx(), new Date(Date.now() + 1))).toEqual([])
    await new Promise(resolve => setTimeout(resolve, 5))
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:keeper', scope: places.a })
    expect(await checkAlerts(ctx(), new Date(Date.now() + 1))).toEqual(['account-roles'])
  })

  it('lets a keeper give and take the helper role only in their own places, never their own level, another plugin\'s role or their own roles', async () => {
    const kim = await account('kim@example.test')
    const bob = await account('bob@example.test')
    const una = await account('una@example.test', false)
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.a })
    const as = (change: Parameters<typeof assignAccountRoleAs>[3], by = kim.id, plugin = 'account-probe') => assignAccountRoleAs(accountCtx(plugin, by), plugin, by, change)

    expect(await as({ account: { email: 'BOB@example.test' }, role: 'helper', scope: places.a })).toEqual({ changed: true })
    expect(await as({ account: { id: bob.id }, role: 'helper', scope: places.a })).toEqual({ changed: false })
    // Not in a place where Kim is no keeper.
    await expect(as({ account: { id: bob.id }, role: 'helper', scope: places.b })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Never her own level or above.
    await expect(as({ account: { id: bob.id }, role: 'keeper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Never another plugin's role, written in full or not.
    await expect(as({ account: { id: bob.id }, role: 'flat-roles:fan' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(as({ account: { id: bob.id }, role: 'fan' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // Never herself; never an account whose address nobody confirmed.
    await expect(as({ account: { id: kim.id }, role: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(as({ account: { id: una.id }, role: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // A helper gives nothing: the helper role can give none.
    await expect(as({ account: { id: kim.id }, role: 'helper', scope: places.a }, bob.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await as({ account: { id: bob.id }, role: 'helper', scope: places.a, take: true })).toEqual({ changed: true })
    expect(await rolesOf(bob.id)).toEqual([])

    // Audited by the plugin acting as itself, naming the account who did it.
    const entries = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.targetId, bob.id))
    expect(entries.map(entry => [entry.actorName, entry.summary, (entry.meta as { by: unknown }).by])).toEqual([
      ['plugin:account-probe', `Gave the account role account-probe:helper in places ${places.a}, as an account whose role can give it`, { account: kim.id }],
      ['plugin:account-probe', `Took the account role account-probe:helper in places ${places.a}, as an account whose role can give it`, { account: kim.id }]
    ])
    // A membership taken away: Kim gives nothing once she is no keeper.
    await test.db.delete(tables.accountRoles).where(eq(tables.accountRoles.accountId, kim.id))
    await expect(as({ account: { id: bob.id }, role: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('refuses giving roles through the SDK for a plugin without accounts.roles.give, without an account, or with a context SHADE did not make', async () => {
    const fan = await account('fan@example.test')
    const bob = await account('bob@example.test')
    await giveAccountRole(ctx(), toAccountId(fan.id)!, { role: 'flat-roles:fan' })
    await expect(assignAccountRole(accountCtx('flat-roles', fan.id), { id: fan.id }, { account: { id: bob.id }, role: 'fan' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(assignAccountRole(accountCtx('account-probe', fan.id), undefined, { account: { id: bob.id }, role: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A plugin's job, acting with no account, cannot give a role either; nor a context it made itself.
    await expect(assignAccountRole({ ...accountCtx('account-probe', fan.id) }, { id: fan.id }, { account: { id: bob.id }, role: 'helper', scope: places.a })).rejects.toThrow('assignAccountRole needs the context SHADE gave')
    await expect(assignAccountRole(accountCtx('stranger', fan.id), { id: fan.id }, { account: { id: bob.id }, role: 'account-probe:helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await rolesOf(bob.id)).toEqual([])
  })

  it('gives roles only as the account of the request: never in a job, nor as a keeper whose id the plugin knows', async () => {
    const kim = await account('kim@example.test')
    const bob = await account('bob@example.test')
    const cy = await account('cy@example.test')
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.a })
    const change = { account: { id: cy.id }, role: 'helper', scope: places.a }
    // A job's context (or a public or session route's): SHADE made it for the plugin, but for no account.
    await expect(assignAccountRole(pluginCtx('account-probe'), { id: kim.id }, change)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Bob's request, naming Kim as the giver (an id taken from a request body).
    await expect(assignAccountRole(accountCtx('account-probe', bob.id), { id: kim.id }, change)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Inside a transaction of Kim's own request it is still hers.
    const kims = accountCtx('account-probe', kim.id)
    expect(await assignAccountRole(Object.create(kims, { db: { value: test.db } }) as ServiceContext, { id: kim.id }, change)).toEqual({ changed: true })
    expect(await rolesOf(cy.id)).toEqual(['account-probe:helper@a'])
  })

  it('never lets another plugin\'s code, run inside a plugin\'s account request, give roles as that request\'s account', async () => {
    const kim = await account('kim@example.test')
    const cy = await account('cy@example.test')
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.a })
    const change = { account: { id: cy.id }, role: 'helper', scope: places.a }
    const outcomes: unknown[] = []
    // The probe's code, run for it inside a request (`forPlugin`), tries to give as whichever account that request is bound to.
    const probe = async (requestCtx: ServiceContext) => {
      outcomes.push(await assignAccountRole(forPlugin(requestCtx, 'account-probe'), { id: kim.id }, change).catch((error: { code?: string }) => error.code))
    }
    // Kim calls an account route of flat-roles, which runs the probe's code.
    await probe(accountCtx('flat-roles', kim.id))
    // The same code inside the probe's own account request of Kim's: hers to give.
    await probe(accountCtx('account-probe', kim.id))
    expect(outcomes).toEqual(['FORBIDDEN', { changed: true }])
    expect(await rolesOf(cy.id)).toEqual(['account-probe:helper@a'])
  })

  it('counts a membership only while it fits its role\'s scope as declared now: never one given before a scope was added, for another table, or before it was removed', async () => {
    const kim = await account('kim@example.test')
    const bob = await account('bob@example.test')
    const raw = (accountId: string, role: string, scopeTable: string | null, scope: string | null) => test.db.insert(tables.accountRoles).values({ accountId, role, scopeTable, scope })
    // Kim became a keeper while keepers had no scope; then an update gave them one (places).
    await raw(kim.id, 'account-probe:keeper', null, null)
    // A helper membership from when helpers were per teams, with an id that happens to be a place's.
    await raw(kim.id, 'account-probe:helper', 'teams', places.a)
    // A member from when members were per places; members have no scope now.
    await raw(kim.id, 'account-probe:member', 'places', places.a)
    expect(await accountRolesFor(test.db, kim.id, 'account-probe')).toEqual([])
    // Nor does the old keeper membership let her give the helper role anywhere.
    await expect(assignAccountRoleAs(accountCtx('account-probe', kim.id), 'account-probe', kim.id, { account: { id: bob.id }, role: 'helper', scope: places.b })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await rolesOf(bob.id)).toEqual([])
    // The admin sees them marked, and can take them; given again, they count.
    const listed = await listAccountRoleGrants(ctx(), toAccountId(kim.id)!)
    expect(listed.map(row => [row.role, row.known, row.outdated])).toEqual([['account-probe:helper', true, true], ['account-probe:keeper', true, true], ['account-probe:member', true, true]])
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.a })
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'account-probe:member' })
    expect(await accountRolesFor(test.db, kim.id, 'account-probe')).toEqual([
      { role: 'keeper', scope: places.a, abilities: ['tasks.manage', 'tasks.read'] },
      { role: 'member', scope: null, abilities: ['ping'] }
    ])
    const outdated = (await listAccountRoleGrants(ctx(), toAccountId(kim.id)!)).filter(row => row.outdated)
    for (const row of outdated) await takeAccountRole(ctx(), toAccountId(kim.id)!, row.id)
    expect((await listAccountRoleGrants(ctx(), toAccountId(kim.id)!)).map(row => [row.role, row.outdated])).toEqual([['account-probe:keeper', false], ['account-probe:member', false]])
  })

  it('makes a giver\'s role taken away while they give count: the give waits for it and is refused', async () => {
    const kim = await account('kim@example.test')
    const bob = await account('bob@example.test')
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.a })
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
      await tx.delete(tables.accountRoles).where(eq(tables.accountRoles.accountId, kim.id))
      taken()
      await held
    })
    await deleted
    // ...while Kim gives Bob the helper role.
    const give = assignAccountRoleAs(accountCtx('account-probe', kim.id), 'account-probe', kim.id, { account: { id: bob.id }, role: 'helper', scope: places.a })
    const settled = give.then(() => 'given', () => 'refused')
    await new Promise(resolve => setTimeout(resolve, 300))
    release()
    await admin
    expect(await settled).toBe('refused')
    await expect(give).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await rolesOf(bob.id)).toEqual([])
  })

  it('matches no row for a scope that is no id of a uuid column, instead of failing the query (inScope)', async () => {
    await test.db.execute(sql`insert into account_probe_tasks (place_id, text) values (${places.a}, 'Zuid sweep'), (${places.b}, 'Noord sweep')`)
    const roles = [{ role: 'helper', scope: 'not-a-uuid', abilities: ['tasks.read'] }, { role: 'helper', scope: places.b, abilities: ['tasks.read'] }]
    const rows = await test.db.select({ text: accountProbeTasks.text }).from(accountProbeTasks).where(inScope(accountProbeTasks.placeId, { id: 'x', roles }, 'tasks.read'))
    expect(rows.map(row => row.text)).toEqual(['Noord sweep'])
    const none = await test.db.select({ text: accountProbeTasks.text }).from(accountProbeTasks).where(inScope(accountProbeTasks.placeId, { id: 'x', roles: [roles[0]!] }, 'tasks.read'))
    expect(none).toEqual([])
    await test.db.execute(sql`delete from account_probe_tasks`)
  })

  it('shows each plugin its own roles and the shared roles of the plugins it requires, never any other', async () => {
    const ann = await account('ann@example.test')
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:keeper', scope: places.a })
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:helper', scope: places.b })
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'flat-roles:fan' })
    expect(await accountRolesFor(test.db, ann.id, 'account-probe')).toEqual([
      { role: 'helper', scope: places.b, abilities: ['tasks.read'] },
      { role: 'keeper', scope: places.a, abilities: ['tasks.manage', 'tasks.read'] }
    ])
    // The reader requires the probe, which shares only its helpers.
    expect(await accountRolesFor(test.db, ann.id, 'probe-reader')).toEqual([{ role: 'account-probe:helper', scope: places.b, abilities: ['account-probe:tasks.read'] }])
    expect(await accountRolesFor(test.db, ann.id, 'flat-roles')).toEqual([{ role: 'fan', scope: null, abilities: ['cheer'] }])
    expect(await accountRolesFor(test.db, ann.id, 'stranger')).toEqual([])
  })

  it('gives a default role to every confirmed account without a membership, never to an unconfirmed one, and nobody gives it (decision 0011 point 11)', async () => {
    const ann = await account('ann@example.test')
    const kim = await account('kim@example.test', false)
    expect(await accountRolesFor(test.db, ann.id, 'everyone-roles')).toEqual([{ role: 'regular', scope: null, abilities: ['visit'] }])
    expect(await accountRolesFor(test.db, kim.id, 'everyone-roles')).toEqual([])
    expect(await accountRolesFor(test.db, ann.id, 'stranger')).toEqual([])
    // A role above it is given as any other, and has the default role's abilities too.
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'everyone-roles:vip' })
    expect(await accountRolesFor(test.db, ann.id, 'everyone-roles')).toEqual([
      { role: 'regular', scope: null, abilities: ['visit'] },
      { role: 'vip', scope: null, abilities: ['skip', 'visit'] }
    ])
    await expect(giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'everyone-roles:regular' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ key: 'accounts.errors.defaultRole' }] })
    // A membership given before the role became the default is not counted twice.
    await test.db.insert(tables.accountRoles).values({ accountId: ann.id, role: 'everyone-roles:regular' })
    expect((await accountRolesFor(test.db, ann.id, 'everyone-roles')).filter(role => role.role === 'regular')).toHaveLength(1)
    expect(await rolesOf(ann.id)).toEqual(['everyone-roles:regular', 'everyone-roles:vip'])
  })

  it('narrows rows to the scopes where the account has the ability (inScope), and throws without an account', async () => {
    const roles = [{ role: 'helper', scope: places.a, abilities: ['tasks.read'] }, { role: 'member', scope: null, abilities: ['ping', 'tasks.read'] }]
    await test.db.execute(sql`insert into account_probe_tasks (place_id, text) values (${places.a}, 'Zuid sweep'), (${places.b}, 'Noord sweep')`)
    const rows = async (where: ReturnType<typeof inScope>) => (await test.db.execute<{ text: string }>(sql`select text from account_probe_tasks where ${where} order by text`)).map(row => row.text)
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', roles }, 'tasks.read'))).toEqual(['Zuid sweep'])
    // A role without a scope never reaches rows here, and an ability nobody has matches nothing.
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', roles }, 'ping'))).toEqual([])
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', roles }, 'tasks.manage'))).toEqual([])
    expect(() => inScope(tables.accountRoles.scope, undefined, 'tasks.read')).toThrow('Sign in first')
    expect(() => inScope(tables.accountRoles.scope, { id: '', roles }, 'tasks.read')).toThrow('Sign in first')
    await test.db.execute(sql`delete from account_probe_tasks`)
  })

  it('is personal data: found, exported to the account, erased, and gone with the account', async () => {
    const ann = await account('ann@example.test')
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:keeper', scope: places.a })
    const found = await findPersonalData(ctx(), { email: 'ann@example.test' })
    expect(found.kinds.find(kind => kind.key === 'account-roles')?.records).toMatchObject([{ role: 'account-probe:keeper', scope: places.a }])
    const own = await exportOwnPersonalData(ctx(), { email: 'ann@example.test' })
    expect(own.kinds.find(kind => kind.key === 'account-roles')?.records).toHaveLength(1)
    const erased = await erasePersonalData(ctx(), { email: 'ann@example.test' })
    expect(erased.deleted['account-roles']).toBe(1)
    expect(await test.db.select().from(tables.accountRoles)).toEqual([])

    const bob = await account('bob@example.test')
    await giveAccountRole(ctx(), toAccountId(bob.id)!, { role: 'account-probe:member' })
    await test.db.delete(tables.accounts).where(eq(tables.accounts.id, bob.id))
    expect(await test.db.select().from(tables.accountRoles)).toEqual([])
  })

  it('finds, exports and erases a plugin\'s profile row with the account, and deletes it with the account (decision 0011 point 6)', async () => {
    const ann = await account('ann@example.test')
    const bob = await account('bob@example.test')
    await test.db.execute(sql`insert into account_probe_profiles (account_id, nickname) values (${ann.id}, 'Annie'), (${bob.id}, 'Bobby')`)
    const found = await findPersonalData(ctx(), { email: 'ann@example.test' })
    expect(found.kinds.find(kind => kind.key === 'account-profiles')).toMatchObject({ label: 'privacy.kinds.accountProfiles', records: [{ plugin: 'account-probe', accountId: ann.id, nickname: 'Annie' }] })
    const own = await exportOwnPersonalData(ctx(), { email: 'ann@example.test' })
    expect(own.kinds.find(kind => kind.key === 'account-profiles')?.records).toHaveLength(1)
    const erased = await erasePersonalData(ctx(), { email: 'ann@example.test' })
    expect(erased.deleted['account-profiles']).toBe(1)
    const left = async () => (await test.db.execute<{ nickname: string }>(sql`select nickname from account_probe_profiles`)).map(row => row.nickname)
    expect(await left()).toEqual(['Bobby'])
    await test.db.delete(tables.accounts).where(eq(tables.accounts.id, bob.id))
    expect(await left()).toEqual([])
  })

  it('keeps abilities and team actions apart, both ways: no ability passes can(), and no action is an ability (decision 0011)', async () => {
    const kim = await account('kim@example.test')
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.a })
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'account-probe:member' })
    const abilities = (await accountRolesFor(test.db, kim.id, 'account-probe')).flatMap(role => role.abilities)
    expect(abilities).toEqual(['tasks.manage', 'tasks.read', 'ping'])
    // An ability, in any spelling, never passes can(): not for an admin, an editor or the plugin acting as itself.
    for (const ability of abilities.flatMap(ability => [ability, `account-probe.${ability}`, `account-probe:${ability}`])) {
      for (const actor of [{ role: 'admin' as const }, { role: 'editor' as const }, pluginActor('account-probe')]) expect(can(actor, ability as never), `${actor.role} ${ability}`).toBe(false)
    }
    // The team's actions are no abilities: an account route that needs one is refused at load, since no role gives it…
    for (const action of ['team.manage', 'accounts.roles', 'settings.update']) {
      const needy: ShadePlugin = { name: 'needy', version: '1.0.0', description: 'Test only', capabilities: { http: {}, accounts: {} }, server: { routes: [{ method: 'GET', path: '/x', auth: { account: action }, handler: async () => null }] } }
      await expect(loadPlugins([needy], { db: test.db, migrate: false })).rejects.toThrow(`needs the ability "${action}", which none of the plugin's account roles gives`)
    }
    // …and a role that names one as its own ability only gives that plugin's ability, which reaches no action.
    const lookalike: ShadePlugin = { name: 'lookalike', version: '1.0.0', description: 'Test only', accounts: { roles: { boss: { can: ['team.manage'] } } } }
    const [probe] = await loadDevPlugins([`${fixtures}/account-probe`])
    await loadPlugins([probe!.plugin, reader, flat, everyone, stranger, lookalike], { db: test.db, migrate: false, pluginsDir: fixtures })
    await giveAccountRole(ctx(), toAccountId(kim.id)!, { role: 'lookalike:boss' })
    expect(await accountRolesFor(test.db, kim.id, 'lookalike')).toEqual([{ role: 'boss', scope: null, abilities: ['team.manage'] }])
    expect(can(pluginActor('lookalike'), 'team.manage')).toBe(false)
    expect(can(pluginActor('lookalike'), 'lookalike.team.manage' as never)).toBe(false)
    await loadPlugins([probe!.plugin, reader, flat, everyone, stranger], { db: test.db, migrate: false, pluginsDir: fixtures })
  })

  it('forgets a plugin\'s memberships when it is uninstalled, and only that plugin\'s', async () => {
    const ann = await account('ann@example.test')
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'account-probe:member' })
    await giveAccountRole(ctx(), toAccountId(ann.id)!, { role: 'flat-roles:fan' })
    expect(await forgetAccountRolesOf(test.db, 'account-probe')).toBe(1)
    expect(await rolesOf(ann.id)).toEqual(['flat-roles:fan'])
    const memberships = await listAccountRoleGrants(ctx(), toAccountId(ann.id)!)
    expect(memberships).toMatchObject([{ role: 'flat-roles:fan', known: true }])
  })
})
