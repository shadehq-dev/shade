import * as z from 'zod'

/*
 * What a backup is (decision 0035): the manifest stored beside its parts, how long backups are kept and the status
 * the admin shows. Browser-safe: no Node imports.
 */

export const BACKUP_FORMAT = 1

/** Why a backup was taken: the schedule, a new image's migrations (0035 point 5) or an admin's own asking. */
export const BackupReason = z.enum(['schedule', 'migration', 'manual'])
export type BackupReason = z.infer<typeof BackupReason>

export const BackupPart = z.object({
  /** `database` (a `pg_dump` in custom format) or `media` (a tar of the local volume's uploads). */
  name: z.enum(['database', 'media']),
  /** The object's name inside the backup's folder. */
  object: z.string().min(1),
  /** Its size as stored (encrypted), and the SHA-256 of those bytes: checked before anything is decrypted. */
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/)
})

export const BackupManifest = z.object({
  format: z.literal(BACKUP_FORMAT),
  /** The folder's name: `backup-<UTC time>`. */
  id: z.string().regex(/^backup-\d{8}T\d{6}Z$/),
  reason: BackupReason,
  createdAt: z.iso.datetime(),
  shadeVersion: z.string(),
  postgresVersion: z.string(),
  /** The migrations applied when the backup was taken: core's tags, and each plugin's `created_at` stamps by its history table. */
  migrations: z.object({
    core: z.array(z.string()),
    plugins: z.record(z.string(), z.array(z.number()))
  }),
  /** The rows of every table in the snapshot the dump was taken from, so a restore can check it got them all. */
  tables: z.record(z.string(), z.number().int().min(0)),
  parts: z.array(BackupPart).min(1),
  media: z.object({ driver: z.enum(['local', 's3']) })
})
export type BackupManifest = z.infer<typeof BackupManifest>

/** How many backups are kept: the newest of each of the last days, weeks and months. */
export interface BackupKeep {
  daily: number
  weekly: number
  monthly: number
}
export const DEFAULT_BACKUP_KEEP: BackupKeep = { daily: 7, weekly: 4, monthly: 6 }

/** A backup older than this without a good one after it is a problem (decision 0035 point 8). */
export const BACKUP_STALE_HOURS = 26

/** The admin's view: when the last good backup and rehearsal were, and how the last of each ended. */
export interface BackupRunView {
  at: string
  outcome: 'ok' | 'failed'
  backupId: string | null
  bytes: number | null
  error: string | null
}
export interface BackupStatus {
  /** Whether this instance has a backup target at all (`SHADE_BACKUP_URL`). */
  enabled: boolean
  lastBackup: BackupRunView | null
  lastGoodBackupAt: string | null
  lastRehearsal: BackupRunView | null
  lastGoodRehearsalAt: string | null
}
