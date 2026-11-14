import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createTeamGroup, deleteTeamGroup, groupIdsOf, listTeamGroups, updateTeamGroup } from '../../../../features/team/server/groups.ts'

// Team groups (decision 0006 point 17). Integration tests against Postgres: skipped unless SHADE_TEST_DATABASE_URL is set.

describe.skipIf(!TEST_DATABASE_URL)('team groups (decision 0006 point 17)', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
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
  const member = async (name: string) => (await test.db.insert(tables.teamMembers).values({ email: `${name.toLowerCase()}@example.test`, name, role: 'editor' }).returning())[0]!
  const audit = async (action: string) => (await test.db.select().from(tables.auditLog)).filter(entry => entry.action === action)

  it('lets admins make, rename, fill and delete groups, a member in several, each change audited', async () => {
    const [ann, bob] = [await member('Ann'), await member('Bob')]
    const north = await createTeamGroup(admin(), { name: 'North', members: [ann.id] })
    const south = await createTeamGroup(admin(), { name: 'South', members: [ann.id, bob.id] })
    expect(north).toMatchObject({ name: 'North', members: [ann.id] })
    expect(await groupIdsOf(test.db, ann.id)).toEqual([north.id, south.id].sort())
    expect((await audit('groups.create'))[0]).toMatchObject({ targetType: 'group', summary: 'Created the group North', meta: { members: [ann.id] } })

    const renamed = await updateTeamGroup(admin(), north.id, { name: 'Noord', members: [bob.id], baseUpdatedAt: north.updatedAt })
    expect(renamed).toMatchObject({ name: 'Noord', members: [bob.id] })
    expect((await audit('groups.update'))[0]).toMatchObject({ summary: 'Renamed the group North to Noord', meta: { added: [bob.id], removed: [ann.id], name: { from: 'North', to: 'Noord' } } })
    // Left out, the members stay.
    expect((await updateTeamGroup(admin(), north.id, { name: 'Noord' })).members).toEqual([bob.id])
    // A stale form never puts back what another admin changed.
    await expect(updateTeamGroup(admin(), north.id, { members: [], baseUpdatedAt: north.updatedAt })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await listTeamGroups(admin())).map(group => group.name)).toEqual(['Noord', 'South'])

    await deleteTeamGroup(admin(), south.id)
    expect(await groupIdsOf(test.db, ann.id)).toEqual([])
    expect((await audit('groups.delete'))[0]).toMatchObject({ summary: 'Deleted the group South' })
    await expect(deleteTeamGroup(admin(), south.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('keeps names unique and members real', async () => {
    await createTeamGroup(admin(), { name: 'North' })
    await expect(createTeamGroup(admin(), { name: 'North' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'team.errors.groupTaken' })
    const south = await createTeamGroup(admin(), { name: 'South' })
    await expect(updateTeamGroup(admin(), south.id, { name: 'North' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(createTeamGroup(admin(), { name: 'East', members: ['00000000-0000-4000-8000-00000000000a'] })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'members' }] })
    await expect(updateTeamGroup(admin(), 'nope', { name: 'X' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('is for admins only: editors, custom roles and nobody signed in are refused', async () => {
    const group = await createTeamGroup(admin(), { name: 'North' })
    for (const actor of [{ id: SYSTEM_ACTOR_ID, role: 'editor' as const, name: 'E' }, { id: SYSTEM_ACTOR_ID, role: 'editor' as const, name: 'E', customRole: 'writer' }]) {
      await expect(listTeamGroups(context(actor))).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(createTeamGroup(context(actor), { name: 'South' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(updateTeamGroup(context(actor), group.id, { name: 'South' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(deleteTeamGroup(context(actor), group.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    await expect(listTeamGroups(context(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('lets a member leave every group when they are deleted', async () => {
    const ann = await member('Ann')
    await createTeamGroup(admin(), { name: 'North', members: [ann.id] })
    await test.db.delete(tables.teamMembers)
    expect((await listTeamGroups(admin()))[0]!.members).toEqual([])
  })
})
