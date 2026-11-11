import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { limitUsage } from '../../../../features/limits/server/limit-usage.sql.ts'
import { assertRoom, assertTeamRoom, countRequest, getUsage, hasRoom, limitMax, limitsToAlert, setLimits, takeUsageSnapshot } from '../../../../features/limits/server/limits.ts'
import { createTeamMember, updateTeamMember } from '../../../../features/team/server/team.ts'

describe('limit maxima', () => {
  afterEach(() => setLimits())

  it('keeps whole positive numbers, in bytes for storage and the database', () => {
    setLimits({ storage: 2, database: 1, entries: 10, users: 0 })
    expect(limitMax('storage')).toBe(2 * 1024 * 1024)
    expect(limitMax('database')).toBe(1024 * 1024)
    expect(limitMax('entries')).toBe(10)
    expect(limitMax('users')).toBeNull()
    expect(limitMax('queued-jobs')).toBeNull()
  })
})

describe.skipIf(!TEST_DATABASE_URL)('usage limits', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    setLimits()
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
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const snapshot = (limit: string, used: number) => test.db.insert(limitUsage).values({ limit, period: '', used, takenAt: new Date() })

  it('refuses nothing without a limit', async () => {
    await snapshot('entries', 1_000_000)
    await expect(assertRoom(test.db, 'entries')).resolves.toBeUndefined()
    expect(await hasRoom(test.db, 'emails-per-day', 1000)).toBe(true)
  })

  it('counts team members exactly: a new or reactivated one past the limit is refused, nothing is removed', async () => {
    setLimits({ 'team-members': 2 })
    await createTeamMember(admin(), { email: 'ann@example.org', name: 'Ann', role: 'editor' })
    const bob = await createTeamMember(admin(), { email: 'bob@example.org', name: 'Bob', role: 'editor' })
    await expect(createTeamMember(admin(), { email: 'cas@example.org', name: 'Cas', role: 'editor' }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'limits.errors.team-members' })

    // Deactivating makes room; bringing Bob back past the limit is refused again.
    await updateTeamMember(admin(), bob.id, { active: false })
    const cas = await createTeamMember(admin(), { email: 'cas@example.org', name: 'Cas', role: 'editor' })
    expect(cas.active).toBe(true)
    await expect(updateTeamMember(admin(), bob.id, { active: true })).rejects.toMatchObject({ key: 'limits.errors.team-members' })
  })

  it('reads the snapshot for the counted limits, and says so without refusing', async () => {
    setLimits({ 'entries': 10, 'emails-per-day': 5 })
    await snapshot('entries', 9)
    await expect(assertRoom(test.db, 'entries')).resolves.toBeUndefined()
    await expect(assertRoom(test.db, 'entries', 2)).rejects.toMatchObject({ code: 'CONFLICT', key: 'limits.errors.entries' })
    await snapshot('emails-per-day', 5)
    expect(await hasRoom(test.db, 'emails-per-day')).toBe(false)
  })

  it('holds the database limit against the team only, never a visitor, a plugin or the system', async () => {
    setLimits({ database: 1 })
    await snapshot('database', 50 * 1024 * 1024)
    for (const role of ['admin', 'editor', 'ai']) {
      await expect(assertTeamRoom(test.db, { role })).rejects.toMatchObject({ key: 'limits.errors.database' })
    }
    for (const actor of [{ role: 'plugin' }, { role: 'system' }, { role: 'service' }, null]) {
      await expect(assertTeamRoom(test.db, actor)).resolves.toBeUndefined()
    }
  })

  it('takes the snapshot: counts, the database size, and API requests per hour without counting twice', async () => {
    const { counters } = memoryCoordination()
    const now = new Date('2026-11-11T14:30:00Z')
    for (let i = 0; i < 3; i++) await countRequest(counters, new Date('2026-11-11T13:59:00Z'))
    for (let i = 0; i < 2; i++) await countRequest(counters, now)
    await takeUsageSnapshot(test.db, counters, now)
    await takeUsageSnapshot(test.db, counters, now)
    // An hour from two months ago is pruned; the alert marks are kept.
    const old = new Date('2026-09-01T10:00:00Z')
    await test.db.insert(limitUsage).values([
      { limit: 'api-requests', period: '2026-09-01T10', used: 40, takenAt: old },
      { limit: 'api-requests', period: 'alert', used: 40, takenAt: old, alerted: '2026-09-01:80' }
    ])
    await takeUsageSnapshot(test.db, counters, now)

    const usage = await getUsage(admin(), now)
    const of = (limit: string) => usage.limits.find(row => row.limit === limit)!
    expect(of('api-requests')).toMatchObject({ used: 5, max: null, level: 0 })
    expect(of('database').used).toBeGreaterThan(0)
    expect(of('entries').used).toBe(0)
    expect(usage.takenAt).toBe(now.toISOString())
    const rows = await test.db.select().from(limitUsage).where(eq(limitUsage.limit, 'api-requests'))
    expect(rows.map(row => row.period).sort()).toEqual(['2026-11-11T13', '2026-11-11T14', 'alert'])
  })

  it('shows the Usage card only to those who may read the settings, with each level', async () => {
    setLimits({ 'entries': 10, 'queued-jobs': 4 })
    await snapshot('entries', 8)
    await snapshot('queued-jobs', 4)
    const usage = await getUsage(admin())
    expect(usage.limits.find(row => row.limit === 'entries')).toMatchObject({ used: 8, max: 10, level: 80 })
    expect(usage.limits.find(row => row.limit === 'queued-jobs')).toMatchObject({ used: 4, max: 4, level: 100 })
    expect(usage.limits.find(row => row.limit === 'storage')).toMatchObject({ max: null, level: 0 })
    await expect(getUsage(context({ id: SYSTEM_ACTOR_ID, role: 'plugin', name: 'plugin:x', plugin: 'x' })))
      .rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('alerts each limit once a day per level', async () => {
    setLimits({ entries: 10 })
    await snapshot('entries', 8)
    const day = new Date('2026-11-11T09:00:00Z')
    expect(await limitsToAlert(test.db, day)).toEqual([{ limit: 'entries', level: 80 }])
    expect(await limitsToAlert(test.db, new Date('2026-11-11T10:00:00Z'))).toEqual([])
    await test.db.update(limitUsage).set({ used: 10 }).where(and(eq(limitUsage.limit, 'entries'), eq(limitUsage.period, '')))
    expect(await limitsToAlert(test.db, new Date('2026-11-11T11:00:00Z'))).toEqual([{ limit: 'entries', level: 100 }])
    expect(await limitsToAlert(test.db, new Date('2026-11-12T08:00:00Z'))).toEqual([{ limit: 'entries', level: 100 }])
  })
})
