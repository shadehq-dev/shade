import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { loadPlugins, loadDevPlugins, type ShadePlugin } from '../../../exports/plugins'
import { asPlugin, bindRequestVisitor } from '../../../platform/context'
import { pluginActor } from '../../../platform/actor'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { createHookRunner, noopHooks } from '../../../platform/hooks'
import { can, isForbiddenToPlugins } from '../../../platform/permissions'
import { assignVisitorGroup, inScope } from '../../../plugin-sdk/server'
import { checkAlerts } from '../../errors/server/alerts'
import { erasePersonalData, exportOwnPersonalData, findPersonalData } from '../../privacy/server/privacy'
import { isAssignable } from '../../users/shared/roles'
import { forgetVisitorGroupsOf } from './index'
import { visitorProbeTasks } from '../../../platform/plugins/fixtures/visitor-probe/server/places.sql'
import { assignVisitorGroupAs, giveVisitorGroup, listVisitorGroupOptions, listVisitorMemberships, takeVisitorGroup, visitorGroupsFor } from './groups'

/*
 * Visitor groups (decision 0070) on Postgres, with core's visitor-probe fixture: helpers of a place read its tasks,
 * keepers of a place also give the helper group there, members ping. Admins give and take groups on the visitor's
 * screen; a visitor only through the SDK's `assignVisitorGroup`.
 */

const fixtures = fileURLToPath(new URL('../../../platform/plugins/fixtures', import.meta.url))

/** Builds on the probe: reads what its helpers may do, through the group it shares. */
const reader: ShadePlugin = {
  name: 'probe-reader',
  version: '1.0.0',
  description: 'Test only',
  requires: { 'visitor-probe': '^0.1.0' },
  server: { routes: [{ method: 'GET', path: '/tasks', auth: { visitor: 'visitor-probe:tasks.read' }, handler: async () => [] }] }
}
/** Groups, but none that assigns: its members can give nothing. */
const flat: ShadePlugin = {
  name: 'flat-groups',
  version: '1.0.0',
  description: 'Test only',
  visitorGroups: { fan: { abilities: ['cheer'] } }
}
/** No groups of its own and no requirements: sees nobody's groups. */
const stranger: ShadePlugin = { name: 'stranger', version: '1.0.0', description: 'Test only' }

describe.skipIf(!TEST_DATABASE_URL)('visitor groups (decision 0070)', () => {
  let test: TestDatabase
  let places: { a: string, b: string }
  let admin: { id: string }

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevPlugins([`${fixtures}/visitor-probe`])
    await loadPlugins([probe!.plugin, reader, flat, stranger], { db: test.db, migrate: true, pluginsDir: fixtures })
    const rows = await test.db.execute<{ id: string, name: string }>(sql`insert into visitor_probe_places (name) values ('Zuid'), ('Noord') returning id, name`)
    places = { a: rows.find(row => row.name === 'Zuid')!.id, b: rows.find(row => row.name === 'Noord')!.id }
    ;[admin] = await test.db.insert(tables.users).values({ email: 'anna@example.org', name: 'Anna', role: 'admin' }).returning() as unknown as [{ id: string }]
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.visitors)
    await test.db.delete(tables.auditLog)
    await test.db.delete(tables.securityAlerts)
    await test.db.delete(tables.serviceSettings)
    await test.db.delete(visitorProbeTasks)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    actor: { id: admin.id, role, name: 'Anna' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })
  /** What a plugin's visitor route gets: its own actor, in a context core made for it. */
  const pluginCtx = (plugin: string) => asPlugin(Object.create(ctx(), { actor: { value: pluginActor(plugin), enumerable: true } }) as ServiceContext, plugin)
  /** What the dispatcher hands a visitor route of `plugin` called by `visitorId`: that context, bound to them. */
  const visitorCtx = (plugin: string, visitorId: string) => asPlugin(bindRequestVisitor(Object.create(ctx(), { actor: { value: pluginActor(plugin), enumerable: true } }) as ServiceContext, visitorId, plugin), plugin)

  const visitor = async (email: string, confirmed = true) => (await test.db.insert(tables.visitors).values({ email, name: email.split('@')[0]!, emailVerified: confirmed }).returning())[0]!
  const groupsOf = async (id: string) => (await test.db.select().from(tables.visitorMemberships).where(eq(tables.visitorMemberships.visitorId, id))).map(row => `${row.groupName}${row.scope ? `@${row.scope === places.a ? 'a' : 'b'}` : ''}`).sort()

  it('lets admins only give and take groups: a permission no custom role and no plugin can hold', async () => {
    const ann = await visitor('ann@example.test')
    await expect(giveVisitorGroup(ctx('editor'), ann.id, { group: 'visitor-probe:member' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(isAssignable('visitors.groups')).toBe(false)
    expect(isForbiddenToPlugins('visitors.groups')).toBe(true)
    expect(can({ role: 'admin' }, 'visitors.groups')).toBe(true)

    const given = await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:keeper', scope: places.a })
    expect(given).toMatchObject([{ group: 'visitor-probe:keeper', known: true, scope: places.a, scopeLabel: 'Zuid', givenBy: { kind: 'admin', name: 'Anna' } }])
    await expect(takeVisitorGroup(ctx('editor'), ann.id, given[0]!.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await takeVisitorGroup(ctx(), ann.id, given[0]!.id)).toEqual([])
    await expect(takeVisitorGroup(ctx(), ann.id, given[0]!.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // Each change is audited: who, which visitor, which group and scope.
    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'visitors.groups'))
    expect(audit.map(entry => [entry.targetId, entry.actorId, (entry.meta as { change: string }).change, (entry.meta as { group: string }).group, (entry.meta as { scope: string }).scope]))
      .toEqual([[ann.id, admin.id, 'give', 'visitor-probe:keeper', places.a], [ann.id, admin.id, 'take', 'visitor-probe:keeper', places.a]])
  })

  it('gives a scoped group only for a row of its scope table, an unscoped one without, to a confirmed account, once', async () => {
    const ann = await visitor('ann@example.test')
    const unconfirmed = await visitor('una@example.test', false)
    await expect(giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:helper' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:helper', scope: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:member', scope: places.a })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:nobody' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveVisitorGroup(ctx(), unconfirmed.id, { group: 'visitor-probe:member' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(giveVisitorGroup(ctx(), '00000000-0000-4000-8000-000000000000', { group: 'visitor-probe:member' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:member' })
    await expect(giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:member' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:helper', scope: places.a })
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:helper', scope: places.b })
    expect(await groupsOf(ann.id)).toEqual(['visitor-probe:helper@a', 'visitor-probe:helper@b', 'visitor-probe:member'])
  })

  it('offers every loaded plugin\'s groups with what they give and assign, and the rows a scoped one is given for', async () => {
    const options = await listVisitorGroupOptions(ctx())
    expect(options.map(option => option.group)).toEqual(['flat-groups:fan', 'visitor-probe:helper', 'visitor-probe:keeper', 'visitor-probe:member'])
    expect(options.find(option => option.group === 'visitor-probe:keeper')).toEqual({
      group: 'visitor-probe:keeper',
      plugin: 'visitor-probe',
      name: 'keeper',
      abilities: ['visitor-probe.tasks.manage', 'visitor-probe.tasks.read'],
      includes: ['visitor-probe:helper'],
      assigns: ['visitor-probe:helper'],
      scope: 'places',
      scopes: [{ id: places.b, label: 'Noord' }, { id: places.a, label: 'Zuid' }]
    })
    await expect(listVisitorGroupOptions(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('raises a security alert when a group that assigns others is given, never for one that assigns none', async () => {
    const ann = await visitor('ann@example.test')
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:helper', scope: places.a })
    expect(await checkAlerts(ctx(), new Date(Date.now() + 1))).toEqual([])
    await new Promise(resolve => setTimeout(resolve, 5))
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:keeper', scope: places.a })
    expect(await checkAlerts(ctx(), new Date(Date.now() + 1))).toEqual(['visitor-groups'])
  })

  it('lets a keeper give and take the helper group only in their own places, never their own level, another plugin\'s group or their own groups', async () => {
    const kim = await visitor('kim@example.test')
    const bob = await visitor('bob@example.test')
    const una = await visitor('una@example.test', false)
    await giveVisitorGroup(ctx(), kim.id, { group: 'visitor-probe:keeper', scope: places.a })
    const as = (change: Parameters<typeof assignVisitorGroupAs>[3], by = kim.id, plugin = 'visitor-probe') => assignVisitorGroupAs(visitorCtx(plugin, by), plugin, by, change)

    expect(await as({ visitor: { email: 'BOB@example.test' }, group: 'helper', scope: places.a })).toEqual({ changed: true })
    expect(await as({ visitor: { id: bob.id }, group: 'helper', scope: places.a })).toEqual({ changed: false })
    // Not in a place where Kim is no keeper.
    await expect(as({ visitor: { id: bob.id }, group: 'helper', scope: places.b })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Never her own level or above.
    await expect(as({ visitor: { id: bob.id }, group: 'keeper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Never another plugin's group, written in full or not.
    await expect(as({ visitor: { id: bob.id }, group: 'flat-groups:fan' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(as({ visitor: { id: bob.id }, group: 'fan' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // Never herself; never an account whose address nobody confirmed.
    await expect(as({ visitor: { id: kim.id }, group: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(as({ visitor: { id: una.id }, group: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // A helper gives nothing: the helper group assigns none.
    await expect(as({ visitor: { id: kim.id }, group: 'helper', scope: places.a }, bob.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await as({ visitor: { id: bob.id }, group: 'helper', scope: places.a, take: true })).toEqual({ changed: true })
    expect(await groupsOf(bob.id)).toEqual([])

    // Audited by the plugin acting as itself, naming the visitor who did it.
    const entries = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.targetId, bob.id))
    expect(entries.map(entry => [entry.actorName, entry.summary, (entry.meta as { by: unknown }).by])).toEqual([
      ['plugin:visitor-probe', `Gave the visitor group visitor-probe:helper in places ${places.a}, as a visitor who assigns it`, { visitor: kim.id }],
      ['plugin:visitor-probe', `Took the visitor group visitor-probe:helper in places ${places.a}, as a visitor who assigns it`, { visitor: kim.id }]
    ])
    // A membership taken away: Kim gives nothing once she is no keeper.
    await test.db.delete(tables.visitorMemberships).where(eq(tables.visitorMemberships.visitorId, kim.id))
    await expect(as({ visitor: { id: bob.id }, group: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('refuses giving groups through the SDK for a plugin without assigns, without a visitor, or with a context SHADE did not make', async () => {
    const fan = await visitor('fan@example.test')
    const bob = await visitor('bob@example.test')
    await giveVisitorGroup(ctx(), fan.id, { group: 'flat-groups:fan' })
    await expect(assignVisitorGroup(visitorCtx('flat-groups', fan.id), { id: fan.id }, { visitor: { id: bob.id }, group: 'fan' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(assignVisitorGroup(visitorCtx('visitor-probe', fan.id), undefined, { visitor: { id: bob.id }, group: 'helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A plugin's job, acting with no visitor, cannot give a group either; nor a context it made itself.
    await expect(assignVisitorGroup({ ...visitorCtx('visitor-probe', fan.id) }, { id: fan.id }, { visitor: { id: bob.id }, group: 'helper', scope: places.a })).rejects.toThrow('assignVisitorGroup needs the context SHADE gave')
    await expect(assignVisitorGroup(visitorCtx('stranger', fan.id), { id: fan.id }, { visitor: { id: bob.id }, group: 'visitor-probe:helper', scope: places.a })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await groupsOf(bob.id)).toEqual([])
  })

  it('gives groups only as the signed-in visitor of the request: never in a job, nor as a keeper whose id the plugin knows', async () => {
    const kim = await visitor('kim@example.test')
    const bob = await visitor('bob@example.test')
    const cy = await visitor('cy@example.test')
    await giveVisitorGroup(ctx(), kim.id, { group: 'visitor-probe:keeper', scope: places.a })
    const change = { visitor: { id: cy.id }, group: 'helper', scope: places.a }
    // A job's context (or a public or session route's): SHADE made it for the plugin, but for no visitor.
    await expect(assignVisitorGroup(pluginCtx('visitor-probe'), { id: kim.id }, change)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Bob's request, naming Kim as the giver (an id taken from a request body).
    await expect(assignVisitorGroup(visitorCtx('visitor-probe', bob.id), { id: kim.id }, change)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Inside a transaction of Kim's own request it is still hers.
    const kims = visitorCtx('visitor-probe', kim.id)
    expect(await assignVisitorGroup(Object.create(kims, { db: { value: test.db } }) as ServiceContext, { id: kim.id }, change)).toEqual({ changed: true })
    expect(await groupsOf(cy.id)).toEqual(['visitor-probe:helper@a'])
  })

  it('never lets another plugin\'s hook, run inside a plugin\'s visitor request, give groups as that request\'s visitor', async () => {
    const kim = await visitor('kim@example.test')
    const cy = await visitor('cy@example.test')
    await giveVisitorGroup(ctx(), kim.id, { group: 'visitor-probe:keeper', scope: places.a })
    const change = { visitor: { id: cy.id }, group: 'helper', scope: places.a }
    const outcomes: unknown[] = []
    // The probe's hook tries to give as whichever visitor the request it runs in is bound to.
    const hooks = createHookRunner([{
      name: 'visitor-probe',
      hooks: { onEntrySave: async (hookCtx) => {
        outcomes.push(await assignVisitorGroup(hookCtx, { id: kim.id }, change).catch((error: { code?: string }) => error.code))
      } }
    }], () => {})
    const payload = { collection: 'x', entry: {} } as never
    // Kim calls a visitor route of flat-groups; something it does fires a hook the probe listens to.
    await hooks.run(visitorCtx('flat-groups', kim.id), 'onEntrySave', payload)
    // The same hook inside the probe's own visitor request of Kim's: hers to give.
    await hooks.run(visitorCtx('visitor-probe', kim.id), 'onEntrySave', payload)
    expect(outcomes).toEqual(['FORBIDDEN', { changed: true }])
    expect(await groupsOf(cy.id)).toEqual(['visitor-probe:helper@a'])
  })

  it('counts a membership only while it fits its group\'s scope as declared now: never one given before a scope was added, for another table, or before it was removed', async () => {
    const kim = await visitor('kim@example.test')
    const bob = await visitor('bob@example.test')
    const raw = (visitorId: string, groupName: string, scopeTable: string | null, scope: string | null) => test.db.insert(tables.visitorMemberships).values({ visitorId, groupName, scopeTable, scope })
    // Kim became a keeper while keepers had no scope; then an update gave them one (places).
    await raw(kim.id, 'visitor-probe:keeper', null, null)
    // A helper membership from when helpers were per teams, with an id that happens to be a place's.
    await raw(kim.id, 'visitor-probe:helper', 'teams', places.a)
    // A member from when members were per places; members have no scope now.
    await raw(kim.id, 'visitor-probe:member', 'places', places.a)
    expect(await visitorGroupsFor(test.db, kim.id, 'visitor-probe')).toEqual([])
    // Nor does the old keeper membership let her give the helper group anywhere.
    await expect(assignVisitorGroupAs(visitorCtx('visitor-probe', kim.id), 'visitor-probe', kim.id, { visitor: { id: bob.id }, group: 'helper', scope: places.b })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await groupsOf(bob.id)).toEqual([])
    // The admin sees them marked, and can take them; given again, they count.
    const listed = await listVisitorMemberships(ctx(), kim.id)
    expect(listed.map(row => [row.group, row.known, row.outdated])).toEqual([['visitor-probe:helper', true, true], ['visitor-probe:keeper', true, true], ['visitor-probe:member', true, true]])
    await giveVisitorGroup(ctx(), kim.id, { group: 'visitor-probe:keeper', scope: places.a })
    await giveVisitorGroup(ctx(), kim.id, { group: 'visitor-probe:member' })
    expect(await visitorGroupsFor(test.db, kim.id, 'visitor-probe')).toEqual([
      { group: 'keeper', scope: places.a, abilities: ['tasks.manage', 'tasks.read'] },
      { group: 'member', scope: null, abilities: ['ping'] }
    ])
    const outdated = (await listVisitorMemberships(ctx(), kim.id)).filter(row => row.outdated)
    for (const row of outdated) await takeVisitorGroup(ctx(), kim.id, row.id)
    expect((await listVisitorMemberships(ctx(), kim.id)).map(row => [row.group, row.outdated])).toEqual([['visitor-probe:keeper', false], ['visitor-probe:member', false]])
  })

  it('makes a giver\'s group taken away while they give count: the give waits for it and is refused', async () => {
    const kim = await visitor('kim@example.test')
    const bob = await visitor('bob@example.test')
    await giveVisitorGroup(ctx(), kim.id, { group: 'visitor-probe:keeper', scope: places.a })
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let taken!: () => void
    const deleted = new Promise<void>((resolve) => {
      taken = resolve
    })
    // An admin takes Kim's keeper group in a transaction that has not committed yet...
    const admin = test.db.transaction(async (tx) => {
      await tx.delete(tables.visitorMemberships).where(eq(tables.visitorMemberships.visitorId, kim.id))
      taken()
      await held
    })
    await deleted
    // ...while Kim gives Bob the helper group.
    const give = assignVisitorGroupAs(visitorCtx('visitor-probe', kim.id), 'visitor-probe', kim.id, { visitor: { id: bob.id }, group: 'helper', scope: places.a })
    const settled = give.then(() => 'given', () => 'refused')
    await new Promise(resolve => setTimeout(resolve, 300))
    release()
    await admin
    expect(await settled).toBe('refused')
    await expect(give).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await groupsOf(bob.id)).toEqual([])
  })

  it('matches no row for a scope that is no id of a uuid column, instead of failing the query (inScope)', async () => {
    await test.db.execute(sql`insert into visitor_probe_tasks (place_id, text) values (${places.a}, 'Zuid sweep'), (${places.b}, 'Noord sweep')`)
    const groups = [{ group: 'helper', scope: 'not-a-uuid', abilities: ['tasks.read'] }, { group: 'helper', scope: places.b, abilities: ['tasks.read'] }]
    const rows = await test.db.select({ text: visitorProbeTasks.text }).from(visitorProbeTasks).where(inScope(visitorProbeTasks.placeId, { id: 'x', groups }, 'tasks.read'))
    expect(rows.map(row => row.text)).toEqual(['Noord sweep'])
    const none = await test.db.select({ text: visitorProbeTasks.text }).from(visitorProbeTasks).where(inScope(visitorProbeTasks.placeId, { id: 'x', groups: [groups[0]!] }, 'tasks.read'))
    expect(none).toEqual([])
    await test.db.execute(sql`delete from visitor_probe_tasks`)
  })

  it('shows each plugin its own groups and the shared groups of the plugins it requires, never any other', async () => {
    const ann = await visitor('ann@example.test')
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:keeper', scope: places.a })
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:helper', scope: places.b })
    await giveVisitorGroup(ctx(), ann.id, { group: 'flat-groups:fan' })
    expect(await visitorGroupsFor(test.db, ann.id, 'visitor-probe')).toEqual([
      { group: 'helper', scope: places.b, abilities: ['tasks.read'] },
      { group: 'keeper', scope: places.a, abilities: ['tasks.manage', 'tasks.read'] }
    ])
    // The reader requires the probe, which shares only its helpers.
    expect(await visitorGroupsFor(test.db, ann.id, 'probe-reader')).toEqual([{ group: 'visitor-probe:helper', scope: places.b, abilities: ['visitor-probe:tasks.read'] }])
    expect(await visitorGroupsFor(test.db, ann.id, 'flat-groups')).toEqual([{ group: 'fan', scope: null, abilities: ['cheer'] }])
    expect(await visitorGroupsFor(test.db, ann.id, 'stranger')).toEqual([])
  })

  it('narrows rows to the scopes where the visitor has the ability (inScope), and throws without a visitor', async () => {
    const groups = [{ group: 'helper', scope: places.a, abilities: ['tasks.read'] }, { group: 'member', scope: null, abilities: ['ping', 'tasks.read'] }]
    await test.db.execute(sql`insert into visitor_probe_tasks (place_id, text) values (${places.a}, 'Zuid sweep'), (${places.b}, 'Noord sweep')`)
    const rows = async (where: ReturnType<typeof inScope>) => (await test.db.execute<{ text: string }>(sql`select text from visitor_probe_tasks where ${where} order by text`)).map(row => row.text)
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', groups }, 'tasks.read'))).toEqual(['Zuid sweep'])
    // A group without a scope never reaches rows here, and an ability nobody has matches nothing.
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', groups }, 'ping'))).toEqual([])
    expect(await rows(inScope(sql.identifier('place_id') as never, { id: 'x', groups }, 'tasks.manage'))).toEqual([])
    expect(() => inScope(tables.visitorMemberships.scope, undefined, 'tasks.read')).toThrow('Sign in first')
    expect(() => inScope(tables.visitorMemberships.scope, { id: '', groups }, 'tasks.read')).toThrow('Sign in first')
    await test.db.execute(sql`delete from visitor_probe_tasks`)
  })

  it('is personal data: found, exported to the visitor, erased, and gone with the account', async () => {
    const ann = await visitor('ann@example.test')
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:keeper', scope: places.a })
    const found = await findPersonalData(ctx(), { email: 'ann@example.test' })
    expect(found.kinds.find(kind => kind.key === 'visitor-groups')?.records).toMatchObject([{ group: 'visitor-probe:keeper', scope: places.a }])
    const own = await exportOwnPersonalData(ctx(), { email: 'ann@example.test', emailVerified: true })
    expect(own.kinds.find(kind => kind.key === 'visitor-groups')?.records).toHaveLength(1)
    const erased = await erasePersonalData(ctx(), { email: 'ann@example.test' })
    expect(erased.deleted['visitor-groups']).toBe(1)
    expect(await test.db.select().from(tables.visitorMemberships)).toEqual([])

    const bob = await visitor('bob@example.test')
    await giveVisitorGroup(ctx(), bob.id, { group: 'visitor-probe:member' })
    await test.db.delete(tables.visitors).where(eq(tables.visitors.id, bob.id))
    expect(await test.db.select().from(tables.visitorMemberships)).toEqual([])
  })

  it('forgets a plugin\'s memberships when it is uninstalled, and only that plugin\'s', async () => {
    const ann = await visitor('ann@example.test')
    await giveVisitorGroup(ctx(), ann.id, { group: 'visitor-probe:member' })
    await giveVisitorGroup(ctx(), ann.id, { group: 'flat-groups:fan' })
    expect(await forgetVisitorGroupsOf(test.db, 'visitor-probe')).toBe(1)
    expect(await groupsOf(ann.id)).toEqual(['flat-groups:fan'])
    const memberships = await listVisitorMemberships(ctx(), ann.id)
    expect(memberships).toMatchObject([{ group: 'flat-groups:fan', known: true }])
  })
})
