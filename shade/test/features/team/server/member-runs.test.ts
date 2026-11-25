import '../../../../exports/manifest-parts.ts'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import { bindRequestMember, forPlugin, sessionRouteContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { definePlugin, setUntrustedPlugins } from '../../../../kernel/plugins/index.ts'
import { pluginOwnedData } from '../../../../kernel/plugins/owned-data.ts'
import { trace } from '../../../../kernel/trace.ts'
import { actAsTeamMember, endMemberRun, startMemberRun } from '../../../../features/team/server/member-runs.ts'

// Work a team member starts in a trusted plugin's session route and the plugin finishes later as them (decision 0050
// point 11). Integration tests against Postgres.

describe('member runs (decision 0050 point 11)', () => {
  let test: TestDatabase
  let member: typeof tables.teamMembers.$inferSelect

  beforeEach(async () => {
    test = await createTestDatabase()
    member = (await test.db.insert(tables.teamMembers).values({ email: 'eva@example.org', name: 'Eva', role: 'editor' }).returning())[0]!
  })
  afterEach(async () => {
    setUntrustedPlugins([])
    await test.drop()
  })
  afterAll(() => setUntrustedPlugins([]))

  const base = (actor: ServiceContext['actor']): ServiceContext => ({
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
  /** What a plugin's session route gets for the member signed in with the cookie. */
  const session = (plugin = 'shop') => sessionRouteContext(forPlugin(base({ id: member.id, role: 'editor', name: 'Eva' }), plugin))
  /** What the plugin's job gets: its own context, nobody signed in. */
  const job = (plugin = 'shop') => forPlugin(base(null), plugin)

  it('starts a run for the member of a session request, and acts as them from a job until it ends', async () => {
    const run = await startMemberRun(session())
    const as = await actAsTeamMember(job(), run)
    expect(as.actor).toEqual({ id: member.id, role: 'editor', name: 'Eva' })
    expect(as.via).toBe('admin')
    await endMemberRun(job(), run)
    await expect(actAsTeamMember(job(), run)).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.errors.memberRunNotFound' })
  })

  it('reads the member\'s role as it is at each step: a role changed mid-run counts at once', async () => {
    const run = await startMemberRun(session())
    expect((await actAsTeamMember(job(), run)).actor).toMatchObject({ role: 'editor' })
    await test.db.insert(tables.teamRoles).values({ key: 'clerk', name: 'Clerk' })
    await test.db.update(tables.teamMembers).set({ customRole: 'clerk' }).where(eq(tables.teamMembers.id, member.id))
    expect((await actAsTeamMember(job(), run)).actor).toEqual({ id: member.id, role: 'editor', name: 'Eva', customRole: 'clerk' })
  })

  it('refuses a member no longer active', async () => {
    const run = await startMemberRun(session())
    await test.db.update(tables.teamMembers).set({ active: false }).where(eq(tables.teamMembers.id, member.id))
    await expect(actAsTeamMember(job(), run)).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.errors.memberRunInactive' })
  })

  it('starts nothing for an id not from a session request: a job, a made-up context, another plugin\'s request', async () => {
    await expect(startMemberRun(job())).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.errors.memberRunSessionOnly' })
    // A context the plugin made up, acting as the member: no session request recorded it.
    await expect(startMemberRun(forPlugin(base({ id: member.id, role: 'editor', name: 'Eva' }), 'shop'))).rejects.toMatchObject({ key: 'team.errors.memberRunSessionOnly' })
    // A session request of another plugin's route, handed to this one.
    const others = bindRequestMember(forPlugin(base({ id: member.id, role: 'editor', name: 'Eva' }), 'blog'), member.id, 'blog')
    await expect(startMemberRun(forPlugin(others, 'shop'))).rejects.toMatchObject({ key: 'team.errors.memberRunSessionOnly' })
    // A run id the plugin did not start, or no run at all.
    const theirs = await startMemberRun(session('blog'))
    await expect(actAsTeamMember(job('shop'), theirs)).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.errors.memberRunNotFound' })
    await expect(actAsTeamMember(job(), member.id)).rejects.toMatchObject({ key: 'team.errors.memberRunNotFound' })
    await expect(actAsTeamMember(job(), 'not-an-id')).rejects.toMatchObject({ key: 'team.errors.memberRunNotFound' })
    expect(await test.db.select().from(tables.teamMemberRuns)).toHaveLength(1)
  })

  it('refuses an untrusted plugin, and a context SHADE did not make for a plugin', async () => {
    const run = await startMemberRun(session())
    setUntrustedPlugins([definePlugin({ name: 'shadow', version: '0.1.0', shade: '*', description: 'Untrusted' })])
    await expect(startMemberRun(session('shadow'))).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.errors.memberRunUntrusted' })
    await expect(actAsTeamMember(job('shadow'), run)).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'team.errors.memberRunUntrusted' })
    await expect(actAsTeamMember(base(null), run)).rejects.toThrow('actAsTeamMember needs the context SHADE gave the plugin’s code: not one made up')
  })

  it('forgets a plugin\'s runs when it is uninstalled, and a member\'s when they are deleted', async () => {
    await startMemberRun(session('shop'))
    await startMemberRun(session('blog'))
    const forget = pluginOwnedData().find(data => data.key === 'member-runs')!
    expect(await forget.forget(test.db, 'shop')).toEqual({ memberRuns: 1 })
    expect((await test.db.select().from(tables.teamMemberRuns)).map(run => run.plugin)).toEqual(['blog'])
    await test.db.delete(tables.teamMembers).where(eq(tables.teamMembers.id, member.id))
    expect(await test.db.select().from(tables.teamMemberRuns)).toEqual([])
  })
})
