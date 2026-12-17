import { asTestContext } from '../../../../../test/testing/context.ts'
import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { backupSchedules, isBackupDue } from '../../../../../modules/backups/backups/server/schedules.ts'
import { getBackupOverview, recordBackupTargetChange, updateBackupSettings, type BackupEnvironment } from '../../../../../modules/backups/backups/server/settings.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { chunks, fakeTarget, stampedMigrations } from '../../../../testing/backups.ts'
import { holdLock } from '../../../../testing/locks.ts'

const DEFAULTS = { cron: '0 3 * * *', keep: { daily: 7, weekly: 4, monthly: 6 } }
const TARGET = { url: 's3://voorbeeld-backups/shade', endpoint: 'https://s3.nl-ams.scw.cloud', source: 'file' as const }
const ENVIRONMENT: BackupEnvironment = { enabled: true, target: TARGET, rehearsalEnabled: false, defaults: DEFAULTS }

describe('when a backup is due', () => {
  it('is when the cron has a time after the last backup began that is now past, in the time zone given', () => {
    const last = new Date('2026-11-10T03:00:05Z')
    // 03:00 Amsterdam is 02:00 UTC in November.
    expect(isBackupDue('0 3 * * *', 'Europe/Amsterdam', last, new Date('2026-11-11T01:59:00Z'))).toBe(false)
    expect(isBackupDue('0 3 * * *', 'Europe/Amsterdam', last, new Date('2026-11-11T02:01:00Z'))).toBe(true)
    // The worker was down for days: one backup is due, not several.
    expect(isBackupDue('0 3 * * *', 'UTC', last, new Date('2026-11-20T12:00:00Z'))).toBe(true)
  })
})

describe('what an admin sets about backups, and the worker reading it (decision 0007 points 9.1 and 9.4)', () => {
  let test: TestDatabase
  const system: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'backups.run' }
  const editor: Actor = { id: '00000000-0000-4000-8000-0000000000b2', role: 'editor', name: 'Ed' }
  const context = (actor: Actor | null = system): ServiceContext => asTestContext({
    db: test.db, log, trace, actor, via: 'cli'
  })
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    vi.useRealTimers()
    await test.drop()
  })

  it('shows where backups go and where that is set, and audits the console\'s change of it, and a save that failed, without a key', async () => {
    expect((await getBackupOverview(context(), ENVIRONMENT)).target).toEqual(TARGET)
    expect((await getBackupOverview(context(), { ...ENVIRONMENT, enabled: false, target: null })).target).toBeNull()
    await recordBackupTargetChange(context(), { target: TARGET.url, endpoint: TARGET.endpoint })
    await recordBackupTargetChange(context(), { target: null, endpoint: null })
    await recordBackupTargetChange(context(), { target: TARGET.url, endpoint: TARGET.endpoint, failed: true })
    const entries = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.targetId, 'backup-target'))
    expect(entries.map(entry => [entry.action, entry.targetType, entry.summary, entry.meta])).toEqual(expect.arrayContaining([
      ['settings.update', 'backups', 'Set where backups go', { target: TARGET.url, endpoint: TARGET.endpoint }],
      ['settings.update', 'backups', 'Removed where backups go', { target: null, endpoint: null }],
      ['settings.update', 'backups', 'Could not save where backups go', { target: TARGET.url, endpoint: TARGET.endpoint, failed: true }]
    ]))
    await expect(recordBackupTargetChange(context(editor), { target: null, endpoint: null })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('starts from the environment, saves an admin\'s values, audits the change and refuses what is not a cron or a count', async () => {
    expect((await getBackupOverview(context(), ENVIRONMENT)).settings).toEqual(DEFAULTS)
    const saved = await updateBackupSettings(context(), { cron: '30 2 * * 1', keep: { daily: 14, weekly: 0, monthly: 12 } }, ENVIRONMENT)
    expect(saved.settings).toEqual({ cron: '30 2 * * 1', keep: { daily: 14, weekly: 0, monthly: 12 } })
    expect(saved.defaults).toEqual(DEFAULTS)
    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.summary, 'Changed when backups run or how many are kept'))
    expect(entry).toMatchObject({ action: 'settings.update', targetType: 'backups', targetId: 'backups', meta: { from: DEFAULTS, to: saved.settings } })
    // The same values again change nothing and audit nothing.
    await updateBackupSettings(context(), saved.settings, ENVIRONMENT)
    expect(await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.summary, 'Changed when backups run or how many are kept'))).toHaveLength(1)

    await expect(updateBackupSettings(context(), { cron: 'every night', keep: DEFAULTS.keep }, ENVIRONMENT)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'cron', key: 'backups.errors.cron' }] })
    await expect(updateBackupSettings(context(), { cron: '0 3 * * *', keep: { daily: 0, weekly: 4, monthly: 6 } }, ENVIRONMENT)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateBackupSettings(context(editor), DEFAULTS, ENVIRONMENT)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getBackupOverview(context(editor), ENVIRONMENT)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getBackupOverview(context(null), ENVIRONMENT)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('audits two saves at the same moment one after the other: the second changed what the first saved (the concurrency pass)', async () => {
    // Both read the settings before either writes: lined up at the backups row's lock, then let go together.
    const lock = await holdLock(test.db, 'backup-settings')
    const first = { cron: '30 2 * * *', keep: DEFAULTS.keep }
    const second = { cron: '0 4 * * *', keep: DEFAULTS.keep }
    const saves = [updateBackupSettings(context(), first, ENVIRONMENT), updateBackupSettings(context(), second, ENVIRONMENT)]
    await lock.waiting(2)
    await lock.release()
    await Promise.all(saves)
    const entries = (await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.summary, 'Changed when backups run or how many are kept')).orderBy(tables.auditLog.createdAt))
      .map(entry => entry.meta as { from: unknown, to: unknown })
    expect(entries).toHaveLength(2)
    const [earlier, later] = entries[0]!.from && JSON.stringify(entries[0]!.from) === JSON.stringify(DEFAULTS) ? [entries[0]!, entries[1]!] : [entries[1]!, entries[0]!]
    expect(earlier.from).toEqual(DEFAULTS)
    expect(later.from).toEqual(earlier.to)
    expect((await getBackupOverview(context(), ENVIRONMENT)).settings).toEqual(later.to)
  })

  it('shows the recent runs, newest first', async () => {
    await test.owner.insert(tables.backupRuns).values([
      { kind: 'backup', outcome: 'ok', backupId: 'backup-20261110T030000Z', bytes: 1000, startedAt: new Date('2026-11-10T03:00:00Z'), finishedAt: new Date('2026-11-10T03:01:00Z') },
      { kind: 'rehearsal', outcome: 'failed', backupId: 'backup-20261110T030000Z', error: 'it broke', startedAt: new Date('2026-11-11T04:00:00Z'), finishedAt: new Date('2026-11-11T04:02:00Z') }
    ])
    const overview = await getBackupOverview(context(), { ...ENVIRONMENT, rehearsalEnabled: true })
    expect(overview.runs.map(run => [run.kind, run.outcome, run.error])).toEqual([['rehearsal', 'failed', 'it broke'], ['backup', 'ok', null]])
    expect(overview.status).toMatchObject({ lastGoodBackupAt: '2026-11-10T03:01:00.000Z', lastGoodRehearsalAt: null, lastRehearsal: { outcome: 'failed', error: 'it broke' } })
    expect(overview.rehearsalEnabled).toBe(true)
  })

  it('backups.run takes a backup only at the cron\'s time, with the retention an admin saved, and backups.rehearse waits a week', async () => {
    const bucket = fakeTarget()
    const key = randomBytes(32)
    const rehearsals: string[] = []
    const schedules = backupSchedules({
      db: test.db,
      defaults: DEFAULTS,
      timeZone: async () => 'UTC',
      backup: { reader: test.owner, target: bucket.target, key, dump: () => chunks('dump'), mediaDriver: 's3', migrations: stampedMigrations },
      rehearsal: { scratch: test.db, source: { target: bucket.target, key }, restoreDatabase: async () => {
        rehearsals.push('restored')
      }, migrations: stampedMigrations },
      startedAt: new Date('2026-11-11T00:00:00Z')
    })
    expect(schedules.map(schedule => schedule.name)).toEqual(['backups.run', 'backups.check', 'backups.rehearse'])
    const run = schedules.find(schedule => schedule.name === 'backups.run')!.run
    const never = new AbortController().signal

    // 01:00: the worker started at midnight and 03:00 has not come.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-11T01:00:00Z'))
    await run(context(), never)
    expect(bucket.objects.size).toBe(0)
    // 03:05: due. The retention saved by an admin (one daily) is what is applied: the older backup goes.
    await updateBackupSettings(context(), { cron: '0 3 * * *', keep: { daily: 1, weekly: 0, monthly: 0 } }, ENVIRONMENT)
    bucket.objects.set('backup-20261110T030000Z/manifest.json.enc', new Uint8Array([1]))
    vi.setSystemTime(new Date('2026-11-11T03:05:00Z'))
    await run(context(), never)
    const folders = new Set([...bucket.objects.keys()].map(name => name.split('/')[0]))
    expect(folders).toEqual(new Set(['backup-20261111T030500Z']))
    // Looked again at 03:10: that backup began after the 03:00 time, so nothing more is due until tomorrow.
    vi.setSystemTime(new Date('2026-11-11T03:10:00Z'))
    await run(context(), never)
    expect(await test.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'backup'))).toHaveLength(1)

    // The rehearsal: one a week. (Its scratch database here is the one with data in it, so it is refused and recorded as failed: only when it starts is looked at.)
    const rehearse = schedules.find(schedule => schedule.name === 'backups.rehearse')!.run
    await test.owner.insert(tables.backupRuns).values({ kind: 'rehearsal', outcome: 'ok', startedAt: new Date('2026-11-08T03:00:00Z'), finishedAt: new Date('2026-11-08T03:05:00Z') })
    await rehearse(context(), never)
    expect(await test.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'rehearsal'))).toHaveLength(1)
    vi.setSystemTime(new Date('2026-11-16T03:10:00Z'))
    await rehearse(context(), never).catch(() => {})
    expect(await test.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'rehearsal'))).toHaveLength(2)
  })

  it('tries a failed backup again an hour later, not at the next cron time', async () => {
    const bucket = fakeTarget()
    const schedules = backupSchedules({
      db: test.db, defaults: DEFAULTS, timeZone: async () => 'UTC',
      backup: { reader: test.owner, target: bucket.target, key: randomBytes(32), dump: () => chunks('dump'), mediaDriver: 's3', migrations: stampedMigrations },
      startedAt: new Date('2026-11-01T00:00:00Z')
    })
    const run = schedules.find(schedule => schedule.name === 'backups.run')!.run
    const never = new AbortController().signal
    await test.owner.insert(tables.backupRuns).values([
      { kind: 'backup', outcome: 'ok', backupId: 'backup-20261110T030000Z', bytes: 1000, startedAt: new Date('2026-11-10T03:00:00Z'), finishedAt: new Date('2026-11-10T03:01:00Z') },
      { kind: 'backup', outcome: 'failed', error: 'it broke', startedAt: new Date('2026-11-11T03:00:00Z'), finishedAt: new Date('2026-11-11T03:01:00Z') }
    ])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-11T03:30:00Z'))
    await run(context(), never)
    expect(await test.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'backup'))).toHaveLength(2)
    vi.setSystemTime(new Date('2026-11-11T04:05:00Z'))
    await run(context(), never)
    expect(await test.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'backup'))).toHaveLength(3)
  })

  it('does not call a weekly schedule stale after a day: the alert waits for the gap between two runs', async () => {
    const bucket = fakeTarget()
    const schedules = backupSchedules({
      db: test.db, defaults: DEFAULTS, timeZone: async () => 'UTC',
      backup: { reader: test.owner, target: bucket.target, key: randomBytes(32), dump: () => chunks('dump'), mediaDriver: 's3', migrations: stampedMigrations },
      startedAt: new Date('2026-11-01T00:00:00Z')
    })
    const check = schedules.find(schedule => schedule.name === 'backups.check')!.run
    await updateBackupSettings(context(), { cron: '0 3 * * 0', keep: DEFAULTS.keep }, ENVIRONMENT)
    await test.owner.insert(tables.backupRuns).values({ kind: 'backup', outcome: 'ok', backupId: 'backup-20261108T030000Z', bytes: 1000, startedAt: new Date('2026-11-08T03:00:00Z'), finishedAt: new Date('2026-11-08T03:01:00Z') })
    vi.useFakeTimers({ toFake: ['Date'] })
    // Wednesday: three days after the Sunday backup, and the next one is not until Sunday.
    vi.setSystemTime(new Date('2026-11-11T12:00:00Z'))
    await check(context(), new AbortController().signal)
    expect(await test.owner.select().from(tables.securityAlerts).where(eq(tables.securityAlerts.rule, 'backups'))).toHaveLength(0)
    // A week and a few hours later nothing came: now it is stale.
    vi.setSystemTime(new Date('2026-11-15T06:00:00Z'))
    await check(context(), new AbortController().signal)
    expect(await test.owner.select().from(tables.securityAlerts).where(eq(tables.securityAlerts.rule, 'backups'))).toHaveLength(1)
  })
})
