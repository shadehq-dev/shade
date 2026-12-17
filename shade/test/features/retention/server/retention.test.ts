import { sql } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
// Every part registers what it keeps (cleanup step 5), loaded by its service in the API.
import '../../../../modules/email/email/server/kept-data.ts'
import '../../../../modules/team/team/server/kept-data.ts'
import '../../../../modules/accounts/accounts/server/kept-data.ts'
import '../../../../modules/packages/packages/server/kept-data.ts'
import '../../../../modules/content/entries/server/kept-data.ts'
import { captureLog } from '../../../testing/log.ts'
import { holdLock } from '../../../testing/locks.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { listAudit } from '../../../../modules/audit/audit/server/audit.ts'
import { getRetention, previewPurge, purgeExpired, registerRetention, updateRetention } from '../../../../features/retention/server/retention.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../testing/fixtures/modules/entry-probe/testing.ts'
import entryProbe from '../../../testing/fixtures/modules/entry-probe/module.ts'
import { entryProbePostsVersions } from '../../../testing/fixtures/modules/entry-probe/server/collections.generated.sql.ts'
import { createEntry, listEntryVersions, publishEntry, saveEntry } from '../../../../modules/content/entries/server/collections.ts'
import { contextBeforeQuery } from '../../../testing/interleave.ts'
import { testActor, testContext } from '../../../testing/context.ts'

/** A table of the fixture's own for the concurrency pass, made by the test: where it keeps the versions it waits for. */
const entryProbeKept = pgTable('entry_probe_kept', { versionId: text('version_id').notNull() })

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
    for (const table of [tables.emailLog, tables.auditLog, tables.idempotencyKeys, tables.providerSettings, tables.retentionPeriods]) await test.owner.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin', name = 'Admin'): ServiceContext => testContext(test.db, {
    actor: testActor(role, name),
    via: 'cli'
  })

  const email = (createdAt: Date) => test.owner.insert(tables.emailLog).values({ to: ['ann@example.org'], subject: 'Hallo Ann', source: 'test', status: 'sent', createdAt })
  const audit = (createdAt: Date) => test.owner.insert(tables.auditLog).values({ action: 'team.login', targetType: 'team-member', summary: 'Signed in', via: 'admin', createdAt })

  it('lists every kind with its period, default and minimum', async () => {
    const { kinds } = await getRetention(ctx())
    expect(kinds.map(kind => kind.key)).toEqual(expect.arrayContaining(['email-log', 'audit-log', 'request-protection']))
    expect(kinds.find(kind => kind.key === 'email-log')).toMatchObject({ days: 90, defaultDays: 90, minDays: 7, fixed: false })
    expect(kinds.find(kind => kind.key === 'request-protection')).toMatchObject({ days: 1, fixed: true })
    // SHADE's own kinds name no module; the admin groups the modules' kinds under their module (UI review 5e).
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
    const saves = [updateRetention(ctx(), { days: { 'email-log': 30 } }), updateRetention(ctx(), { days: { 'audit-log': 800 } })]
    await lock.waiting(2)
    await lock.release()
    await Promise.all(saves)
    const { kinds } = await getRetention(ctx())
    expect(kinds.find(kind => kind.key === 'email-log')!.days).toBe(30)
    expect(kinds.find(kind => kind.key === 'audit-log')!.days).toBe(800)
  })

  it('deletes what is older than its period, keeps the rest, and audits the count', async () => {
    await email(daysAgo(91))
    await email(daysAgo(89))
    await audit(daysAgo(800))
    await audit(daysAgo(10))
    await test.owner.insert(tables.idempotencyKeys).values([
      { key: 'yesterday', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: daysAgo(2) },
      { key: 'today', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: NOW }
    ])

    const deleted = await purgeExpired(ctx('admin', 'retention.purge'), NOW)
    expect(deleted).toEqual({ 'email-log': 1, 'audit-log': 1, 'request-protection': 1 })
    expect(await test.owner.$count(tables.emailLog)).toBe(1)
    expect((await test.owner.select().from(tables.idempotencyKeys)).map(row => row.key)).toEqual(['today'])

    const purges = (await listAudit(ctx(), { action: 'retention.purge' })).items
    expect(purges.map(item => item.targetId).sort()).toEqual(['audit-log', 'email-log', 'request-protection'])
    expect(purges.find(item => item.targetId === 'email-log')).toMatchObject({ actorName: 'retention.purge', via: 'cli', meta: { count: 1, days: 90 } })

    // A second run finds nothing more.
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({})
  })

  it('deletes API tokens 90 days after they expired, never tokens without an expiry', async () => {
    const [user] = await test.owner.insert(tables.teamMembers).values({ email: 'build@example.org', name: 'Build', role: 'editor' }).returning()
    const token = (name: string, expiresAt: Date | null) => ({ teamMemberId: user!.id, name, tokenHash: name, prefix: name, kind: 'read' as const, expiresAt })
    await test.owner.insert(tables.apiTokens).values([token('long-gone', daysAgo(91)), token('just-expired', daysAgo(10)), token('forever', null)])
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'expired-tokens': 1 })
    expect((await test.owner.select().from(tables.apiTokens)).map(row => row.name).sort()).toEqual(['forever', 'just-expired'])
  })

  it('deletes a token\'s calls 30 days after they were made, at least 7, following the admin\'s period (KA9)', async () => {
    expect((await getRetention(ctx())).kinds.find(kind => kind.key === 'token-requests')).toMatchObject({ days: 30, defaultDays: 30, minDays: 7, fixed: false })
    const [user] = await test.owner.insert(tables.teamMembers).values({ email: 'calls@example.org', name: 'Calls', role: 'editor' }).returning()
    const [token] = await test.owner.insert(tables.apiTokens).values({ teamMemberId: user!.id, name: 'calls', tokenHash: 'calls', prefix: 'calls', kind: 'read' }).returning()
    const call = (at: Date) => ({ tokenId: token!.id, at, method: 'GET', route: '/api/v1/content/collections', status: 200, durationMs: 5, clientKey: null })
    await test.owner.insert(tables.apiTokenRequests).values([call(daysAgo(31)), call(daysAgo(20)), call(daysAgo(1))])
    expect(await previewPurge(ctx(), NOW)).toMatchObject({ 'token-requests': 1 })
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'token-requests': 1 })
    await updateRetention(ctx(), { days: { 'token-requests': 7 } })
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'token-requests': 1 })
    expect((await test.owner.select().from(tables.apiTokenRequests)).map(row => row.at)).toEqual([daysAgo(1)])
    await updateRetention(ctx(), { days: { 'token-requests': 30 } })
  })

  it('deletes sign-ins a day after they expired, editors’ and visitors’ (architecture review, bug 8)', async () => {
    const [user] = await test.owner.insert(tables.teamMembers).values({ email: 'sessions@example.org', name: 'Sessions', role: 'editor' }).returning()
    const [visitor] = await test.owner.insert(tables.accounts).values({ email: 'visitor-sessions@example.org', name: 'Visitor' }).returning()
    await test.owner.insert(tables.teamSessions).values([{ token: 'old', memberId: user!.id, expiresAt: daysAgo(2) }, { token: 'live', memberId: user!.id, expiresAt: NOW }])
    await test.owner.insert(tables.accountSessions).values([{ token: 'old', accountId: visitor!.id, expiresAt: daysAgo(2) }, { token: 'live', accountId: visitor!.id, expiresAt: NOW }])
    await test.owner.insert(tables.teamVerifications).values({ identifier: 'reset', value: 'x', expiresAt: daysAgo(2) })
    await test.owner.insert(tables.teamLinks).values({ kind: 'password', key: 'old', memberId: user!.id, expiresAt: daysAgo(2) })
    await test.owner.insert(tables.accountVerifications).values({ identifier: 'verify', value: 'x', expiresAt: NOW })
    // Editors' sign-ins are accounts' kind, visitors' their own (cleanup step 5).
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual({ 'expired-sessions': 3, 'expired-account-sessions': 1 })
    expect((await test.owner.select().from(tables.teamSessions)).map(row => row.token)).toEqual(['live'])
    expect((await test.owner.select().from(tables.accountSessions)).map(row => row.token)).toEqual(['live'])
    expect(await test.owner.$count(tables.accountVerifications)).toBe(1)
  })

  it('keeps the old versions a plugin waits to publish (its keptVersions, E4 point 2)', async () => {
    let waited = ''
    await loadEntryProbe(test, { extend: { keptVersions: { tables: [], versions: (_db, collection) => sql`select lower(${waited}::text) where ${collection}::text = ${POSTS}` } } })
    try {
      const entry = await createEntry(ctx(), POSTS, { data: { title: 'Plan', slug: 'plan-kept', date: '2026-01-01' } })
      waited = entry.meta.latestVersionId!.toUpperCase()
      const dropped = (await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Plan 2' }, baseVersionId: entry.meta.latestVersionId })).meta.latestVersionId!
      const latest = (await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Plan 3' }, baseVersionId: dropped })).meta.latestVersionId!
      await test.owner.update(entryProbePostsVersions).set({ versionCreatedAt: daysAgo(3 * 365) })
      expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toMatchObject({ versions: 1 })
      expect((await listEntryVersions(ctx(), POSTS, entry.id, {})).items.map(version => version.id).sort()).toEqual([entry.meta.latestVersionId!, latest].sort())
    } finally {
      resetEntryProbe()
    }
  })

  it('keeps an old version a plugin took while the purge ran (concurrency pass)', async () => {
    // The module keeps its versions in a table of its own, named in its keptVersions: its query runs inside the purge's
    // DELETE, as content, which row-level security lets read that table.
    await test.owner.execute(sql`create table if not exists entry_probe_kept (version_id text not null)`)
    await loadEntryProbe(test, { extend: { db: { migrationsFolder: 'migrations', collectionTables: entryProbe.db!.collectionTables, tables: { kept: entryProbeKept } }, keptVersions: { tables: [entryProbeKept], versions: (_db, collection) => sql`select lower(${entryProbeKept.versionId}) from ${entryProbeKept} where ${collection}::text = ${POSTS}` } } })
    try {
      const entry = await createEntry(ctx(), POSTS, { data: { title: 'Plan', slug: 'plan-race', date: '2026-01-01' } })
      const kept = entry.meta.latestVersionId!
      await test.owner.update(entryProbePostsVersions).set({ versionCreatedAt: daysAgo(3 * 365) })
      // Before the purge deletes, the module keeps the version and the entry is saved again: it is no longer the latest.
      let latest = ''
      const meanwhile = async () => {
        await test.owner.insert(entryProbeKept).values({ versionId: kept })
        latest = (await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Plan 2' }, baseVersionId: kept })).meta.latestVersionId!
      }
      const purging = contextBeforeQuery(ctx('admin', 'retention.purge'), 'delete', entryProbePostsVersions, meanwhile)
      await purgeExpired(purging, NOW)
      expect((await listEntryVersions(ctx(), POSTS, entry.id, {})).items.map(version => version.id).sort()).toEqual([kept, latest].sort())
      // Not kept any more: the next purge takes it, so the other tests find the old versions as they left them.
      await test.owner.delete(entryProbeKept)
      await purgeExpired(ctx('admin', 'retention.purge'), NOW)
    } finally {
      resetEntryProbe()
      await test.owner.execute(sql`drop table if exists entry_probe_kept`)
    }
  })

  it('thins out old versions, never the latest or the published one, in the collections of plugins too (decision 19)', async () => {
    await loadEntryProbe(test)
    try {
      const entry = await createEntry(ctx(), POSTS, { data: { title: 'Nieuws', slug: 'nieuws', date: '2026-01-01' } })
      const second = await saveEntry(ctx(), POSTS, entry.id, { data: { ...entry.data, title: 'Nieuws 2' }, baseVersionId: entry.meta.latestVersionId })
      await publishEntry(ctx(), POSTS, entry.id, {})
      const third = await saveEntry(ctx(), POSTS, entry.id, { data: { ...second.data, title: 'Nieuws 3' }, baseVersionId: second.meta.latestVersionId })
      const fourth = await saveEntry(ctx(), POSTS, entry.id, { data: { ...third.data, title: 'Nieuws 4' }, baseVersionId: third.meta.latestVersionId })
      // Every version is three years old now.
      await test.owner.update(entryProbePostsVersions).set({ versionCreatedAt: daysAgo(3 * 365) })

      // The AI's marks: one of a version this purge removes, one of a version it keeps.
      await test.owner.insert(tables.entryAiVersions).values([{ collection: POSTS, versionId: third.meta.latestVersionId! }, { collection: POSTS, versionId: fourth.meta.latestVersionId! }])

      expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toMatchObject({ versions: 2 })
      const left = (await listEntryVersions(ctx(), POSTS, entry.id, {})).items.map(version => version.id).sort()
      expect(left).toEqual([second.meta.latestVersionId, fourth.meta.latestVersionId].sort())
      expect((await test.owner.select().from(tables.entryAiVersions)).map(row => row.versionId)).toEqual([fourth.meta.latestVersionId])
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

  it('cleans up uninstall backups and request protection', async () => {
    await test.owner.insert(tables.moduleBackups).values([
      { module: 'bookings', version: '1', rows: 1, data: {}, createdAt: daysAgo(91) },
      { module: 'shop', version: '1', rows: 1, data: {}, createdAt: daysAgo(10) }
    ])
    await test.owner.insert(tables.idempotencyKeys).values([
      { key: 'old', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: daysAgo(2) },
      { key: 'older', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: daysAgo(3) },
      { key: 'new', route: 'POST /x', requestHash: 'h', status: 'done', createdAt: NOW }
    ])

    // Counted first, nothing deleted.
    const due = { 'plugin-backups': 1, 'request-protection': 2 }
    expect(await previewPurge(ctx(), NOW)).toEqual(due)
    expect(await purgeExpired(ctx('admin', 'retention.purge'), NOW)).toEqual(due)
    expect((await test.owner.select().from(tables.moduleBackups)).map(row => row.module)).toEqual(['shop'])
    expect((await test.owner.select().from(tables.idempotencyKeys)).map(row => row.key)).toEqual(['new'])
    expect(await previewPurge(ctx(), NOW)).toEqual({})
    await expect(previewPurge(ctx('editor'), NOW)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
