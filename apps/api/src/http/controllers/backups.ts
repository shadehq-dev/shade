import { confirmKeptSecretsCopy, getBackupOverview, listDownloadableBackups, requestBackupNow, updateBackupSettings, type BackupEnvironment } from '@shadestack/core/services'
import { UpdateBackupSettingsInput } from '@shadestack/core/schema'
import { backupTargetOrigin, backupTargetSources } from '../../backup-target.ts'
import { restoreSourceFor } from '../../bootstrap/backups.ts'
import type { Config } from '../../config.ts'
import { keptSecretsFingerprint } from '../../instance-secrets.ts'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/** What this container knows of the instance's backups, for the admin's card (routes/api.ts: /api/backups; decision 0007 point 9). */
const environmentOf = (config: Config): BackupEnvironment => {
  // Where it is set, as this container read it at its start (backup-target.ts); never a key. A config given without
  // reading the env files (tests) has it all from the environment.
  const source = backupTargetOrigin(backupTargetSources()) ?? 'environment'
  return {
    enabled: config.backups !== null,
    target: config.backups ? { url: config.SHADE_BACKUP_URL, endpoint: config.SHADE_BACKUP_S3_ENDPOINT || null, source } : null,
    rehearsalEnabled: Boolean(config.backups?.rehearsalDatabaseUrl),
    defaults: { cron: config.SHADE_BACKUP_CRON, keep: { daily: config.SHADE_BACKUP_KEEP_DAILY, weekly: config.SHADE_BACKUP_KEEP_WEEKLY, monthly: config.SHADE_BACKUP_KEEP_MONTHLY } }
  }
}

export const show = async (c: Ctx) => c.json(await getBackupOverview(c.var.ctx, environmentOf(c.var.runtime.config)))
export const update = async (c: Ctx) => c.json(await updateBackupSettings(c.var.ctx, await body(c, UpdateBackupSettingsInput), environmentOf(c.var.runtime.config)))
/** "Back up now": asks the worker for a backup (a queued job; this container has no worker). 202: it is asked for, not done. */
export const run = async (c: Ctx) => {
  const environment = environmentOf(c.var.runtime.config)
  await requestBackupNow(c.var.ctx, environment)
  return c.json(await getBackupOverview(c.var.ctx, environment), 202)
}

/** The good backups still in the bucket, which an admin may download (decision 0007 point 10; the download is `data.ts`'s). Without a backup target, 404. */
export const downloads = async (c: Ctx) => c.json(await listDownloadableBackups(c.var.ctx, restoreSourceFor(c.var.runtime.config)))

/**
 * The owner confirms that a copy of APP_SECRET and the backup key is kept apart from the server (decision 0004 point
 * 17): for the values this container runs with, which only a hash of reaches core. Admins, signed in themselves.
 */
export const confirmKeptCopy = async (c: Ctx) => {
  const { config } = c.var.runtime
  return c.json(await confirmKeptSecretsCopy(c.var.ctx, keptSecretsFingerprint({ APP_SECRET: config.APP_SECRET, SHADE_BACKUP_KEY: config.SHADE_BACKUP_KEY })))
}
