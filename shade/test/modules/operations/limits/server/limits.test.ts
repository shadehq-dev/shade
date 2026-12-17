import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../../kernel/db/index.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { readCounter, sumOfKind } from '../../../../../kernel/counters/index.ts'
import { counters as countersTable } from '../../../../../kernel/counters/counters.sql.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { limitUsage } from '../../../../../modules/operations/limits/server/limit-usage.sql.ts'
import { assertRoom, assertTeamRoom, countRequest, getUsage, hasRoom, limitMax, limitsToAlert, setLimits, takeUsageSnapshot } from '../../../../../modules/operations/limits/server/limits.ts'
import { createTeamMember, updateTeamMember } from '../../../../../modules/team/team/server/team.ts'
import { createEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { PAGES, loadEntryProbe, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { testContext } from '../../../../testing/context.ts'
import '../../../../../modules/email/email/server/limit-counts.ts'
import '../../../../../modules/content/entries/server/limit-counts.ts'

describe('limit maxima', () => {
  afterEach(() => setLimits())

  it('keeps whole positive numbers, in bytes for storage and the database', () => {
    setLimits({ storage: 2, database: 1, entries: 10, accounts: 0 })
    expect(limitMax('storage')).toBe(2 * 1024 * 1024)
    expect(limitMax('database')).toBe(1024 * 1024)
    expect(limitMax('entries')).toBe(10)
    expect(limitMax('accounts')).toBeNull()
    expect(limitMax('queued-jobs')).toBeNull()
  })
})

describe('usage limits', () => {
  let test: TestDatabase

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    setLimits()
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => testContext(test.db, { actor })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const snapshot = (limit: string, used: number, takenAt = new Date()) => test.owner.insert(limitUsage).values({ limit, period: '', used, takenAt })
  /** Sets a counter to a value outright (the reconcile's repair does the same). */
  const setCounter = (owner: string, kind: string, value: number) =>
    test.owner.insert(countersTable).values({ owner, kind, value }).onConflictDoUpdate({ target: [countersTable.owner, countersTable.kind], set: { value } })

  /** Runs a check in a transaction, as a write does (the counted limits take their lock there). */
  const inTx = <T>(work: (tx: DbOrTx) => Promise<T>): Promise<T> => test.db.transaction(work)

  it('refuses nothing without a limit', async () => {
    await setCounter('pages', 'entries', 1_000_000)
    await expect(inTx(tx => assertRoom({ db: tx }, 'entries'))).resolves.toBeUndefined()
    expect(await hasRoom(test, 'emails-per-day', 1000)).toBe(true)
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

  it('counts team members exactly when they are added at the same time: only one takes the last room', async () => {
    setLimits({ 'team-members': 1 })
    const results = await Promise.allSettled(['ann', 'bob', 'cas'].map(name => createTeamMember(admin(), { email: `${name}@example.org`, name, role: 'editor' })))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected').map(result => (result as PromiseRejectedResult).reason))
      .toEqual([expect.objectContaining({ key: 'limits.errors.team-members' }), expect.objectContaining({ key: 'limits.errors.team-members' })])
  })

  it('counts live when the snapshot is older than two rounds: the worker is down, or maintenance holds it', async () => {
    setLimits({ 'queued-jobs': 10 })
    const now = new Date()
    await snapshot('queued-jobs', 10, new Date(now.getTime() - 9 * 60_000))
    await expect(assertRoom(test, 'queued-jobs', 1, now)).rejects.toMatchObject({ key: 'limits.errors.queued-jobs' })
    // Eleven minutes old: not trusted. Counted live, nothing is there (and the Usage card says it is a live count).
    await test.owner.update(limitUsage).set({ takenAt: new Date(now.getTime() - 11 * 60_000) }).where(eq(limitUsage.limit, 'queued-jobs'))
    await expect(assertRoom(test, 'queued-jobs', 1, now)).resolves.toBeUndefined()
    expect((await getUsage(admin(), now)).limits.find(row => row.limit === 'queued-jobs')).toMatchObject({ used: 0, takenAt: null, level: 0 })
  })

  it('reads the entries counter, kept on write, and fails closed when it cannot be read', async () => {
    setLimits({ entries: 10 })
    await setCounter('pages', 'entries', 8)
    await setCounter('posts', 'entries', 1)
    // Every collection's counter added up: 9 used, one more fits, two do not.
    await expect(inTx(tx => assertRoom({ db: tx }, 'entries'))).resolves.toBeUndefined()
    await expect(inTx(tx => assertRoom({ db: tx }, 'entries', 2))).rejects.toMatchObject({ code: 'CONFLICT', key: 'limits.errors.entries' })
    expect((await getUsage(admin())).limits.find(row => row.limit === 'entries')).toMatchObject({ used: 9, takenAt: null })
    // A counter that cannot be read refuses the write (fail closed), never lets it through.
    await test.owner.execute(sql`drop table counters`)
    await expect(inTx(tx => assertRoom({ db: tx }, 'entries'))).rejects.toMatchObject({ code: 'CONFLICT', key: 'limits.errors.entries' })
  })

  it('does not count yesterday\'s emails after midnight in the site\'s time zone, however fresh the snapshot', async () => {
    setLimits({ 'emails-per-day': 5 })
    // 23:58 on the 11th in Amsterdam (UTC+1): the day's 5 emails. Three minutes later it is the 12th there.
    await snapshot('emails-per-day', 5, new Date('2026-11-11T22:58:00Z'))
    expect(await hasRoom(test, 'emails-per-day', 1, new Date('2026-11-11T22:59:00Z'))).toBe(false)
    expect(await hasRoom(test, 'emails-per-day', 1, new Date('2026-11-11T23:01:00Z'))).toBe(true)
  })

  it('reads the snapshot for the snapshot-counted limits, and says so without refusing', async () => {
    setLimits({ 'emails-per-day': 5, 'queued-jobs': 4 })
    await snapshot('emails-per-day', 5)
    expect(await hasRoom(test, 'emails-per-day')).toBe(false)
    await snapshot('queued-jobs', 3)
    await expect(assertRoom(test, 'queued-jobs')).resolves.toBeUndefined()
    await expect(assertRoom(test, 'queued-jobs', 2)).rejects.toMatchObject({ code: 'CONFLICT', key: 'limits.errors.queued-jobs' })
  })

  it('lets exactly the limit through under 16 concurrent writers (RS5h)', async () => {
    await loadEntryProbe(test)
    setLimits({ entries: 5 })
    const results = await Promise.allSettled(Array.from({ length: 16 }, (_, i) => createEntry(admin(), PAGES, { data: { title: `Race ${i}`, slug: `race-${i}` } })))
    const kept = results.filter(result => result.status === 'fulfilled')
    expect(kept).toHaveLength(5)
    expect(results.filter(result => result.status === 'rejected').map(result => (result as PromiseRejectedResult).reason))
      .toEqual(Array.from({ length: 11 }, () => expect.objectContaining({ code: 'CONFLICT', key: 'limits.errors.entries' })))
    // The counters kept on write say the same: five entries, no more, no fewer.
    expect(await sumOfKind(test.db, 'entries')).toBe(5)
    expect(await readCounter(test.db, PAGES, 'entries')).toBe(5)
  })

  it('holds the database limit against the team only, never a visitor, a module or the system', async () => {
    setLimits({ database: 1 })
    await snapshot('database', 50 * 1024 * 1024)
    for (const role of ['admin', 'editor', 'ai']) {
      await expect(assertTeamRoom(test, { role })).rejects.toMatchObject({ key: 'limits.errors.database' })
    }
    for (const actor of [{ role: 'package' }, { role: 'system' }, { role: 'program' }, null]) {
      await expect(assertTeamRoom(test, actor)).resolves.toBeUndefined()
    }
  })

  it('takes the snapshot: counts, the database size, and API requests per hour without counting twice', async () => {
    const { counters } = memoryCoordination()
    const now = new Date('2026-11-11T14:30:00Z')
    for (let i = 0; i < 3; i++) await countRequest(counters, new Date('2026-11-11T13:59:00Z'))
    for (let i = 0; i < 2; i++) await countRequest(counters, now)
    await takeUsageSnapshot(test, counters, now)
    await takeUsageSnapshot(test, counters, now)
    // An hour from two months ago is pruned; the alert marks are kept.
    const old = new Date('2026-09-01T10:00:00Z')
    await test.owner.insert(limitUsage).values([
      { limit: 'api-requests', period: '2026-09-01T10', used: 40, takenAt: old },
      { limit: 'api-requests', period: 'alert', used: 40, takenAt: old, alerted: '2026-09-01:80' }
    ])
    await takeUsageSnapshot(test, counters, now)

    const usage = await getUsage(admin(), now)
    const of = (limit: string) => usage.limits.find(row => row.limit === limit)!
    expect(of('api-requests')).toMatchObject({ used: 5, max: null, level: 0 })
    expect(of('database').used).toBeGreaterThan(0)
    expect(of('entries').used).toBe(0)
    expect(usage.takenAt).toBe(now.toISOString())
    const rows = await test.owner.select().from(limitUsage).where(eq(limitUsage.limit, 'api-requests'))
    expect(rows.map(row => row.period).sort()).toEqual(['2026-11-11T13', '2026-11-11T14', 'alert'])
  })

  it('shows the Usage card only to those who may read the settings, with each level', async () => {
    setLimits({ 'entries': 10, 'queued-jobs': 4 })
    await setCounter('pages', 'entries', 8)
    await snapshot('queued-jobs', 4)
    const usage = await getUsage(admin())
    expect(usage.limits.find(row => row.limit === 'entries')).toMatchObject({ used: 8, max: 10, level: 80 })
    expect(usage.limits.find(row => row.limit === 'queued-jobs')).toMatchObject({ used: 4, max: 4, level: 100 })
    expect(usage.limits.find(row => row.limit === 'storage')).toMatchObject({ max: null, level: 0 })
    await expect(getUsage(context({ id: SYSTEM_ACTOR_ID, role: 'package', name: 'package:x', plugin: 'x' })))
      .rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('alerts each limit once a day per level', async () => {
    setLimits({ entries: 10 })
    await setCounter('pages', 'entries', 8)
    const day = new Date('2026-11-11T09:00:00Z')
    expect(await limitsToAlert(test, day)).toEqual([{ limit: 'entries', level: 80 }])
    expect(await limitsToAlert(test, new Date('2026-11-11T10:00:00Z'))).toEqual([])
    await setCounter('pages', 'entries', 10)
    expect(await limitsToAlert(test, new Date('2026-11-11T11:00:00Z'))).toEqual([{ limit: 'entries', level: 100 }])
    expect(await limitsToAlert(test, new Date('2026-11-12T08:00:00Z'))).toEqual([{ limit: 'entries', level: 100 }])
  })

  it('alerts a limit moving between 80% and 100% once per level that day, not on every round', async () => {
    setLimits({ entries: 10 })
    const used = (value: number) => setCounter('pages', 'entries', value)
    await setCounter('pages', 'entries', 10)
    expect(await limitsToAlert(test, new Date('2026-11-11T09:00:00Z'))).toEqual([{ limit: 'entries', level: 100 }])
    // Some room made (80%), then full again: nothing more today, neither 80% after 100% nor 100% again.
    await used(8)
    expect(await limitsToAlert(test, new Date('2026-11-11T09:05:00Z'))).toEqual([])
    await used(10)
    expect(await limitsToAlert(test, new Date('2026-11-11T09:10:00Z'))).toEqual([])
    await used(8)
    expect(await limitsToAlert(test, new Date('2026-11-11T09:15:00Z'))).toEqual([])
    // The next day: 80% then 100%, each once.
    expect(await limitsToAlert(test, new Date('2026-11-12T09:00:00Z'))).toEqual([{ limit: 'entries', level: 80 }])
    await used(10)
    expect(await limitsToAlert(test, new Date('2026-11-12T09:05:00Z'))).toEqual([{ limit: 'entries', level: 100 }])
    await used(8)
    expect(await limitsToAlert(test, new Date('2026-11-12T09:10:00Z'))).toEqual([])
    await used(10)
    expect(await limitsToAlert(test, new Date('2026-11-12T09:15:00Z'))).toEqual([])
  })

  it('keeps the hours of API requests for 62 days, and prunes older ones', async () => {
    const now = new Date('2026-11-11T14:30:00Z')
    const daysAgo = (days: number, minutes = 0) => new Date(now.getTime() - days * 24 * 60 * 60_000 + minutes * 60_000)
    await test.owner.insert(limitUsage).values([
      { limit: 'api-requests', period: '2026-09-10T14', used: 1, takenAt: daysAgo(62, 1) },
      { limit: 'api-requests', period: '2026-09-10T13', used: 1, takenAt: daysAgo(62, -1) }
    ])
    await takeUsageSnapshot(test, undefined, now)
    const rows = await test.owner.select({ period: limitUsage.period }).from(limitUsage).where(eq(limitUsage.limit, 'api-requests'))
    expect(rows).toEqual([{ period: '2026-09-10T14' }])
  })
})
