# Backups

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Updating and backups](https://docs.shadehq.dev/run/updating-and-backups) in the docs is made of in the code, and its tests. Decision 0035; step 1
of 3 is built (the restore, the rehearsal, the backup before migrations and the admin screen are next).

## Code

- Table: `shade/features/backups/server/backup-runs.sql.ts`, `backup_runs`: every backup (and, from step 2, restore rehearsal) the worker started, with
  its outcome, the backup's folder name, size, error and times.
- Engine: `server/backup.ts`, `runBackup(ctx, options)` (needs `settings.update`; the system runs it) and `applyRetention`. It is given a `BackupTarget`
  (the S3 client's `createS3Objects`, `features/media/server/files/s3-objects.ts`, fits), the key, the dump's and the media's streams and the migrations
  reader, and reads no environment. One snapshot (`pg_export_snapshot` in a read-only `repeatable read` transaction) serves the dump (`pg_dump --snapshot`),
  the row counts and the migrations. Parts and manifest go to `backup-<UTC time>/` in the target, the manifest last.
- Encryption: `server/crypto.ts`, `encryptStream` and `decryptStream` (AES-256-GCM in frames of 1 MiB, a key per part from `SHADE_BACKUP_KEY` by
  HKDF) and `parseBackupKey`. Node's `crypto` only.
- Retention: `server/keep.ts`, `backupsToKeep` (the newest of each of the last days, weeks and months, UTC) and the folder names (`backupIdAt`,
  `backupTime`).
- Schedules: `server/schedules.ts`, `backupSchedules`: `backups.run` (cron) and `backups.check` (every 10 minutes), built by the worker only when a target
  is set (`apps/api/src/bootstrap/backups.ts`, `backupSchedulesFor`, called from `backgroundSchedules` in `bootstrap/worker.ts`).
- Status and alert: `server/status.ts`, `getBackupStatus` (`errors.read`) and `checkBackups` (the `backups` alert rule, through `raiseAlert`, when no good
  backup is younger than 26 hours); the rule is registered in `server/alerts.ts`. API: `GET /api/health/backups`
  (`apps/api/src/http/controllers/health.ts`).
- Shared: `shared/backups.ts`: the manifest's schema (`BackupManifest`), `BackupKeep` with its defaults, the status types.
- Node parts and settings (in the API): `apps/api/src/bootstrap/backups.ts` (`streamOf` for `pg_dump` and `tar` as child processes, `pgEnvironment`,
  `appliedMigrations`, `backupOptionsFor`) and `SHADE_BACKUP_*` in `apps/api/src/config.ts`. The image carries `pg_dump` (`apps/api/Dockerfile`).
- Metrics: `shade_backup_runs_total`, `shade_backup_last_success_timestamp_seconds`, `shade_backup_last_bytes`, `shade_backup_last_duration_seconds`.
  Audit action: `backups.run`.

## Tests

- `shade/test/features/backups/server/crypto.test.ts`: round trips of every size and cut, ciphertext only, refusals (another key, a changed byte, a cut or
  reordered part, not a backup), the key's form.
- `shade/test/features/backups/server/keep.test.ts`: folder names, the 7 / 4 / 6 retention, fewer backups than periods.
- `shade/test/features/backups/server/backup.test.ts` (Postgres, a bucket in memory): the layout, the decrypted manifest and its hashes, the one snapshot
  (a row written during the dump is in neither), a failed dump (no manifest, the error scrubbed, the status, the alert after 26 hours, throttled), the
  alert with an old good backup, a run cut off, retention after a good backup only, unfinished folders.
- `apps/api/test/config.backups.test.ts`, `apps/api/test/bootstrap/backups.test.ts` (child streams, `PG*` variables, the schedules, the snapshot id
  check) and `backups.migrations.test.ts` (Postgres).
- The S3 client's multipart upload and listing: `shade/test/features/media/server/files/s3.test.ts`; by hand against a real bucket: `pnpm s3:check`.
- Not run: `pg_dump` against a real database and the image build (no client tools or Docker build in the run that made this).
