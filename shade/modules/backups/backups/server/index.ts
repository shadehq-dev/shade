// The backups part's front door for other parts' server code (decision 0003): scheduled, encrypted backups of the
// database and the local media to an S3 bucket, their restore and the weekly rehearsal (decision 0007 point 9).

import './alerts.ts'

export { applyRetention, runBackup, type BackupOptions, type BackupTarget } from './backup.ts'
export { backupSchedules, isBackupDue, BACKUPS_CHECK_EVERY_MS, BACKUPS_DUE_EVERY_MS, REHEARSAL_EVERY_MS, type BackupScheduleOptions } from './schedules.ts'
export { checkBackups, getBackupStatus, readBackupStatus, savedBackupStaleAfterMs } from './status.ts'
export { provideManualBackup, requestBackupNow } from './manual.ts'
export { getBackupOverview, readBackupSettings, recordBackupTargetChange, updateBackupSettings, type BackupEnvironment, type BackupTargetChange } from './settings.ts'
export { runRehearsal, type RehearsalOptions } from './rehearsal.ts'
export { confirmKeptSecretsCopy, readKeptSecretsCopy } from './kept-secrets.ts'
export { backupDataProducer, downloadReadme, listDownloadableBackups } from './download.ts'
export { checkBackup, emptyDatabase, erasuresSince, isDatabaseEmpty, listBackups, missingMediaKeys, readManifest, readMediaKeys, restoreBackup, verifyRestored, type ListedBackup, type RestoredChecks, type RestoreSinks, type RestoreSource } from './restore.ts'
export { decryptStream, encryptStream, parseBackupKey } from './crypto.ts'
// The private files' hashes for the manifest and the restore rehearsal: the files part registers them here (RS9f).
export { readFileHashes, registerFileHashes, sampleFileHashes, type FileHash, type FileHashes } from './file-hashes.ts'
