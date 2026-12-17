# Backups

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Updating and backups](https://docs.shadehq.dev/run/updating-and-backups) in the docs is made of in the code, and its tests. Decision 0007 point 9; all
three steps are built (backups, restore, the weekly rehearsal, the backup before migrations, the admin card, Back up now, media keys and the handover).

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the backups module’s action
  `backups.download` (`defineModulePermissions`), gathered in `shade/exports/permissions.ts`.
- Table: `shade/modules/backups/backups/server/backup-runs.sql.ts`, `backup_runs`: every backup and restore rehearsal the worker started, with
  its outcome, the backup's folder name, size, error and times.
- Engine: `server/backup.ts`, `runBackup(ctx, options)` (needs `settings.update`; the system runs it) and `applyRetention`. It is given a `BackupTarget`
  (the S3 client's `createS3Objects`, `modules/media/media/server/files/s3-objects.ts`, fits), the key, the dump's and the media's streams and the migrations
  reader, and reads no environment. One snapshot (`pg_export_snapshot` in a read-only `repeatable read` transaction) serves the dump (`pg_dump --snapshot`),
  the row counts and the migrations. Parts and manifest go to `backup-<UTC time>/` in the target, the manifest last.
- What one backup holds: a folder `backup-<UTC time>/` under the prefix (with `-from-<migration>` for a backup before
  core's migrations, `-modules` before only modules' ones, `-manual` for Back up now) holding `database.dump.enc` (a
  `pg_dump --format=custom`, so private files, kv and modules' tables come with it), `media.tar.enc` (the local volume's
  uploads, when the driver is local) or, with `STORAGE_DRIVER=s3`, `media-keys.txt.enc` (the keys the `media` table
  points at, every original and each variant, one a line), and `manifest.json.enc`, last, so a folder without one is
  unfinished. The manifest holds the format, id, reason (`schedule`, `migration`, `manual`), time, SHADE's and
  Postgres' versions, the migrations applied (core's and each module's), every table's row count, the number of media
  keys, up to 25 private files with the hash of what was stored, and each part's name, size and SHA-256 of the stored,
  encrypted bytes. The row counts, migrations and media keys are read in the dump's snapshot, so they match it exactly.
  The password goes to `pg_dump` in `PGPASSWORD`, never on a command line; `pg_dump` runs as a child process whose
  output streams through the encryption to the bucket (the worker holds two upload parts of 16 MiB and one frame of
  1 MiB), and a child that exits with an error makes the stream throw. The upload is SHADE's own S3 client, multipart
  with streamed reads (decision 0008 point 13). `APP_SECRET` and the environment are never in a backup; with S3 media
  the docs say to switch the bucket's versioning on.
- Encryption: `server/crypto.ts`, `encryptStream` and `decryptStream` (AES-256-GCM in frames of 1 MiB, a key per part from `SHADE_BACKUP_KEY` by
  HKDF) and `parseBackupKey`. Node's `crypto` only. Each part's header holds a random salt (HKDF-SHA-256 of
  `SHADE_BACKUP_KEY` and it); a frame's number is its nonce and a last-frame flag its additional data, so a frame moved
  or repeated and a part cut short fail. `SHADE_BACKUP_KEY` is 32 random bytes in base64; the docs say to keep it with
  `APP_SECRET`, out of the bucket.
- Retention: `server/keep.ts`, `backupsToKeep` (the newest of each of the last days, weeks and months, UTC) and the folder names (`backupIdAt`,
  `backupTime`). Weeks start on Monday; a backup past retention is deleted manifest first; unfinished folders a day old
  go too. The docs advise the bucket's object lock where the host offers it.
- Schedules: `server/schedules.ts`, `backupSchedules`: `backups.run` (every 5 minutes it looks whether the cron, saved by an admin or from the environment, came due since the last
  backup began, `isBackupDue`), `backups.rehearse` (hourly look, one rehearsal a week, only with a scratch database) and `backups.check` (every 10 minutes), built by the worker only when a target
  is set (`apps/api/src/bootstrap/backups.ts`, `backupSchedulesFor`, called from `backgroundSchedules` in `bootstrap/worker.ts`).
- Status and alert: `server/status.ts`, `getBackupStatus` (`errors.read`; `readBackupStatus` without the check, for the System status page) and `checkBackups` (the `backups` alert rule, through `raiseAlert`, when no good
  backup is younger than 26 hours, or than the gap between two runs of the saved cron plus two hours when that is longer); a failed backup is tried again an hour later; the rule is registered in `server/alerts.ts`. API: `GET /api/health/backups`
  (`apps/api/src/http/controllers/health.ts`). With no good backup yet, the alert counts 26 hours from the first attempt
  or the worker's start; a rehearsal that failed in the last 20 minutes raises it once. Emailed to the admins as the
  other rules are. A run still `running` after a day is marked failed by the next one. The Backups card shows the last
  backup and rehearsal, the last good ones and the last 20 runs. A failed run is in the error log, scrubbed.
- Restore: `server/restore.ts`: `listBackups`, `readManifest`, `checkBackup`, `restoreBackup` (through sinks the caller gives), `verifyRestored` (migrations, rows, a sample of private
  files read back with their hashes; hashes by `modules/files/files/server/hashes.ts`), `isDatabaseEmpty`, `emptyDatabase`, `erasuresSince`. The console command is `apps/api/src/console/restore.ts`
  (`list`, `check <backup>`, `restore <backup> [--replace]`). `--replace` refuses while a worker wrote its heartbeat in the last two minutes (`workerHeartbeatFresh`) and when Redis cannot be asked, unless `--worker-stopped`, and every restore
  leaves maintenance mode on in the restored database, as `system: restore` (`maintenanceAfterRestore`; decision 0004 point 14.5).
  Built to `console/restore.mjs`, run with the API's own settings and the API stopped. `--replace` asks for the host of
  `SHADE_API_URL` typed back and reads the erasures (`privacy.erase` in the audit log) the old database recorded after
  the backup before it empties it; into an empty database it cannot know them, and says to check the operator's own
  records. It restores with `pg_restore --no-owner --no-privileges --exit-on-error` and the uploads with `tar -x` when
  the backup holds media and the instance stores them locally, compares the result with the manifest (exit code 2 when
  it differs) and lists the erasures to redo. With S3 media it names the recorded keys the bucket's `media/` lacks (the
  first 50). The API then starts as usual and applies any newer migrations.
- Rehearsal: `server/rehearsal.ts`, `runRehearsal`: the newest backup restored into the operator's scratch database (`SHADE_BACKUP_REHEARSAL_DATABASE_URL`), verified, and the scratch database emptied;
  a scratch database that held something is refused and left alone, unless it carries the rehearsal's mark (an empty
  schema `shade_rehearsal`, made before restoring): then it is what a rehearsal cut off midway left, a copy of the
  instance's data, and it is emptied before this one. Until the next rehearsal runs, such a copy stays in the scratch
  database, out of reach of erasures and retention. Recorded in `backup_runs`, audited (`backups.rehearse`).
  The scratch database may not be the instance's own (host, port and name, refused at start). The deployment template
  ships `postgres-rehearsal`, a second small Postgres with its own volume, and sets the address for the worker.
- Before migrations: `apps/api/src/bootstrap/backups.ts`, `upgradeBackupFor`, the kernel's `UpgradeBackup` port (`shade/kernel/upgrades`), asked by `bootstrap/start.ts` before core's migrations and by the module loader before the modules', one backup per start on the admin container; no record in `backup_runs` (the table may be about to be migrated): the upgrade history's row names it instead (`taken()`, `upgrade_history.backup_id`).
  Taken when the image carries migrations the database lacks and the database holds some, or when only modules'
  migrations are pending and one of those modules already has some applied. If it fails, start-up throws with the
  reason and the migrations don't run, unless `SHADE_BACKUP_BEFORE_MIGRATE=false` (true by default where backups are set up).
- Kept copy: `server/kept-secrets.ts`: `confirmKeptSecretsCopy` (`settings.update`, signed in in person, never a token; audited on the target `kept-secrets`) stores the owner's confirmation that a copy of `APP_SECRET` and the backup key is kept apart from the server (decision 0004 point 17), as a hash of both the API gives, in the one-row table `backup_secrets_copy` (`server/secrets-copy.sql.ts`); `readKeptSecretsCopy` tells the status and the doctor whether it holds for the values now.
- Settings: `server/settings.ts`: `getBackupOverview` (`errors.read`), `updateBackupSettings` (`settings.update`, audited on the target `backups`; the cron checked by `parseCron`), stored in its own one-row table `backup_settings` (`server/backup-settings.sql.ts`), saved under the `backup-settings` lock.
  API: `GET`/`PATCH /api/backups` (`apps/api/src/http/controllers/backups.ts`). Admin: `admin/components/BackupSettings.vue`, the card on Settings.
  Until migration 0063 the settings were the `provider_settings` row `backups`.
- The environment (read only in `apps/api/src/config.ts`): `SHADE_BACKUP_URL` (`s3://bucket/prefix`, the target;
  backups are off without it), its keys in `SHADE_BACKUP_S3_*` (as the media driver's `STORAGE_S3_*`); in the
  deployment template these come from the backup secrets folder instead, where `node console/backup-target.mjs set`
  writes them (`apps/api/src/backup-target.ts`; a set variable wins), so the public container never holds them, and
  `recordBackupTargetChange` (`server/settings.ts`, `settings.update`) audits the change on the target `backup-target`
  with the bucket's address only, before the file is saved (a save that then fails is a second row with `failed`). `getBackupOverview` gives the card the address and where it is set (`target`).
  `SHADE_BACKUP_KEY`, `SHADE_BACKUP_TIME_ZONE` (else the site's time zone), and the defaults an admin may change,
  `SHADE_BACKUP_CRON` (daily at 03:00) and `SHADE_BACKUP_KEEP_*`. A key without a target, a target without the key or
  the bucket's keys, and a cron or time zone that is none are refused at start. The daily run is the system actor's, on
  the lease `schedule:backups.run`; several missed times make one backup.
- Back up now: `server/manual.ts`: `requestBackupNow` (`settings.update`; refused with no target or while `isBackupBusy`; audited `backups.request`) writes the queue job `backups.manual`; the worker's job takes the lease `schedule:backups.run`, starts `runBackup` (reason `manual`, name `backup-<time>-manual`) and ends, the backup going on under the lease. `provideManualBackup` is set by `backupSchedules`. API: `POST /api/backups/run` (202; 409 while a backup runs or one is already asked for). The job ends while the backup goes on, which takes longer than a try of the queue (55 seconds); a lease that is taken makes the job try again (30 seconds, doubling, five times).
- Media keys: with S3 media a third part, `media-keys.txt.enc` (`mediaKeys` in the manifest, `media.keys` its count), read in the snapshot by `mediaStorageKeys` (`modules/media/media/server/keys.ts`). `restore` (console) lists the media bucket (read-only) and names the recorded keys it lacks: `readMediaKeys`, `missingMediaKeys` in `server/restore.ts`.
- Handover: `handover <folder> [--show-secrets]` in `apps/api/src/console/restore.ts`: the latest backup that opens, copied still encrypted and hash-checked, with a README; no secret printed without the flag.
  Each part is checked against the manifest while it is written; a folder that is not empty is refused, and a failed
  copy removes what it wrote. It prints where the key is and says to hand `SHADE_BACKUP_KEY` and `APP_SECRET` over apart
  from the folder; `--show-secrets` prints them, and `APP_SECRET_PREVIOUS` when it is set, with a line saying it is for
  backups taken before the last rotation.
- Download (decision 0007 point 10): the `.tar` is SHADE's own writer, `shade/kernel/tar.ts` (ustar, with GNU's base-256 size for a part of 8 GiB or more, streamed, no dependency), uncompressed (the parts are encrypted): `README.md`, `<backup>/manifest.json.enc` and every part as stored, the layout of the console's handover. The form post `POST /api/instance/data/backup` answers with the exact `content-length`; a part that does not match its manifest ends the stream with an error and an error log entry. With backups not set up there is nothing to download and no action. `server/download.ts`: `listDownloadableBackups` and `backupDataProducer`, the kind `backup` of the one way a copy of the instance's data leaves it (the team's `server/take-data.ts`, which signs the admin in again, gives the ticket, holds the limits, audits `data.taken` and emails every admin). The producer checks that the backup is a good one in the bucket (NOT_FOUND `backups.errors.noBackup`, and `backups.errors.notSetUp` without a bucket), measures the `.tar` from the manifest and streams it from `shade/kernel/tar.ts` with every part checked; its email is `alerts.backup-downloaded`; `downloadReadme`. Action `backups.download`. API: `GET /api/backups/downloads` (`apps/api/src/http/controllers/backups.ts`), then `/api/instance/data/backup/…` with the options `{ id }` (`take-data.ts`). Admin: `admin/components/BackupDownloads.vue`, which opens the admin app's `TakeDataModal` with the backup's own wording. Restoring one: `restore --from <file>` and `check --from <file>`, reading the file through `apps/api/src/console/tar-source.ts`.
- Client programs run by shade-programs: not part of a backup (decision 0007 point 9, step 3): their volumes are the operator's to back up.
- Database roles (decision 0007 point 9): `deploy/compose.yml`'s init script makes three, from
  `databaseRolesSql` (`shade/kernel/db/roles.ts`; `test/scripts/deploy-template.test.ts` holds the copies to it), none
  a superuser or able to create databases or roles; the bootstrap superuser `postgres` is used only for it. `shade` owns
  the database (`CREATE DATABASE shade OWNER shade`): it may create `unaccent` (a trusted extension), migrate, run
  `pg_restore` and `drop schema public cascade`, and the restore (`DATABASE_OWNER_URL`) and the backup before migrations
  run as it. `shade_backup` (`BYPASSRLS`, every transaction read-only) runs the worker's `pg_dump` and the backup's
  snapshot (`DATABASE_BACKUP_URL`, `BackupOptions.reader`), so row-level security hides no row from a backup.
  `shade_app` runs SHADE and writes the backup's records. The owner's default privileges give the other two every table
  it makes, a restored one too (`pg_restore --no-owner --no-privileges` runs as the owner). A volume made before the
  roles is set up again; the docs say how.
- Shared: `shared/backups.ts`: the manifest's schema (`BackupManifest`), `BackupKeep`, the status types.
- Node parts and settings (in the API): `apps/api/src/bootstrap/backups.ts` (`streamOf` for `pg_dump` and `tar` as child processes, `pgDumpArgs` and `pgRestoreArgs`, `pgEnvironment`,
  `appliedMigrations`, `backupOptionsFor`) and `SHADE_BACKUP_*` in `apps/api/src/config.ts`. The image carries `pg_dump` (`apps/api/Dockerfile`):
  `postgresql-client-18` (build argument `POSTGRES_CLIENT_MAJOR`, the template's Postgres major version) from
  PostgreSQL's own apt repository, its key checked against the published fingerprint (Debian bookworm's own is 15, and
  `pg_dump` refuses a newer server).
- Metrics: `shade_backup_runs_total`, `shade_backup_last_success_timestamp_seconds`, `shade_backup_last_bytes`, `shade_backup_last_duration_seconds`.
  `shade_backup_rehearsals_total`, `shade_backup_last_rehearsal_success_timestamp_seconds`. Audit actions: `backups.run`, `backups.rehearse`.

## Tests

- `shade/test/modules/backups/backups/server/crypto.test.ts`: round trips of every size and cut, ciphertext only, refusals (another key, a changed byte, a cut or
  reordered part, not a backup), the key's form.
- `shade/test/modules/backups/backups/server/keep.test.ts`: folder names, the 7 / 4 / 6 retention, fewer backups than periods.
- `shade/test/modules/backups/backups/server/backup.test.ts` (Postgres, a bucket in memory): the layout, the decrypted manifest and its hashes, the one snapshot
  (a row written during the dump is in neither), a failed dump (no manifest, the error scrubbed, the status, the alert after 26 hours, throttled), the
  alert with an old good backup, a run cut off, retention after a good backup only, unfinished folders.
- `shade/test/modules/backups/backups/server/rehearsal.test.ts` (Postgres; the dump is every table's rows as JSON and the sink rebuilds a scratch database from it with the real migrations, `shade/test/testing/backups.ts`):
  listing, checking a changed, cut or missing part, restoring into sinks, what `verifyRestored` finds, the rehearsal passing, failing and refusing, emptying what a rehearsal cut off midway left, the alert for a failed rehearsal, `erasuresSince`.
- `shade/test/modules/backups/backups/server/kept-secrets.test.ts`: not confirmed until confirmed, audited once, no longer for other values; only an admin in person.
- `shade/test/modules/backups/backups/server/settings.test.ts`: when a backup is due, the settings saved, audited and refused, the runs listed, `backups.run` and `backups.rehearse` over a clock.
- `shade/test/kernel/tar.test.ts`, `shade/test/modules/backups/backups/server/download.test.ts` (the kind `backup`: who may, the ticket for one backup, the stream checked; the shared steps in `shade/test/modules/team/team/server/take-data.test.ts`), `apps/api/test/http/controllers/take-data.test.ts` (the routes, the form post and its headers), `e2e/tests/take-data.spec.ts` (the card and the dialog).
- `apps/api/test/console/restore.test.ts` (the command end to end: list, check, refusals, `--replace` with the name typed back, the erasures listed, exit code 2, `--from` a downloaded file), `apps/api/test/config.backups.test.ts`,
  `apps/api/test/bootstrap/backups.test.ts` (child streams in and out, `PG*` variables, the schedules, the snapshot id check), `backups.migrations.test.ts` and `backups.migrate.test.ts` (the backup before migrations: named, skipped, failing, modules only, one per start).
- `shade/test/modules/backups/backups/server/manual.test.ts`: Back up now (the request, its refusals and audit, the job under the lease); `backup.test.ts` also covers the media keys part.
- `e2e/tests/backups.spec.ts`: the Backups card and Back up now (written, run by the reviewer).
- `apps/api/test/console/restore-drill.test.ts` (the restore drill, Postgres): a seeded instance on a database with the deployment template's three roles, backed up as the backup role by `runBackup` with the real `pg_dump` and the media volume's `tar`, restored by the restore command with the real `pg_restore` and `tar -x` into a new, empty database and media folder, then the API on what came back: the admin signs in, the instance is closed until they open it, the upload is served, the form's submission, the read token and the stored secret (with the same `APP_SECRET`) are there. `pg_dump` and `pg_restore` from the path, else from the test Postgres container (`docker exec`); skipped without either. The same drill with the official modules, by hand: shade-workspace plans/restore-drill-2026-11-14.md.
- The S3 client's multipart upload and listing: `shade/test/modules/media/media/server/files/s3.test.ts`; by hand against a real bucket: `pnpm s3:check`.
- Not run: the init script in a Postgres container, the image build, and `pnpm s3:check` against AWS, R2 and RustFS. `pg_dump` and `pg_restore` against a real database, as the backup role and the owner, run in the restore drill.
