import { desc } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { advisoryLock } from '../../../../kernel/db/index.ts'
import { parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { parseCron } from '../../../../kernel/schedules/cron.ts'
import { UpdateBackupSettingsInput, type BackupSettings, type BackupOverview, type BackupRunRow, type BackupTargetView } from '../shared/backups.ts'
import { backupRuns } from './backup-runs.sql.ts'
import { backupSettings } from './backup-settings.sql.ts'
import { isBackupBusy } from './manual.ts'
import { getBackupStatus } from './status.ts'
import { inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * What an admin may set about backups (decision 0007 points 9.1 and 9.4: "settable"): when they run and how many are kept.
 * The environment's values (`SHADE_BACKUP_CRON`, `SHADE_BACKUP_KEEP_*`) are where it starts; what an admin saves is read
 * by the worker at every run. The target, its keys and `SHADE_BACKUP_KEY` stay on the server, never in the database:
 * they are secrets, in the environment or the instance's backup secrets folder (the API's `backup-target` command,
 * which audits a change with `recordBackupTargetChange`).
 */

/** The audit target of a change to the settings (`backup_settings`). */
const SETTINGS_TARGET = 'backups'
/** The runs the admin lists. */
const RUNS_SHOWN = 20

/** What this container knows of the instance's backups: set by the environment. */
export interface BackupEnvironment {
  enabled: boolean
  /** Where the backups go and where that is set (never a key), or null without a target. */
  target: BackupTargetView | null
  rehearsalEnabled: boolean
  defaults: BackupSettings
}

/** The saved settings, or the defaults. No permission check: the worker reads it at each run. */
export async function readBackupSettings(ctx: DataContext, defaults: BackupSettings): Promise<BackupSettings> {
  const [row] = await db(ctx).select().from(backupSettings)
  return row ? { cron: row.cron, keep: { daily: row.keepDaily, weekly: row.keepWeekly, monthly: row.keepMonthly } } : defaults
}

const runRow = (row: typeof backupRuns.$inferSelect): BackupRunRow => ({
  id: row.id,
  kind: row.kind === 'rehearsal' ? 'rehearsal' : 'backup',
  outcome: row.outcome === 'ok' ? 'ok' : row.outcome === 'failed' ? 'failed' : 'running',
  backupId: row.backupId,
  bytes: row.bytes,
  error: row.error,
  startedAt: row.startedAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null
})

/** What the Backups card shows. Needs `errors.read` (admins). */
export async function getBackupOverview(ctx: ServiceContext, environment: BackupEnvironment): Promise<BackupOverview> {
  assertCan(ctx.actor, 'errors.read')
  const [status, settings, runs] = await Promise.all([
    getBackupStatus(ctx, environment.enabled),
    readBackupSettings(ctx, environment.defaults),
    db(ctx).select().from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(RUNS_SHOWN)
  ])
  return { status, busy: await isBackupBusy(ctx), target: environment.target, rehearsalEnabled: environment.rehearsalEnabled, settings, defaults: environment.defaults, runs: runs.map(runRow) }
}

/** Saves when backups run and how many are kept. Needs `settings.update`; audited. The cron is checked here, as the worker will read it. */
export async function updateBackupSettings(ctx: ServiceContext, input: unknown, environment: BackupEnvironment): Promise<BackupOverview> {
  assertCan(ctx.actor, 'settings.update')
  const settings = parseInput(UpdateBackupSettingsInput, input)
  try {
    parseCron(settings.cron)
  } catch {
    throw validation({ key: 'backups.errors.cron' }, 'Not a cron expression', [{ path: 'cron', message: 'Five fields, such as 0 3 * * *', key: 'backups.errors.cron' }])
  }
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Read under the lock: with two saves at once, the second's audit says what it changed of the first's.
    await advisoryLock(tx, 'backup-settings')
    const before = await readBackupSettings(inTx, environment.defaults)
    if (JSON.stringify(before) === JSON.stringify(settings)) return
    const values = { cron: settings.cron, keepDaily: settings.keep.daily, keepWeekly: settings.keep.weekly, keepMonthly: settings.keep.monthly, updatedBy: teamMemberIdOf(ctx) }
    await tx.insert(backupSettings).values({ id: true, ...values })
      .onConflictDoUpdate({ target: backupSettings.id, set: { ...values, updatedAt: new Date() } })
    await recordAudit(inTx, ctx, { action: 'settings.update', targetType: SETTINGS_TARGET, targetId: SETTINGS_TARGET, summary: 'Changed when backups run or how many are kept', meta: { from: before, to: settings } })
  })
  return getBackupOverview(ctx, environment)
}

/**
 * Records that the console sets or removes where backups go (`target`: the bucket's address, null when removed). The
 * target lives on the server, not in the database, so this records only the change: its address and the service's
 * (`endpoint`), never a key. The console records it before it saves the file, and refuses when it cannot; a save that
 * then fails is recorded as a second row with `failed`. Needs `settings.update`; audited.
 */
export async function recordBackupTargetChange(ctx: ServiceContext, change: BackupTargetChange): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const done = change.target ? 'Set where backups go' : 'Removed where backups go'
  const failed = change.target ? 'Could not save where backups go' : 'Could not remove where backups go'
  await inTransaction(ctx, inTx => recordAudit(inTx, ctx, {
    action: 'settings.update',
    targetType: SETTINGS_TARGET,
    targetId: 'backup-target',
    summary: change.failed ? failed : done,
    meta: { ...change }
  }))
}

/** A change to where backups go, as the audit log keeps it: the addresses only, and `failed` for a save that failed after it was recorded. */
export interface BackupTargetChange {
  target: string | null
  endpoint: string | null
  failed?: true
}
