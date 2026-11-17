import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../exports/tables.ts'
import type { ServiceContext } from '../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../kernel/db/testing.ts'
import { log } from '../../kernel/log.ts'
import { trace } from '../../kernel/trace.ts'
import { registerActions, resetPermissions, setCustomRoles } from '../../kernel/permissions.ts'
import { createTeamGroup } from '../../features/team/server/groups.ts'
import { conditionsOf, SYSTEM_ACTOR_ID } from '../server.ts'
import { pluginActor } from '../../kernel/actor.ts'

/*
 * `conditionsOf` (decision 0050 point 8, experimental): the `entries` condition of the caller's grant of a plugin's own
 * action, as a filter for the plugin's own tables: `own` with the member, `group` with the member's groups, or null.
 */
describe.skipIf(!TEST_DATABASE_URL)('conditionsOf (decision 0050 point 8)', () => {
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

  it('gives the member and, for a group condition, their groups; null when the grant reaches every row', async () => {
    const [clerk] = await test.db.insert(tables.teamMembers).values({ email: 'cleo@example.test', name: 'Cleo', role: 'editor' }).returning()
    const north = await createTeamGroup(context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }), { name: 'North', members: [clerk!.id] })
    const ctx = context({ id: clerk!.id, role: 'editor', name: 'Cleo', customRole: 'clerk' })

    expect(await conditionsOf(ctx, 'shop.orders.read' as never)).toEqual({ entries: 'group', member: clerk!.id, groups: [north.id] })
    expect(await conditionsOf(ctx, 'shop.stock.read' as never)).toEqual({ entries: 'own', member: clerk!.id })
    expect(await conditionsOf(ctx, 'shop.notes.read' as never)).toBeNull()
  })

  it('is null for a caller who is no team member, and for an editor without a custom role', async () => {
    expect(await conditionsOf(context(pluginActor('shop')), 'shop.orders.read' as never)).toBeNull()
    expect(await conditionsOf(context(null), 'shop.orders.read' as never)).toBeNull()
    expect(await conditionsOf(context({ id: '00000000-0000-4000-8000-000000000001', role: 'editor', name: 'Ed' }), 'shop.orders.read' as never)).toBeNull()
  })
})
