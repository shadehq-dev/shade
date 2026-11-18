// Every part registers what it keeps (cleanup step 5), loaded by its service in the API.
import '../../../../features/email/server/kept-data.ts'
import '../../../../features/forms/server/kept-data.ts'
import '../../../../features/team/server/kept-data.ts'
import '../../../../features/users/server/kept-data.ts'
import '../../../../features/payments/server/kept-data.ts'
import '../../../../features/plugin-manager/server/kept-data.ts'
import '../../../../features/entries/server/kept-data.ts'
import '../../../../features/publishing/server/kept-data.ts'
import { randomUUID } from 'node:crypto'
import { captureLog } from '../../../testing/log.ts'
import { holdLock } from '../../../testing/locks.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { getRetention, previewPurge, purgeExpired, registerRetention, updateRetention } from '../../../../features/retention/server/retention.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { entryProbePostsVersions } from '../../../testing/fixtures/plugins/entry-probe/server/collections.generated.sql.ts'
import { createEntry, listEntryVersions, publishEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { contextBeforeQuery } from '../../../testing/interleave.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-10-12T10:00:00Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY)

describe('retention', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.emailLog, tables.formSubmissions, tables.auditLog, tables.idempotencyKeys, tables.providerSettings, tables.retentionPeriods]) await test.db.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin', name = 'Admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name },
    via: 'cli',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })

  const email = (createdAt: Date) => test.db.insert(tables.emailLog).values({ to: ['ann@example.org'], subject: 'Hallo Ann', source: 'test', status: 'sent', createdAt })
  const submission = (createdAt: Date) => test.db.insert(tables.formSubmissions).values({ formId: randomUUID(), answers: [{ id: 'name', label: 'Naam', value: 'Ann' }], createdAt })
  const audit = (createdAt: Date) => test.db.insert(tables.auditLog).values({ action: 'team.login', targetType: 'team-member', summary: 'Signed in', via: 'admin', createdAt })

  it('lists every kind with its period, default and minimum', async () => {
    const { kinds } = await getRetention(ctx())
    expect(kinds.map(kind => kind.key)).toEqual(expect.arrayContaining(['email-log', 'form-submissions', 'audit-log', 'request-protection']))
    expect(kinds.find(kind => kind.key === 'email-log')).toMatchObject({ days: 90, defaultDays: 90, minDays: 7, fixed: false })
    expect(kinds.find(kind => kind.key === 'request-protection')).toMatchObject({ days: 1, fixed: true })
    // SHADE's own kinds name no plugin; the admin groups the plugins' kinds under their plugin (UI review 5e).
    expect(kinds.find(kind => kind.key === 'email-log')).not.toHaveProperty('plugin')
  })

  it('names the plugin a kind belongs to, for grouping', async () => {
    registerRetention({ key: 'probe.notes', plugin: 'probe', label: 'probe.retention.notes', defaultDays: 30, minDays: 1 })
    const { kinds } = await getRetention(ctx())
    expect(kinds.find(kind => kind.key === 'probe.notes')).toMatchObject({ plugin: 'probe' })
  })

  it('lets admins change periods, never below the minimum, and audits the change', async () => {
    await expect(updateRetention(ctx('editor'), { days: { 'email-log': 30 } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateRetention(ctx(), { days: { 'email-log': 3 } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'days.email-log' }] })
    await expect(updateRetention(ctx(), { days: { nope: 30 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateRetention(ctx(), { days: { 'request-protection': 30 } })).rejects.toMatchObject({ code: 'VALIDATION' })

    const { kinds } = await updateRetention(ctx(), { days: { 'email-log': 30 } })
    expect(kinds.find(kind => kind.key === 'email-log')).toMatchObject({ days: 30, defaultDays: 90 })
    const [entry] = (await listAudit(ctx(), { action: 'settings.update' })).items
    expect(entry).toMatchObject({ targetType: 'retention', targetId: 'retention', meta: { changed: { 'email-log': { from: 90, to: 30 } } } })
  })

  it('keeps both of two periods changed at the same moment (the concurrency pass)', async () => {
    // Both read the stored periods before either writes: lined up at the retention row's lock, then let go together.
    const lock = await holdLock(test.db, 'retention-periods')
    const saves = [updateRetention(ctx(), { days: { 'email-log': 30 } }), updateRetention(ctx(), { days: { 'form-submissions': 60 } })]
    await lock.waiting(2)
    await lock.release()
    await Promise.all(saves)
    const { kinds } = await getRetention(ctx())
    expect(kinds.find(kind => kind.key === 'email-log')!.days).toBe(30)
    expect(kinds.find(kind => kind.key === 'form-submissions')!.days).toBe(60)
  })

  it('deletes what is older than its period, keeps the rest, and audits the count', async () => {
    await email(daysAgo(91))
    await email(daysAgo(89))
    await submission(daysAgo(400))
    await submission(daysAgo(300))
    await audit(daysAgo(800))
    await audit(daysAgo(10))
    await test.db.insert(tables.idempotencyKeys).values([
      { key: 'yesterday', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: daysAgo(2) },
      { key: 'today', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: NOW }
    ])

    const deleted = await purgeExpired(ctx('admin', 'retention.purge'), NOW)
    expect(deleted).toEqual({ 'email-log': 1, 'form-submissions': 1, 'audit-log': 1, 'request-protection': 1 })
    expect(await test.db.$count(tables.emailLog)).toBe(1)
    expect(await test.db.$count(tables.formSubmissions)).toBe(1)
    expect((await test.db.select().from(tables.idempotencyKeys)).map(row => row.key)).toEqual(['today'])

    const purges = (await listAudit(ctx(), { action: 'retention.purge' })).items
    expect(purges.map(item => item.targetId).sort()).toEqual(['audit-log', 'email-log', 'form-submissions', 'request-protection'])
    expect(purges.find(item => item.targetId === 'email-log')).toMatchObject({ actorName: 'retention.purge', via: 'cli', meta: { count: 1, days: 90 } })

    // A second run finds nothing more.
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({})
  })

  it('deletes API tokens 90 days after they expired, never tokens without an expiry', async () => {
    const [user] = await test.db.insert(tables.teamMembers).values({ email: 'build@example.org', name: 'Build', role: 'editor' }).returning()
    const token = (name: string, expiresAt: Date | null) => ({ teamMemberId: user!.id, name, tokenHash: name, prefix: name, kind: 'read' as const, expiresAt })
    await test.db.insert(tables.apiTokens).values([token('long-gone', daysAgo(91)), token('just-expired', daysAgo(10)), token('forever', null)])
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'expired-tokens': 1 })
    expect((await test.db.select().from(tables.apiTokens)).map(row => row.name).sort()).toEqual(['forever', 'just-expired'])
  })

  it('deletes a token\'s calls 30 days after they were made, at least 7, following the admin\'s period (KA9)', async () => {
    expect((await getRetention(ctx())).kinds.find(kind => kind.key === 'token-requests')).toMatchObject({ days: 30, defaultDays: 30, minDays: 7, fixed: false })
    const [user] = await test.db.insert(tables.teamMembers).values({ email: 'calls@example.org', name: 'Calls', role: 'editor' }).returning()
    const [token] = await test.db.insert(tables.apiTokens).values({ teamMemberId: user!.id, name: 'calls', tokenHash: 'calls', prefix: 'calls', kind: 'read' }).returning()
    const call = (at: Date) => ({ tokenId: token!.id, at, method: 'GET', route: '/api/v1/content/collections', status: 200, durationMs: 5, clientKey: null })
    await test.db.insert(tables.apiTokenRequests).values([call(daysAgo(31)), call(daysAgo(20)), call(daysAgo(1))])
    expect(await previewPurge(ctx(), NOW)).toMatchObject({ 'token-requests': 1 })
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'token-requests': 1 })
    await updateRetention(ctx(), { days: { 'token-requests': 7 } })
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'token-requests': 1 })
    expect((await test.db.select().from(tables.apiTokenRequests)).map(row => row.at)).toEqual([daysAgo(1)])
    await updateRetention(ctx(), { days: { 'token-requests': 30 } })
  })

  it('deletes sign-ins a day after they expired, editors’ and visitors’ (architecture review, bug 8)', async () => {
    const [user] = await test.db.insert(tables.teamMembers).values({ email: 'sessions@example.org', name: 'Sessions', role: 'editor' }).returning()
    const [visitor] = await test.db.insert(tables.users).values({ email: 'visitor-sessions@example.org', name: 'Visitor' }).returning()
    await test.db.insert(tables.authSessions).values([{ token: 'old', userId: user!.id, expiresAt: daysAgo(2) }, { token: 'live', userId: user!.id, expiresAt: NOW }])
    await test.db.insert(tables.userSessions).values([{ token: 'old', userId: visitor!.id, expiresAt: daysAgo(2) }, { token: 'live', userId: visitor!.id, expiresAt: NOW }])
    await test.db.insert(tables.authVerifications).values({ identifier: 'reset', value: 'x', expiresAt: daysAgo(2) })
    await test.db.insert(tables.teamLinks).values({ kind: 'password', key: 'old', memberId: user!.id, expiresAt: daysAgo(2) })
    await test.db.insert(tables.userVerifications).values({ identifier: 'verify', value: 'x', expiresAt: NOW })
    // Editors' sign-ins are users' kind, visitors' their own (cleanup step 5).
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'expired-sessions': 3, 'expired-user-sessions': 1 })
    expect((await test.db.select().from(tables.authSessions)).map(row => row.token)).toEqual(['live'])
    expect((await test.db.select().from(tables.userSessions)).map(row => row.token)).toEqual(['live'])
    expect(await test.db.$count(tables.userVerifications)).toBe(1)
  })

  it('keeps the old versions a release, a schedule or a review waits to publish (codebase review F4)', async () => {
    await loadEntryProbe(test.db)
    try {
      const entry = await createEntry(ctx(), POSTS, { data: { title: 'Plan', slug: 'plan', date: '2026-01-01' } })
      const scheduled = entry.meta.latestVersionId!
      const reviewed = (await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Plan 2' }, baseVersionId: scheduled })).meta.latestVersionId!
      const released = (await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Plan 3' }, baseVersionId: reviewed })).meta.latestVersionId!
      const dropped = (await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Plan 4' }, baseVersionId: released })).meta.latestVersionId!
      const latest = (await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Plan 5' }, baseVersionId: dropped })).meta.latestVersionId!
      await test.db.insert(tables.scheduledPublications).values({ targetType: 'entry', collection: POSTS, targetId: entry.id, action: 'publish', versionId: scheduled.toUpperCase(), runAt: new Date(NOW.getTime() + 45 * DAY) })
      await test.db.insert(tables.reviewRequests).values({ collection: POSTS, entryId: entry.id, versionId: reviewed })
      const [release] = await test.db.insert(tables.releases).values({ name: 'Launch' }).returning()
      await test.db.insert(tables.releaseItems).values({ releaseId: release!.id, collection: POSTS, entryId: entry.id, action: 'publish', versionId: released })
      await test.db.update(entryProbePostsVersions).set({ versionCreatedAt: daysAgo(3 * 365) })

      expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toMatchObject({ versions: 1 })
      const left = (await listEntryVersions(ctx(), POSTS, entry.id, {})).items.map(version => version.id).sort()
      expect(left).toEqual([scheduled, reviewed, released, latest].sort())
    } finally {
      resetEntryProbe()
    }
  })

  it('keeps an old version a release took while the purge ran (concurrency pass)', async () => {
    await loadEntryProbe(test.db)
    try {
      const entry = await createEntry(ctx(), POSTS, { data: { title: 'Plan', slug: 'plan-race', date: '2026-01-01' } })
      const kept = entry.meta.latestVersionId!
      await test.db.update(entryProbePostsVersions).set({ versionCreatedAt: daysAgo(3 * 365) })
      // Before the purge deletes, the version goes into a release and the entry is saved again: it is no longer the latest.
      let latest = ''
      const meanwhile = async () => {
        const [release] = await test.db.insert(tables.releases).values({ name: 'Launch' }).returning()
        await test.db.insert(tables.releaseItems).values({ releaseId: release!.id, collection: POSTS, entryId: entry.id, action: 'publish', versionId: kept })
        latest = (await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Plan 2' }, baseVersionId: kept })).meta.latestVersionId!
      }
      const purging = contextBeforeQuery(ctx('admin', 'retention.purge'), 'delete', entryProbePostsVersions, meanwhile)
      await purgeExpired(purging, NOW)
      expect((await listEntryVersions(ctx(), POSTS, entry.id, {})).items.map(version => version.id).sort()).toEqual([kept, latest].sort())
    } finally {
      resetEntryProbe()
    }
  })

  it('thins out old versions, never the latest or the published one, in the collections of plugins too (decision 19)', async () => {
    await loadEntryProbe(test.db)
    try {
      const entry = await createEntry(ctx(), POSTS, { data: { title: 'Nieuws', slug: 'nieuws', date: '2026-01-01' } })
      const second = await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Nieuws 2' }, baseVersionId: entry.meta.latestVersionId })
      await publishEntry(ctx(), POSTS, entry.id, {})
      const third = await saveEntry(ctx(), POSTS, entry.id, { data: { ...second.data, title: 'Nieuws 3' }, baseVersionId: second.meta.latestVersionId })
      const fourth = await saveEntry(ctx(), POSTS, entry.id, { data: { ...third.data, title: 'Nieuws 4' }, baseVersionId: third.meta.latestVersionId })
      // Every version is three years old now.
      await test.db.update(entryProbePostsVersions).set({ versionCreatedAt: daysAgo(3 * 365) })

      // The AI's marks: one of a version this purge removes, one of a version it keeps.
      await test.db.insert(tables.entryAiVersions).values([{ collection: POSTS, versionId: third.meta.latestVersionId! }, { collection: POSTS, versionId: fourth.meta.latestVersionId! }])

      expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toMatchObject({ versions: 2 })
      const left = (await listEntryVersions(ctx(), POSTS, entry.id, {})).items.map(version => version.id).sort()
      expect(left).toEqual([second.meta.latestVersionId, fourth.meta.latestVersionId].sort())
      expect((await test.db.select().from(tables.entryAiVersions)).map(row => row.versionId)).toEqual([fourth.meta.latestVersionId])
    } finally {
      resetEntryProbe()
    }
  })

  it('follows a changed period, and keeps going when one kind fails', async () => {
    await email(daysAgo(40))
    await updateRetention(ctx(), { days: { 'email-log': 30 } })
    const broken = async (): Promise<number> => {
      throw new Error('boom')
    }
    registerRetention({ key: 'test.broken', label: 'x', defaultDays: 1, minDays: 1, purge: broken })
    const logged = captureLog()
    try {
      expect(await purgeExpired(ctx(), NOW)).toEqual({ 'email-log': 1 })
      expect(logged.lines).toHaveLength(1)
    } finally {
      logged.restore()
    }
  })

  it('is only for admins and the system', async () => {
    await expect(purgeExpired(ctx('editor'), NOW)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('cleans up uninstall backups, payments and request protection', async () => {
    await test.db.insert(tables.pluginBackups).values([
      { plugin: 'bookings', version: '1', rows: 1, data: {}, createdAt: daysAgo(91) },
      { plugin: 'shop', version: '1', rows: 1, data: {}, createdAt: daysAgo(10) }
    ])
    const payment = (reference: string, createdAt: Date, paidAt: Date | null) => ({ source: 'shop', reference, amountCents: 100, description: reference, provider: 'mollie', mode: 'test', idempotencyKey: reference, createdAt, paidAt })
    await test.db.insert(tables.payments).values([
      payment('paid-long-ago', daysAgo(2600), daysAgo(2600)),
      payment('paid-recently', daysAgo(100), daysAgo(100)),
      payment('never-paid', daysAgo(100), null),
      payment('still-open', daysAgo(10), null)
    ])
    await test.db.insert(tables.idempotencyKeys).values([
      { key: 'old', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: daysAgo(2) },
      { key: 'older', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: daysAgo(3) },
      { key: 'new', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: NOW }
    ])

    // Counted first, nothing deleted.
    const due = { 'plugin-backups': 1, 'payments': 1, 'unpaid-payments': 1, 'request-protection': 2 }
    expect(await previewPurge(ctx(), NOW)).toEqual(due)
    expect(await test.db.$count(tables.payments)).toBe(4)
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual(due)
    expect((await test.db.select().from(tables.payments)).map(row => row.reference).sort()).toEqual(['paid-recently', 'still-open'])
    expect((await test.db.select().from(tables.pluginBackups)).map(row => row.plugin)).toEqual(['shop'])
    expect((await test.db.select().from(tables.idempotencyKeys)).map(row => row.key)).toEqual(['new'])
    expect(await previewPurge(ctx(), NOW)).toEqual({})
    await expect(previewPurge(ctx('editor'), NOW)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
