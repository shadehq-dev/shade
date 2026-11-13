import { desc } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { parseCron } from '../../../kernel/schedules/cron.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { readCoreSettings, updateCoreSettings } from '../../providers/server/index.ts'
import { BackupSettings, UpdateBackupSettingsInput, type BackupOverview, type BackupRunRow } from '../shared/backups.ts'
import { backupRuns } from './backup-runs.sql.ts'
import { isBackupBusy } from './manual.ts'
import { getBackupStatus } from './status.ts'

/*
 * What an admin may set about backups (decision 0003 points 9.1 and 9.4: "settable"): when they run and how many are kept.
 * The environment's values (`SHADE_BACKUP_CRON`, `SHADE_BACKUP_KEEP_*`) are where it starts; what an admin saves is read
 * by the worker at every run. The target, its keys and `SHADE_BACKUP_KEY` stay in the environment: they are secrets.
 */

const ROW = 'backups'
/** The runs the admin lists. */
const RUNS_SHOWN = 20

/** What this container knows of the instance's backups: set by the environment. */
export interface BackupEnvironment {
  enabled: boolean
  rehearsalEnabled: boolean
  defaults: BackupSettings
}

/** The saved settings, or the defaults. No permission check: the worker reads it at each run. */
export async function readBackupSettings(db: DbOrTx, defaults: BackupSettings): Promise<BackupSettings> {
  return readCoreSettings(db, ROW, BackupSettings, defaults)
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
    readBackupSettings(ctx.db, environment.defaults),
    ctx.db.select().from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(RUNS_SHOWN)
  ])
  return { status, busy: await isBackupBusy(ctx.db), rehearsalEnabled: environment.rehearsalEnabled, settings, defaults: environment.defaults, runs: runs.map(runRow) }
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
  await ctx.db.transaction(async (tx) => {
    // Read under the lock: with two saves at once, the second's audit says what it changed of the first's.
    const { before, after } = await updateCoreSettings(tx, ctx, ROW, BackupSettings, environment.defaults, current => (JSON.stringify(current) === JSON.stringify(settings) ? null : settings))
    if (!after) return
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'provider', targetId: ROW, summary: 'Changed when backups run or how many are kept', meta: { from: before, to: settings } })
  })
  return getBackupOverview(ctx, environment)
}
