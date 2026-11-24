# Backups

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Updating and backups](https://docs.shadehq.dev/run/updating-and-backups) in the docs is made of in the code, and its tests. Decision 0003 point 9; all
three steps are built (backups, restore, the weekly rehearsal, the backup before migrations, the admin card, Back up now, media keys and the handover).

## Code

- Table: `shade/features/backups/server/backup-runs.sql.ts`, `backup_runs`: every backup and restore rehearsal the worker started, with
  its outcome, the backup's folder name, size, error and times.
- Engine: `server/backup.ts`, `runBackup(ctx, options)` (needs `settings.update`; the system runs it) and `applyRetention`. It is given a `BackupTarget`
  (the S3 client's `createS3Objects`, `features/media/server/files/s3-objects.ts`, fits), the key, the dump's and the media's streams and the migrations
  reader, and reads no environment. One snapshot (`pg_export_snapshot` in a read-only `repeatable read` transaction) serves the dump (`pg_dump --snapshot`),
  the row counts and the migrations. Parts and manifest go to `backup-<UTC time>/` in the target, the manifest last.
- Encryption: `server/crypto.ts`, `encryptStream` and `decryptStream` (AES-256-GCM in frames of 1 MiB, a key per part from `SHADE_BACKUP_KEY` by
  HKDF) and `parseBackupKey`. Node's `crypto` only.
- Retention: `server/keep.ts`, `backupsToKeep` (the newest of each of the last days, weeks and months, UTC) and the folder names (`backupIdAt`,
  `backupTime`).
- Schedules: `server/schedules.ts`, `backupSchedules`: `backups.run` (every 5 minutes it looks whether the cron, saved by an admin or from the environment, came due since the last
  backup began, `isBackupDue`), `backups.rehearse` (hourly look, one rehearsal a week, only with a scratch database) and `backups.check` (every 10 minutes), built by the worker only when a target
  is set (`apps/api/src/bootstrap/backups.ts`, `backupSchedulesFor`, called from `backgroundSchedules` in `bootstrap/worker.ts`).
- Status and alert: `server/status.ts`, `getBackupStatus` (`errors.read`; `readBackupStatus` without the check, for the System status page) and `checkBackups` (the `backups` alert rule, through `raiseAlert`, when no good
  backup is younger than 26 hours); the rule is registered in `server/alerts.ts`. API: `GET /api/health/backups`
  (`apps/api/src/http/controllers/health.ts`).
- Restore: `server/restore.ts`: `listBackups`, `readManifest`, `checkBackup`, `restoreBackup` (through sinks the caller gives), `verifyRestored` (migrations, rows, a sample of private
  files read back with their hashes; hashes by `features/files/server/hashes.ts`), `isDatabaseEmpty`, `emptyDatabase`, `erasuresSince`. The console command is `apps/api/src/console/restore.ts`
  (`list`, `check <backup>`, `restore <backup> [--replace]`). `--replace` refuses while a worker wrote its heartbeat in the last two minutes (`workerHeartbeatFresh`) and when Redis cannot be asked, unless `--worker-stopped`, and every restore
  leaves maintenance mode on in the restored database, as `system: restore` (`maintenanceAfterRestore`; decision 0002 point 16.5).
- Rehearsal: `server/rehearsal.ts`, `runRehearsal`: the newest backup restored into the operator's scratch database (`SHADE_BACKUP_REHEARSAL_DATABASE_URL`), verified, and the scratch database emptied;
  a scratch database that held something is refused and left alone, unless it carries the rehearsal's mark (an empty
  schema `shade_rehearsal`, made before restoring): then it is what a rehearsal cut off midway left, a copy of the
  instance's data, and it is emptied before this one. Until the next rehearsal runs, such a copy stays in the scratch
  database, out of reach of erasures and retention. Recorded in `backup_runs`, audited (`backups.rehearse`).
- Before migrations: `apps/api/src/bootstrap/backups.ts`, `upgradeBackupFor`, the kernel's `UpgradeBackup` port (`shade/kernel/upgrades`), asked by `bootstrap/start.ts` before core's migrations and by the plugin loader before the plugins', one backup per start on the admin container; no record in `backup_runs` (the table may be about to be migrated): the upgrade history's row names it instead (`taken()`, `upgrade_history.backup_id`).
- Settings: `server/settings.ts`: `getBackupOverview` (`errors.read`), `updateBackupSettings` (`settings.update`, audited on the target `backups`; the cron checked by `parseCron`), stored in its own one-row table `backup_settings` (`server/backup-settings.sql.ts`), saved under the `backup-settings` lock.
  API: `GET`/`PATCH /api/backups` (`apps/api/src/http/controllers/backups.ts`). Admin: `admin/components/BackupSettings.vue`, the card on Settings.
- Back up now: `server/manual.ts`: `requestBackupNow` (`settings.update`; refused with no target or while `isBackupBusy`; audited `backups.request`) writes the queue job `backups.manual`; the worker's job takes the lease `schedule:backups.run`, starts `runBackup` (reason `manual`, name `backup-<time>-manual`) and ends, the backup going on under the lease. `provideManualBackup` is set by `backupSchedules`. API: `POST /api/backups/run`.
- Media keys: with S3 media a third part, `media-keys.txt.enc` (`mediaKeys` in the manifest, `media.keys` its count), read in the snapshot by `mediaStorageKeys` (`features/media/server/keys.ts`). `restore` (console) lists the media bucket (read-only) and names the recorded keys it lacks: `readMediaKeys`, `missingMediaKeys` in `server/restore.ts`.
- Handover: `handover <folder> [--show-secrets]` in `apps/api/src/console/restore.ts`: the latest backup that opens, copied still encrypted and hash-checked, with a README; no secret printed without the flag.
- Download (decision 0003 point 10): `server/download.ts`: `listDownloadableBackups` and `backupDataProducer`, the kind `backup` of the one way a copy of the instance's data leaves it (the team's `server/take-data.ts`, which signs the admin in again, gives the ticket, holds the limits, audits `data.taken` and emails every admin). The producer checks that the backup is a good one in the bucket (NOT_FOUND `backups.errors.noBackup`, and `backups.errors.notSetUp` without a bucket), measures the `.tar` from the manifest and streams it from `shade/kernel/tar.ts` with every part checked; its email is `alerts.backup-downloaded`; `downloadReadme`. Action `backups.download`. API: `GET /api/backups/downloads` (`apps/api/src/http/controllers/backups.ts`), then `/api/instance/data/backup/…` with the options `{ id }` (`take-data.ts`). Admin: `admin/components/BackupDownloads.vue`, which opens the team's `TakeDataModal` with the backup's own wording. Restoring one: `restore --from <file>` and `check --from <file>`, reading the file through `apps/api/src/console/tar-source.ts`.
- Client programs run by shade-programs: not part of a backup (decision 0003 point 9, step 3): their volumes are the operator's to back up.
- Database user: `deploy/compose.yml` makes the role `shade` (no superuser, no CREATEDB) with an init script; `test/scripts/deploy-template.test.ts` holds it.
- Shared: `shared/backups.ts`: the manifest's schema (`BackupManifest`), `BackupKeep` with its defaults, the status types.
- Node parts and settings (in the API): `apps/api/src/bootstrap/backups.ts` (`streamOf` for `pg_dump` and `tar` as child processes, `pgDumpArgs` and `pgRestoreArgs`, `pgEnvironment`,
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
- `shade/test/features/backups/server/rehearsal.test.ts` (Postgres; the dump is every table's rows as JSON and the sink rebuilds a scratch database from it with the real migrations, `shade/test/testing/backups.ts`):
  listing, checking a changed, cut or missing part, restoring into sinks, what `verifyRestored` finds, the rehearsal passing, failing and refusing, emptying what a rehearsal cut off midway left, the alert for a failed rehearsal, `erasuresSince`.
- `shade/test/features/backups/server/settings.test.ts`: when a backup is due, the settings saved, audited and refused, the runs listed, `backups.run` and `backups.rehearse` over a clock.
- `shade/test/kernel/tar.test.ts`, `shade/test/features/backups/server/download.test.ts` (the kind `backup`: who may, the ticket for one backup, the stream checked; the shared steps in `shade/test/features/team/server/take-data.test.ts`), `apps/api/test/http/controllers/take-data.test.ts` (the routes, the form post and its headers), `e2e/tests/take-data.spec.ts` (the card and the dialog).
- `apps/api/test/console/restore.test.ts` (the command end to end: list, check, refusals, `--replace` with the name typed back, the erasures listed, exit code 2, `--from` a downloaded file), `apps/api/test/config.backups.test.ts`,
  `apps/api/test/bootstrap/backups.test.ts` (child streams in and out, `PG*` variables, the schedules, the snapshot id check), `backups.migrations.test.ts` and `backups.migrate.test.ts` (the backup before migrations: named, skipped, failing, plugins only, one per start).
- `shade/test/features/backups/server/manual.test.ts`: Back up now (the request, its refusals and audit, the job under the lease); `backup.test.ts` also covers the media keys part.
- `e2e/tests/backups.spec.ts`: the Backups card and Back up now (written, run by the reviewer).
- `apps/api/test/console/restore-drill.test.ts` (the restore drill, Postgres): a seeded instance on a database owned by a role made as the deployment template makes `shade` (no superuser, no CREATEDB), backed up by `runBackup` with the real `pg_dump` and the media volume's `tar`, restored by the restore command with the real `pg_restore` and `tar -x` into a new, empty database and media folder, then the API on what came back: the admin signs in, the instance is closed until they open it, the upload is served, the form's submission, the read token and the stored secret (with the same `APP_SECRET`) are there. `pg_dump` and `pg_restore` from the path, else from the test Postgres container (`docker exec`); skipped without either. The same drill with the official plugins, by hand: shade-workspace plans/restore-drill-2026-11-14.md.
- The S3 client's multipart upload and listing: `shade/test/features/media/server/files/s3.test.ts`; by hand against a real bucket: `pnpm s3:check`.
- Not run: the init script in a Postgres container, the image build, and `pnpm s3:check` against AWS, R2 and RustFS. `pg_dump` and `pg_restore` against a real database, as a non-superuser role, run in the restore drill.
