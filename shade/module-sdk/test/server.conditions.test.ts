import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../exports/tables-all.ts'
import { actingAs, bindPrincipal, forModule, openStep, type ServiceContext } from '../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../kernel/db/testing.ts'
import { registerActions, resetPermissions } from '../../kernel/permissions.ts'
import { setCustomRoles } from '../../modules/team/team/shared/roles.ts'
import { createTeamGroup, deleteTeamGroup, updateTeamGroup } from '../../modules/team/team/server/groups.ts'
import { conditionsOf, SYSTEM_ACTOR_ID } from '../server.ts'
import { moduleActor } from '../../kernel/actor.ts'
import { testContext } from '../../test/testing/context.ts'

/*
 * `conditionsOf` (decision 0010 point 8, experimental): the `entries` condition of the caller's grant of a module's own
 * action, as a filter for the module's own tables: `own` with the member, `group` with the member's groups, or null.
 */
describe('conditionsOf (decision 0010 point 8)', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
    registerActions('shop', { 'shop.orders.read': [], 'shop.stock.read': [], 'shop.notes.read': [] } as never)
    setCustomRoles([{ key: 'clerk', grants: [{ action: 'shop.orders.read', entries: 'group' }, { action: 'shop.stock.read', entries: 'own' }, { action: 'shop.notes.read' }] }])
  })
  afterEach(async () => {
    resetPermissions()
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => testContext(test.db, {
    actor,
    get rebuild(): never {
      throw new Error('unused')
    }
  })

  it('gives the member and, for a group condition, their groups; null when the grant reaches every row', async () => {
    const [clerk] = await test.owner.insert(tables.teamMembers).values({ email: 'cleo@example.test', name: 'Cleo', role: 'editor' }).returning()
    const north = await createTeamGroup(context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }), { name: 'North', members: [clerk!.id] })
    const ctx = context({ id: clerk!.id, role: 'editor', name: 'Cleo', customRole: 'clerk' })

    expect(await conditionsOf(ctx, 'shop.orders.read' as never)).toEqual({ entries: 'group', member: clerk!.id, groups: [north.id] })
    expect(await conditionsOf(ctx, 'shop.stock.read' as never)).toEqual({ entries: 'own', member: clerk!.id })
    expect(await conditionsOf(ctx, 'shop.notes.read' as never)).toBeNull()
  })

  it('is null for a caller who is no team member, and for an editor without a custom role', async () => {
    expect(await conditionsOf(context(moduleActor('shop')), 'shop.orders.read' as never)).toBeNull()
    expect(await conditionsOf(context(null), 'shop.orders.read' as never)).toBeNull()
    expect(await conditionsOf(context({ id: '00000000-0000-4000-8000-000000000001', role: 'editor', name: 'Ed' }), 'shop.orders.read' as never)).toBeNull()
  })

  it('reads the member’s groups once a request, from the principal the request was made with', async () => {
    const [clerk] = await test.owner.insert(tables.teamMembers).values({ email: 'cleo@example.test', name: 'Cleo', role: 'editor' }).returning()
    const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
    const north = await createTeamGroup(admin(), { name: 'North', members: [clerk!.id] })
    const cleo = { id: clerk!.id, role: 'editor' as const, name: 'Cleo', customRole: 'clerk' }
    const request = forModule(bindPrincipal(openStep(context(null)), cleo), 'shop')
    expect(await conditionsOf(request, 'shop.orders.read' as never)).toEqual({ entries: 'group', member: clerk!.id, groups: [north.id] })

    // Taken out of the group by another request: this one keeps what it read, the next one reads again.
    await updateTeamGroup(admin(), north.id, { members: [] })
    expect(await conditionsOf(request, 'shop.orders.read' as never)).toEqual({ entries: 'group', member: clerk!.id, groups: [north.id] })
    expect(await conditionsOf(forModule(bindPrincipal(openStep(context(null)), cleo), 'shop'), 'shop.orders.read' as never)).toEqual({ entries: 'group', member: clerk!.id, groups: [] })
    // A change of groups in the request itself counts at once: a member's work in the same step (`actingAs`).
    const inRequest = bindPrincipal(openStep(context(null)), { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
    const asCleo = forModule(actingAs(inRequest, cleo), 'shop')
    expect(await conditionsOf(asCleo, 'shop.orders.read' as never)).toMatchObject({ groups: [] })
    await updateTeamGroup(inRequest, north.id, { members: [clerk!.id] })
    expect(await conditionsOf(asCleo, 'shop.orders.read' as never)).toMatchObject({ groups: [north.id] })
    // A group made or deleted in the request counts at once too.
    const south = await createTeamGroup(inRequest, { name: 'South', members: [clerk!.id] })
    expect((await conditionsOf(asCleo, 'shop.orders.read' as never) as { groups: string[] }).groups.sort()).toEqual([north.id, south.id].sort())
    await deleteTeamGroup(inRequest, south.id)
    expect(await conditionsOf(asCleo, 'shop.orders.read' as never)).toMatchObject({ groups: [north.id] })

    // A context the module's code makes over the request can't say it is someone else.
    const forged = Object.create(request, { actor: { value: { ...cleo, id: SYSTEM_ACTOR_ID } } }) as ServiceContext
    expect(await conditionsOf(forged, 'shop.orders.read' as never)).toMatchObject({ member: clerk!.id })
  })
})
