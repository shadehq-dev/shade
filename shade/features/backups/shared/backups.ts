import * as z from 'zod'

/*
 * What a backup is (decision 0003 point 9): the manifest stored beside its parts, how long backups are kept and the status
 * the admin shows. Browser-safe: no Node imports.
 */

export const BACKUP_FORMAT = 1

/** A backup's folder name: `backup-<UTC time>`, with a note after it for one taken before migrations (`-from-0038`: the last migration it held). */
export const BACKUP_ID = /^backup-\d{8}T\d{6}Z(-[a-z0-9-]{1,40})?$/

/** Why a backup was taken: the schedule, a new image's migrations (0003 point 9.5) or an admin's own asking. */
export const BackupReason = z.enum(['schedule', 'migration', 'manual'])
export type BackupReason = z.infer<typeof BackupReason>

export const BackupPart = z.object({
  /** `database` (a `pg_dump` in custom format), `media` (a tar of the local volume's uploads) or `mediaKeys` (the keys an S3 instance's media table pointed at, one a line). */
  name: z.enum(['database', 'media', 'mediaKeys']),
  /** The object's name inside the backup's folder. */
  object: z.string().min(1),
  /** Its size as stored (encrypted), and the SHA-256 of those bytes: checked before anything is decrypted. */
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/)
})

export const BackupManifest = z.object({
  format: z.literal(BACKUP_FORMAT),
  /** The folder's name: `backup-<UTC time>`. */
  id: z.string().regex(BACKUP_ID),
  reason: BackupReason,
  createdAt: z.iso.datetime(),
  shadeVersion: z.string(),
  postgresVersion: z.string(),
  /** The migrations applied when the backup was taken: core's tags, and each plugin's `created_at` stamps by its history table. */
  migrations: z.object({
    core: z.array(z.string()),
    plugins: z.record(z.string(), z.array(z.number()))
  }),
  /** A sample of the private files with the SHA-256 of what was stored, for a rehearsal to read back. */
  files: z.array(z.object({ plugin: z.string(), key: z.string(), size: z.number().int().min(0), sha256: z.string().regex(/^[0-9a-f]{64}$/) })),
  /** The rows of every table in the snapshot the dump was taken from, so a restore can check it got them all. */
  tables: z.record(z.string(), z.number().int().min(0)),
  parts: z.array(BackupPart).min(1),
  /** Where the media were; with S3 media, how many keys the `mediaKeys` part holds, so a restore can count them again. */
  media: z.object({ driver: z.enum(['local', 's3']), keys: z.number().int().min(0).optional() })
})
export type BackupManifest = z.infer<typeof BackupManifest>

/** How many backups are kept: the newest of each of the last days, weeks and months. */
export interface BackupKeep {
  daily: number
  weekly: number
  monthly: number
}
export const DEFAULT_BACKUP_KEEP: BackupKeep = { daily: 7, weekly: 4, monthly: 6 }

/** A backup older than this without a good one after it is a problem (decision 0003 point 9.8). */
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

/** The settings an admin can change (decision 0003 points 9.1 and 9.4); the environment's values are the defaults. */
export const BackupSettings = z.object({
  /** A five-field cron expression, in the site's time zone. */
  cron: z.string().trim().min(1).max(100),
  keep: z.object({
    daily: z.number().int().min(1).max(366),
    weekly: z.number().int().min(0).max(104),
    monthly: z.number().int().min(0).max(120)
  })
})
export type BackupSettings = z.infer<typeof BackupSettings>
export const UpdateBackupSettingsInput = BackupSettings
export type UpdateBackupSettingsInput = z.input<typeof UpdateBackupSettingsInput>

/** One run in the history the admin shows. */
export interface BackupRunRow {
  id: string
  kind: 'backup' | 'rehearsal'
  outcome: 'running' | 'ok' | 'failed'
  backupId: string | null
  bytes: number | null
  error: string | null
  startedAt: string
  finishedAt: string | null
}

/** What the admin's Backups card shows. */
export interface BackupOverview {
  status: BackupStatus
  /** A backup is running or asked for and not begun yet: "Back up now" waits. */
  busy: boolean
  /** Whether the weekly restore rehearsal has a scratch database. */
  rehearsalEnabled: boolean
  settings: BackupSettings
  /** Where the settings start from (the environment). */
  defaults: BackupSettings
  runs: BackupRunRow[]
}

/** The admin's own second factors and whether email is set up, for the download dialog (decision 0003 point 10). */
export interface BackupDownloadFactors {
  twoFactor: boolean
  passkey: boolean
  email: boolean
}

/** A good backup still in the bucket, which an admin may download (decision 0003 point 10). */
export interface DownloadableBackup {
  id: string
  createdAt: string
  reason: BackupReason
  /** The size of the download: the `.tar` of the manifest, the parts and the README. */
  bytes: number
}

/** `POST /api/backups/:id/download/confirm`: signing in again with the password and a second factor. */
export const ConfirmBackupDownloadInput = z.strictObject({
  password: z.string().min(1).max(256),
  /** A TOTP or backup code. */
  code: z.string().trim().min(1).max(40).optional(),
  /** A passkey assertion (WebAuthn), as the browser gives it. */
  passkey: z.record(z.string(), z.unknown()).optional()
}).refine(input => (input.code === undefined) !== (input.passkey === undefined), { message: 'Give a two-factor code or a passkey, not both and never neither', params: { key: 'common.errors.codeOrPasskey' }, path: ['code'] })
export type ConfirmBackupDownloadInput = z.infer<typeof ConfirmBackupDownloadInput>

/** `POST /api/backups/:id/download`: the ticket the confirmation gave (a form field, so the browser saves the file itself). */
export const BackupDownloadInput = z.strictObject({ ticket: z.string().min(1).max(200) })
export type BackupDownloadInput = z.infer<typeof BackupDownloadInput>
