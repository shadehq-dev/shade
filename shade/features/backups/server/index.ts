// The backups part's front door for other parts' server code (decision 0004): scheduled, encrypted backups of the
// database and the local media to an S3 bucket, their restore and the weekly rehearsal (decision 0003 point 9).

import './alerts.ts'

export { applyRetention, runBackup, type BackupOptions, type BackupTarget } from './backup.ts'
export { backupSchedules, isBackupDue, BACKUPS_CHECK_EVERY_MS, BACKUPS_DUE_EVERY_MS, REHEARSAL_EVERY_MS, type BackupScheduleOptions } from './schedules.ts'
export { checkBackups, getBackupStatus } from './status.ts'
export { provideManualBackup, requestBackupNow } from './manual.ts'
export { getBackupOverview, readBackupSettings, updateBackupSettings, type BackupEnvironment } from './settings.ts'
export { runRehearsal, type RehearsalOptions } from './rehearsal.ts'
export { backupDownloadFactors, backupDownloadPasskeyOptions, confirmBackupDownload, downloadReadme, listDownloadableBackups, startBackupDownload, BACKUP_DOWNLOADS_PER_DAY, BACKUP_DOWNLOAD_TICKET_TTL_MS, type BackupDownload, type DownloadIdentity } from './download.ts'
export { checkBackup, emptyDatabase, erasuresSince, isDatabaseEmpty, listBackups, missingMediaKeys, readManifest, readMediaKeys, restoreBackup, verifyRestored, type ListedBackup, type RestoredChecks, type RestoreSinks, type RestoreSource } from './restore.ts'
export { decryptStream, encryptStream, parseBackupKey } from './crypto.ts'
export { backupIdAt, backupsToKeep, backupTime } from './keep.ts'
