// Every part registers what it keeps (cleanup step 5), loaded by its service in the API.
import '../../email/server/kept-data'
import '../../forms/server/kept-data'
import '../../users/server/kept-data'
import '../../visitors/server/kept-data'
import '../../analytics/server/kept-data'
import '../../payments/server/kept-data'
import '../../plugin-manager/server/kept-data'
import '../../entries/server/kept-data'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { listAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { getRetention, previewPurge, purgeExpired, registerRetention, updateRetention } from './retention'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { createEntry, listEntryVersions, publishEntry, saveEntry } from '../../entries/server/collections'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-10-12T10:00:00Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY)

describe.skipIf(!TEST_DATABASE_URL)('retention', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.emailLog, tables.formSubmissions, tables.auditLog, tables.analyticsSeen, tables.serviceSettings]) await test.db.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin', name = 'Admin'): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name },
    via: 'cli',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const email = (createdAt: Date) => test.db.insert(tables.emailLog).values({ to: ['ann@example.org'], subject: 'Hallo Ann', source: 'test', status: 'sent', createdAt })
  const submission = (createdAt: Date) => test.db.insert(tables.formSubmissions).values({ formId: randomUUID(), answers: [{ id: 'name', label: 'Naam', value: 'Ann' }], createdAt })
  const audit = (createdAt: Date) => test.db.insert(tables.auditLog).values({ action: 'users.login', targetType: 'user', summary: 'Signed in', via: 'admin', createdAt })

  it('lists every kind with its period, default and minimum', async () => {
    const { kinds } = await getRetention(ctx())
    expect(kinds.map(kind => kind.key)).toEqual(expect.arrayContaining(['email-log', 'form-submissions', 'audit-log', 'analytics-visitors']))
    expect(kinds.find(kind => kind.key === 'email-log')).toMatchObject({ days: 90, defaultDays: 90, minDays: 7, fixed: false })
    expect(kinds.find(kind => kind.key === 'analytics-visitors')).toMatchObject({ days: 1, fixed: true })
  })

  it('lets admins change periods, never below the minimum, and audits the change', async () => {
    await expect(updateRetention(ctx('editor'), { days: { 'email-log': 30 } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateRetention(ctx(), { days: { 'email-log': 3 } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'days.email-log' }] })
    await expect(updateRetention(ctx(), { days: { nope: 30 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateRetention(ctx(), { days: { 'analytics-visitors': 30 } })).rejects.toMatchObject({ code: 'VALIDATION' })

    const { kinds } = await updateRetention(ctx(), { days: { 'email-log': 30 } })
    expect(kinds.find(kind => kind.key === 'email-log')).toMatchObject({ days: 30, defaultDays: 90 })
    const [entry] = (await listAudit(ctx(), { action: 'settings.update' })).items
    expect(entry).toMatchObject({ targetId: 'retention', meta: { changed: { 'email-log': { from: 90, to: 30 } } } })
  })

  it('deletes what is older than its period, keeps the rest, and audits the count', async () => {
    await email(daysAgo(91))
    await email(daysAgo(89))
    await submission(daysAgo(400))
    await submission(daysAgo(300))
    await audit(daysAgo(800))
    await audit(daysAgo(10))
    await test.db.insert(tables.analyticsSeen).values([
      { day: '2026-10-11', hash: 'yesterday', path: '' },
      { day: '2026-10-12', hash: 'today', path: '' }
    ])

    const deleted = await purgeExpired(ctx('admin', 'retention.purge'), NOW)
    expect(deleted).toEqual({ 'email-log': 1, 'form-submissions': 1, 'audit-log': 1, 'analytics-visitors': 1 })
    expect(await test.db.$count(tables.emailLog)).toBe(1)
    expect(await test.db.$count(tables.formSubmissions)).toBe(1)
    expect((await test.db.select().from(tables.analyticsSeen)).map(row => row.hash)).toEqual(['today'])

    const purges = (await listAudit(ctx(), { action: 'retention.purge' })).items
    expect(purges.map(item => item.targetId).sort()).toEqual(['analytics-visitors', 'audit-log', 'email-log', 'form-submissions'])
    expect(purges.find(item => item.targetId === 'email-log')).toMatchObject({ actorName: 'retention.purge', via: 'cli', meta: { count: 1, days: 90 } })

    // A second run finds nothing more.
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({})
  })

  it('deletes API tokens 90 days after they expired, never tokens without an expiry', async () => {
    const [user] = await test.db.insert(tables.users).values({ email: 'build@example.org', name: 'Build', role: 'editor' }).returning()
    const token = (name: string, expiresAt: Date | null) => ({ userId: user!.id, name, tokenHash: name, prefix: name, scope: 'read' as const, expiresAt })
    await test.db.insert(tables.apiTokens).values([token('long-gone', daysAgo(91)), token('just-expired', daysAgo(10)), token('forever', null)])
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'expired-tokens': 1 })
    expect((await test.db.select().from(tables.apiTokens)).map(row => row.name).sort()).toEqual(['forever', 'just-expired'])
  })

  it('deletes sign-ins a day after they expired, editors’ and visitors’ (architecture review, bug 8)', async () => {
    const [user] = await test.db.insert(tables.users).values({ email: 'sessions@example.org', name: 'Sessions', role: 'editor' }).returning()
    const [visitor] = await test.db.insert(tables.visitors).values({ email: 'visitor-sessions@example.org', name: 'Visitor' }).returning()
    await test.db.insert(tables.authSessions).values([{ token: 'old', userId: user!.id, expiresAt: daysAgo(2) }, { token: 'live', userId: user!.id, expiresAt: NOW }])
    await test.db.insert(tables.visitorSessions).values([{ token: 'old', userId: visitor!.id, expiresAt: daysAgo(2) }, { token: 'live', userId: visitor!.id, expiresAt: NOW }])
    await test.db.insert(tables.authVerifications).values({ identifier: 'reset', value: 'x', expiresAt: daysAgo(2) })
    await test.db.insert(tables.visitorVerifications).values({ identifier: 'verify', value: 'x', expiresAt: NOW })
    // Editors' sign-ins are users' kind, visitors' their own (cleanup step 5).
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'expired-sessions': 2, 'expired-visitor-sessions': 1 })
    expect((await test.db.select().from(tables.authSessions)).map(row => row.token)).toEqual(['live'])
    expect((await test.db.select().from(tables.visitorSessions)).map(row => row.token)).toEqual(['live'])
    expect(await test.db.$count(tables.visitorVerifications)).toBe(1)
  })

  it('thins out old versions, never the latest or the published one (decision 19)', async () => {
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
    try {
      const entry = await createEntry(ctx(), 'posts', { data: { title: 'Nieuws', slug: 'nieuws', date: '2026-01-01' } })
      const second = await saveEntry(ctx(), 'posts', entry.id, { data: { ...entry.data, title: 'Nieuws 2' }, baseVersionId: entry.meta.latestVersionId })
      await publishEntry(ctx(), 'posts', entry.id, {})
      const third = await saveEntry(ctx(), 'posts', entry.id, { data: { ...second.data, title: 'Nieuws 3' }, baseVersionId: second.meta.latestVersionId })
      const fourth = await saveEntry(ctx(), 'posts', entry.id, { data: { ...third.data, title: 'Nieuws 4' }, baseVersionId: third.meta.latestVersionId })
      // Every version is three years old now.
      await test.db.update(tables.postsVersions).set({ versionCreatedAt: daysAgo(3 * 365) })

      expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toMatchObject({ versions: 2 })
      const left = (await listEntryVersions(ctx(), 'posts', entry.id, {})).items.map(version => version.id).sort()
      expect(left).toEqual([second.meta.latestVersionId, fourth.meta.latestVersionId].sort())
    } finally {
      clearCollections()
      resetPermissions()
    }
  })

  it('follows a changed period, and keeps going when one kind fails', async () => {
    await email(daysAgo(40))
    await updateRetention(ctx(), { days: { 'email-log': 30 } })
    const broken = async (): Promise<number> => {
      throw new Error('boom')
    }
    registerRetention({ key: 'test.broken', label: 'x', defaultDays: 1, minDays: 1, purge: broken })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await purgeExpired(ctx(), NOW)).toEqual({ 'email-log': 1 })
      expect(error).toHaveBeenCalledTimes(1)
    } finally {
      error.mockRestore()
    }
  })

  it('is only for admins and the system', async () => {
    await expect(purgeExpired(ctx('editor'), NOW)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('cleans up analytics counts, uninstall backups, payments and request protection', async () => {
    await test.db.insert(tables.analyticsDaily).values([{ day: '2024-09-01', path: '/', views: 3, visitors: 2 }, { day: '2026-10-01', path: '/', views: 1, visitors: 1 }])
    await test.db.insert(tables.analyticsReferrers).values([{ day: '2024-09-01', host: 'oud.nl', views: 1 }, { day: '2026-10-01', host: 'nieuw.nl', views: 1 }])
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
    await test.db.insert(tables.rateLimits).values([{ key: 'old', windowStart: daysAgo(2), count: 1 }, { key: 'new', windowStart: NOW, count: 1 }])
    await test.db.insert(tables.idempotencyKeys).values([{ key: 'old', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: daysAgo(2) }])

    // Counted first, nothing deleted.
    const due = { 'analytics': 2, 'plugin-backups': 1, 'payments': 1, 'unpaid-payments': 1, 'request-protection': 2 }
    expect(await previewPurge(ctx(), NOW)).toEqual(due)
    expect(await test.db.$count(tables.payments)).toBe(4)
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual(due)
    expect((await test.db.select().from(tables.payments)).map(row => row.reference).sort()).toEqual(['paid-recently', 'still-open'])
    expect((await test.db.select().from(tables.analyticsReferrers)).map(row => row.host)).toEqual(['nieuw.nl'])
    expect((await test.db.select().from(tables.pluginBackups)).map(row => row.plugin)).toEqual(['shop'])
    expect((await test.db.select().from(tables.rateLimits)).map(row => row.key)).toEqual(['new'])
    expect(await previewPurge(ctx(), NOW)).toEqual({})
    await expect(previewPurge(ctx('editor'), NOW)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
