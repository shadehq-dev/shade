# 0035 — Backups with a tested restore

**Status: Accepted** (11 November 2026; proposed 9 November 2026). Built, all three steps (11 November 2026). Dimitri answered its questions on 11 November 2026. Builds on [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
(points 1 and 5: Postgres holds every record, Redis nothing that can't be rebuilt), [0002](0002-an-instance-anywhere-docker-runs.md)
(point 6, a backup before migrations; point 9, side containers), [0001](0001-what-shade-is.md) (point 7, a client can
always leave) and [0018](0018-privacy-and-the-european-market.md) (points 3 and 4, personal data and retention). Once
accepted, it amends [0002](0002-an-instance-anywhere-docker-runs.md) (point 6 and the deploy template),
[0018](0018-privacy-and-the-european-market.md) (point 4, backups and erasure) and
[0019](0019-errors-alerts-and-security-testing.md) (point 7, a backup alert rule) in the pull requests that build it.
Built in three steps, all built: 1 (the backup engine, with multipart upload in the S3 client of [0037](0037-our-own-s3-client.md)), 2 (restore, rehearsal, the backup before migrations and the admin card) and 3 (media keys, Back up now, side containers, handing a client the latest backup, a database user that is no superuser; see *As built*). Only the runs by hand of `pnpm s3:check` remain, for Dimitri.

## Context
SHADE takes no backups of an instance today. The docs tell the operator what to keep and how (shade-docs:
`content/2.run/5.updating-and-backups.md`): the database, `APP_SECRET`, and the data volume (`/app/data`: uploaded
media with `STORAGE_DRIVER=local`, and the server packages), through Coolify's scheduled Postgres backups or `pg_dump`
on a server of one's own; Redis needs none. Restoring is four manual steps.

What a backup must hold:
- **Postgres** holds every record: content, versions, accounts, settings, the audit log, plugins' tables and kv
  (`plugin_kv`), and private files, kept as `bytea` in the files table (`shade/features/files/server/files.sql.ts`,
  [0010](0010-services-shade-gives-plugins.md) point 21). A plugin's data saved when it is turned off is in Postgres
  too (`plugin_backups`, `shade/features/plugin-manager/server/plugins.sql.ts`).
- **Media**: on the local volume by default (the deploy template sets `STORAGE_DRIVER: local`, `deploy/compose.yml`), or
  in an S3 bucket (`STORAGE_DRIVER=s3`, `apps/api/src/config.ts`), which [0002](0002-an-instance-anywhere-docker-runs.md)
  point 13 requires once an instance runs more than one container.
- **Redis** holds only work in flight; losing it loses no record
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 5: leases expire, queues are fed again from
  the outbox, caches rebuild, rate-limit counters start from zero). It needs no backup, and the template runs it
  without persistence.
- **`APP_SECRET`** encrypts stored secrets; it is configuration and belongs apart from the backup.

[0002](0002-an-instance-anywhere-docker-runs.md) point 6 says a backup is taken before migrations run; nothing does
that yet, and the image has no `pg_dump` (`apps/api/Dockerfile` installs only `ca-certificates` on the Node base). A
backup nobody has restored is a hope: no instance has had its restore tried.

## Decision
1. **Built-in backups, off until the operator gives a target.** With `SHADE_BACKUP_URL` set (an S3-compatible bucket
   and prefix, its keys beside it, as the media driver's `STORAGE_S3_*` settings are), a core schedule on the worker,
   `backups.run`, takes a backup daily (cron, 03:00 in the site's time zone by default, settable), as the system actor
   ([0027](0027-a-system-actor.md)), once per instance on a Redis lease. The upload uses the S3 client SHADE already
   has (`@aws-sdk/client-s3`, `shade/package.json`).
2. **What one backup holds**: a `pg_dump` of the database in its custom format (so private files, kv and plugins'
   tables come with it), the local media volume's uploads as a tar when `STORAGE_DRIVER=local`, and a manifest: when,
   SHADE's version, the applied migrations (core's and each plugin's), the row count of each table and a SHA-256 of
   each part. With S3 media the bucket is the client's; the docs say to switch on its versioning, and the backup
   records the media keys it referred to. `APP_SECRET` and the environment are never in it.
3. **Encrypted before it leaves.** Each part is encrypted in the API's process (AES-256-GCM, Node's `crypto`, streamed)
   with a key of its own, `SHADE_BACKUP_KEY`, not `APP_SECRET`, so one leaked secret opens only one of the two. The
   docs say to keep the key with `APP_SECRET`, out of the bucket.
4. **Retention**, settable: 7 daily, 4 weekly and 6 monthly backups; older objects are deleted by the schedule after
   a newer good one exists. The docs advise the bucket's object lock where the host offers it, so a stolen key can't
   delete them.
5. **One before every migration.** The admin role takes a backup before applying a new image's migrations
   ([0002](0002-an-instance-anywhere-docker-runs.md) point 6), named with the version it came from; if it fails, the
   migration doesn't run and the container stops with the reason, unless the operator set
   `SHADE_BACKUP_BEFORE_MIGRATE=false`.
6. **A restore command** in the API's console (`apps/api/src/console/restore.ts`, beside `create-admin.ts`): it lists the backups, checks a
   chosen one's hashes and manifest, refuses a database that isn't empty (unless `--replace`, which asks for the
   instance's name typed back), restores the database and the media, and then the API starts as usual and applies any
   newer migrations. Afterwards it lists the erasures (`privacy.erase` in the audit log) made after the backup was
   taken, so an admin does them again: a restore must not bring back a person who asked to be forgotten.
   *Amended by [0040](0040-downloading-a-backup-from-the-admin.md) point 7 (11 November 2026):* `check` and `restore` also read a
   downloaded backup (`--from <file>`), with only `SHADE_BACKUP_KEY` and none of the bucket's settings.
   *Amended by [0041](0041-maintenance-mode.md) point 5 (11 November 2026):* `--replace` refuses while a worker heartbeat younger than two
   minutes is in Redis, and every restore leaves maintenance mode on in the restored database, so the instance starts closed until an admin
   has redone the erasures and switches it off.
7. **A restore rehearsal every week.** The worker restores the latest backup into a scratch database
   (`SHADE_BACKUP_REHEARSAL_DATABASE_URL`: an empty database the operator provides, on the same Postgres server or
   another) and checks it: the manifest's hashes, the migrations it lists, each table's row count, that a sample of
   private files reads back with its stored hash. Then the scratch database is emptied. Nothing in it is served.
8. **Shown in health and alerted.** The admin shows, beside the background work's status (`GET /api/health/worker`), when the last good backup and the last good
   rehearsal were. A `backups` alert rule ([0019](0019-errors-alerts-and-security-testing.md) point 7) fires when no
   good backup is younger than 26 hours, or a rehearsal fails, and is emailed to the admins as the other rules are.
9. **The operator's own backups stay supported.** Coolify's scheduled Postgres backups or `pg_dump` remain a choice,
   in the docs as now; the built-in one is a second line, or the only one for a server without a host's backups. A
   client leaving ([0001](0001-what-shade-is.md) point 7) can be handed the latest backup and its key.
   *Amended by [0040](0040-downloading-a-backup-from-the-admin.md) (11 November 2026):* a client's admins can also download any good
   backup themselves, still encrypted, after signing in again; the operator still hands over the key.

## Rejected alternatives
- **Only documenting it, as today**: works when the operator remembers; nothing says when it stopped working or
  whether a backup restores.
- **Backups to the same server's disk**: a lost server loses them too.
- **Encrypting with `APP_SECRET`**: one leaked value would open both the backups and every stored secret.
- **Backing up Redis**: it holds nothing that can't be rebuilt
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 5); restoring stale leases and counters
  would do harm.
- **Point-in-time recovery (WAL archiving)**: minutes instead of a day of loss, but it needs Postgres configured for
  it, which a hosted Postgres resource may not allow; possible later for a client who needs it.
- **Copying S3 media into the backup**: doubles the storage for media that rarely change; the bucket's versioning
  keeps them.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A backup read by whoever gets the bucket (it holds personal data) | Encrypted before upload with a key that never goes to the bucket; the bucket the client's own, in the EU | to be built |
| A stolen bucket key deleting the backups | Object lock advised; the alert when no good backup is younger than 26 hours | to be built |
| A restore over a live database by mistake | Refused unless empty; `--replace` asks for the instance's name typed back | to be built |
| A tampered backup restored | SHA-256 of each part in the manifest, checked before restore; AES-GCM refuses altered data | to be built |
| A restore bringing back erased personal data | Erasures after the backup listed for an admin to redo; backups expire by retention | to be built |
| The rehearsal reaching the live database | Its own address; refused when it equals `DATABASE_URL` or holds tables | to be built |

## Consequences
- An instance can show it is recoverable, and a client leaving can be handed a backup that is known to restore.
- The image grows by the PostgreSQL client tools (`pg_dump`, `pg_restore`, a few MB), matched to the Postgres major
  version the template runs (16), if point 1 runs inside SHADE (see the open question).
- The settings, the docs (*Updating and backups*), the deploy template and the alert rules grow.
- About four days of work with tests: backup and upload, retention, restore command, rehearsal and health.

## Answered (11 November 2026)
- Inside SHADE (option a): a schedule on the worker. `pg_dump` runs as a child process whose output streams through
  the encryption to the target, so the worker's memory never holds the dump.
- The PostgreSQL client (Debian's `postgresql-client`, matched to the database's major version) goes into the image.
- Defaults as proposed: daily at 03:00; 7 daily, 4 weekly and 6 monthly kept; the rehearsal weekly.
- The scratch database is the operator's: the deploy template ships a small second Postgres for rehearsals, and
  SHADE's database user gets no `CREATEDB`.

## As built (11 November 2026, step 1 of 3)

The three steps, by the points above:

1. **Built: the backup engine** (points 1 to 4 and 8, without the rehearsal half of 8). Multipart upload and listing in the S3 client, the schedule on the
   worker, `pg_dump` and a tar streamed through encryption to the bucket, a manifest, retention, the `backups` alert, health and metrics, the image's
   `pg_dump`, the settings and the operator's docs.
2. **Built (step 2 below): restore and rehearsal** (points 5, 6 and 7). The console's restore command (`apps/api/src/console/restore.ts`: list, check hashes and
   manifest, refuse a database that is not empty unless `--replace`, restore the database and the media, list the erasures made after the backup); the
   weekly rehearsal into the operator's scratch database (`SHADE_BACKUP_REHEARSAL_DATABASE_URL`: the manifest's hashes, migrations and row counts, a
   sample of private files read back; the scratch database emptied), with the deploy template's second Postgres and no `CREATEDB` for SHADE's user;
   the backup before migrations (`SHADE_BACKUP_BEFORE_MIGRATE`, named with the version it came from, the container stopping with the reason when it
   fails); the rehearsal half of the `backups` alert; the admin screen (the last good backup and rehearsal, a Back up now button, the retention
   and schedule as settings).
3. **Next: what remains** (the list under step 2 is the current one): the media keys an S3 instance's backup refers to (point 2), the operator's restore procedure rewritten around the
   command, side containers ([0002](0002-an-instance-anywhere-docker-runs.md) point 9), handing a client who leaves the latest backup and its key
   (point 9), and the runs by hand against AWS S3, R2 and RustFS of `pnpm s3:check` (which now also checks multipart).

What step 1 is:

- **Where**: a core feature, `shade/features/backups` (layer management, needs `audit` and `errors`; table `backup_runs`, migration 0038: another
  branch may have taken the number, renumbered at merge), with the Node parts (`pg_dump` and `tar` as child processes, the settings, the migrations read
  from the journal) in `apps/api/src/bootstrap/backups.ts`. The engine reads no environment and starts no process: it is given a target, a key and the
  streams.
- **Schedule**: `backups.run` on the kernel's scheduler, at `SHADE_BACKUP_CRON` (default `0 3 * * *`) in `SHADE_BACKUP_TIME_ZONE` or the site's, one
  run per due time on a Redis lease; and `backups.check`, every 10 minutes. Both exist only where `SHADE_BACKUP_URL` is set, and work on the API's own
  pool, not on the scheduler's transaction. `SHADE_BACKUP_*` are read only in `apps/api/src/config.ts`.
- **One snapshot**: the run opens a read-only transaction in `repeatable read`, exports its snapshot (`pg_export_snapshot`) and runs
  `pg_dump --format=custom --snapshot=<id>` joined to it. The row counts and the migrations of the manifest are read in the same transaction, so a
  restore's counts will match exactly while the instance keeps working. The password goes to `pg_dump` in `PGPASSWORD`, never on a command line.
- **Parts and stream**: `database.dump.enc`, `media.tar.enc` (a `tar -c` of the local volume, when the driver is local and the folder exists) and
  `manifest.json.enc`, in a folder `backup-<UTC time>/` under the prefix. The manifest goes last: a folder without one is unfinished. A child that
  exits with an error after writing some makes the stream throw, so a half dump is never stored as good. Memory: two upload parts (16 MiB each) and
  one frame of 1 MiB.
- **Encryption** (`features/backups/server/crypto.ts`, Node's `crypto` only, no dependency): AES-256-GCM in frames of 1 MiB under a key per part
  (HKDF-SHA-256 of `SHADE_BACKUP_KEY` and a random salt in the part's header). Each frame is authenticated alone, so restore can refuse a changed frame
  before using any of its bytes; a frame's number is its nonce and a last-frame flag its additional data, so a frame moved or repeated, and a part cut
  short, fail. The manifest is encrypted too. The key is 32 random bytes in base64.
- **Manifest**: format, id, reason (`schedule`, `migration`, `manual`), time, SHADE's version, Postgres' version, the migrations applied (core's tags,
  and each plugin's history stamps), every table's row count, and each part's name, size and SHA-256 **of the stored (encrypted) bytes**, so damage is
  found before anything is decrypted.
- **Retention**: after a good backup, the newest of each of the last 7 days, 4 weeks and 6 months (UTC, weeks from Monday; `SHADE_BACKUP_KEEP_*`)
  stay; the others are deleted, the manifest first. Unfinished folders a day old go too. A failed run deletes nothing.
- **Health and alert**: `backup_runs` records each run (a run still `running` after a day is marked failed by the next one). `GET /api/health/backups`
  (`errors.read`) answers the last backup, the last good one, and the same for rehearsals. The `backups` alert rule (`ALERT_RULES`, raised by
  `backups.check` through `raiseAlert`: throttled, audited and emailed like the others) fires when no good backup is younger than 26 hours; with none
  yet, 26 hours after the first attempt or the worker's start. A failed run is also in the error log, with its reason, scrubbed.
- **Metrics** (the registry of 0033): `shade_backup_runs_total{outcome}`, `shade_backup_last_success_timestamp_seconds`, `shade_backup_last_bytes` and
  `shade_backup_last_duration_seconds`; logs through the kernel's logger; the audit action `backups.run`.
- **Image**: `postgresql-client-18` (build argument `POSTGRES_CLIENT_MAJOR`) from PostgreSQL's own apt repository, its key checked against the
  published fingerprint, `curl` and `gnupg` removed again. **A change from the answer above**: Debian's own `postgresql-client` on bookworm is
  version 15, and `pg_dump` refuses a server of a newer version (the template runs 18), so "matched to the database's major version" needs that
  repository. **Not run**: no Docker build was made and no `pg_dump` was on the machine that built this; the engine is tested with an injected dump
  and an injected stream, and the snapshot join against the real test database. The Dockerfile and a real dump of a real database are for the first
  build to show.
- **Settings** (read by the worker): `SHADE_BACKUP_URL` (`s3://bucket/prefix`), `SHADE_BACKUP_KEY`, `SHADE_BACKUP_S3_REGION`, `_ENDPOINT`,
  `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_FORCE_PATH_STYLE`, `SHADE_BACKUP_CRON`, `SHADE_BACKUP_TIME_ZONE`, `SHADE_BACKUP_KEEP_DAILY`, `_WEEKLY`,
  `_MONTHLY` and `SHADE_BACKUP_PG_DUMP`. A key without a target, a target without the key or the bucket's keys, a cron or time zone that is none:
  refused at start. The retention and the cron are environment settings for now; the admin screen of step 2 makes them settable there ("settable" in
  point 1 and 4).
- **Tests**: `shade/test/features/backups/server/{crypto,keep,backup}.test.ts` (round trips and refusals; which backups stay; the engine on Postgres
  with a bucket in memory: layout, decrypted manifest, hashes, the snapshot, a failed dump, retention, status and alert),
  `apps/api/test/config.backups.test.ts`, `apps/api/test/bootstrap/backups.test.ts` and `backups.migrations.test.ts`, and the access sweep's line for
  `GET /api/health/backups`. Of the threat model, the first and fourth rows (encrypted before upload; a tampered backup refused by the frames and,
  at restore, the hashes) have their tests in the encryption's; the rest wait for steps 2 and 3.

## As built (11 November 2026, step 2 of 3)

Points 5, 6 and 7, the rehearsal half of point 8 and the admin screen. No new table, so no migration: `backup_runs` already had the `rehearsal` kind.

- **Restore** (`shade/features/backups/server/restore.ts`, in core, with the sinks given by the API): `listBackups`, `readManifest`, `checkBackup` (every part's
  size and SHA-256 against the manifest, and every encrypted frame, so a changed byte is found as "does not match its manifest"), `restoreBackup` (the check
  first, unless the caller did it; then each part decrypted into its sink, and its hash checked again at the end, so a part that changed between the two reads
  is found), `verifyRestored` (the migrations the manifest lists, every table's rows and no table it does not list, and each sampled private file read back
  with the SHA-256 it had), `isDatabaseEmpty` and `emptyDatabase`, and `erasuresSince`. The manifest now carries `files`: up to 25 private files with the hash of what was stored
  (hashed by Postgres, `features/files/server/hashes.ts`), which is what "a sample of private files reads back with its stored hash" needs: the files table
  keeps no hash. A backup's folder may now end in a note (`-from-0038`).
- **The console command** (`apps/api/src/console/restore.ts`, built to `console/restore.mjs`; `pnpm --filter @shadestack/api restore` in a checkout): `list`,
  `check <backup>` and `restore <backup> [--replace]`, with the API's own settings, the API stopped. It refuses a database that is not empty. `--replace` checks
  the backup first (a bad one never costs the database), asks for the instance's address (the host of `SHADE_API_URL`) typed back, reads the erasures
  (`privacy.erase`) the old database recorded after the backup, empties it (`drop schema … cascade`, then an empty `public`), restores with `pg_restore --no-owner
  --no-privileges --exit-on-error` reading the decrypted stream on its input, restores the uploads with `tar -x` when the backup holds media and the instance stores them
  locally, compares the result with the manifest (exit code 2 when it differs), and lists the erasures to do again. Into an empty database it cannot know
  which erasures came after the backup, and says to check the operator's own records. S3 media are not part of a backup (the bucket is the client's).
- **Rehearsal** (`server/rehearsal.ts`, `runRehearsal`, the schedule `backups.rehearse`, hourly look, one a week): the newest backup that opens is checked through, restored into the
  scratch database with `pg_restore`, verified with `verifyRestored`, and the scratch database emptied again, whatever the outcome. It is recorded in
  `backup_runs` (kind `rehearsal`), audited (`backups.rehearse`) and counted (`shade_backup_rehearsals_total`, `shade_backup_last_rehearsal_success_timestamp_seconds`). It runs only
  where `SHADE_BACKUP_REHEARSAL_DATABASE_URL` is set; the address may not be the instance's own database (host, port and name, refused at start), and a scratch database
  that holds anything when the rehearsal begins is refused and left as it was (SHADE empties only what it filled). The deployment template ships `postgres-rehearsal`
  (a second small Postgres, its own volume; password `REHEARSAL_POSTGRES_PASSWORD` or the instance's) and sets the address for the worker. **SHADE's own database user is
  the image's bootstrap user of the first Postgres, a superuser (unchanged); the scratch database is on a server of its own, so it needs no `CREATEDB` there either.** Moving the first Postgres
  to a user without superuser rights is a change of the template that this step leaves alone.
- **Backup before migrations** (point 5; `apps/api/src/bootstrap/backups.ts`, `backupBeforeMigrating`, called from `bootstrap/start.ts` before `runMigrations` on the admin
  container): taken when the image carries migrations the database lacks and the database holds some, named `backup-<time>-from-<last migration number>`,
  reason `migration`. It keeps no record in `backup_runs` and no audit entry: those tables may be among the migrations about to run. When it fails, start-up throws
  ("The backup before the migrations failed, so they were not applied: … Fix the backup target, or set SHADE_BACKUP_BEFORE_MIGRATE=false"), so the container stops with the reason.
  `SHADE_BACKUP_BEFORE_MIGRATE` is true by default where backups are set up. The template gives the admin the `SHADE_BACKUP_*` settings too.
- **Settable** (points 1 and 4): an admin saves the cron and how many are kept in the Backups card (`PATCH /api/backups`, `settings.update`, audited; stored in `provider_settings` under `backups`).
  The environment's values are the defaults. For the cron to be changeable, `backups.run` is no longer a cron schedule: every 5 minutes it looks whether the cron's time came since the last
  backup began (or since the worker started), in `SHADE_BACKUP_TIME_ZONE` or the site's time zone, and takes one then, with the retention saved at that moment; several missed
  times make one backup.
- **Alert** (point 8): `backups.check` also raises the `backups` alert for a rehearsal that failed within the last 20 minutes (once per failure, not for the week until the next).
- **Admin**: the Backups card on Settings (`features/backups/admin/components/BackupSettings.vue`, texts in `admin/locales/{en,nl}.json`, `GET /api/backups`): when the last good backup and rehearsal
  were, how the last of each ended, the last 20 runs, and the form. There is no "Back up now": the admin container has no worker and a run on demand needs the queue; a next step if wanted.
- **S3 client** (0037): `getStream` for reading a part without holding it; a request may set its own time limit (a part of an upload 5 minutes, a stream being read 6 hours; the
  30 seconds of the other requests stay).
- **Tests**: `shade/test/features/backups/server/{rehearsal,settings}.test.ts` (real Postgres; a bucket in memory and a dump of every table's rows as JSON that a sink rebuilds
  with the real migrations, since the machine had no `pg_dump`, `pg_restore` or Docker build), `apps/api/test/console/restore.test.ts`, `bootstrap/backups.migrate.test.ts`, `pipeInto` and the rehearsal settings
  in `bootstrap/backups.test.ts` and `config.backups.test.ts`, the deployment template's test, and the Playwright spec `e2e/tests/backups.spec.ts`.
  Of the threat model: a tampered backup, a restore over a live database, a restore bringing back erased data (the erasures are listed) and the rehearsal reaching the live database
  each have tests; the last by the configuration's refusal and the scratch database's emptiness check. **Not run**: `pg_dump`/`pg_restore` against a real database and the Dockerfile.

The three steps, as they stand:

1. **Built**: the backup engine (above, step 1).
2. **Built**: restore, rehearsal, the backup before migrations and the admin card (this section).
3. **Built (step 3, below)**: the media keys an S3 instance's backup refers to (point 2); a button to back up now; side containers ([0002](0002-an-instance-anywhere-docker-runs.md) point 9); handing a client who leaves the latest backup and its key (point 9) as one command; moving the instance's own database user off superuser; and the runs by hand against AWS S3, R2 and RustFS of `pnpm s3:check`.

## As built (11 November 2026, step 3 of 3)

The last step: the media keys (point 2), a Back up now button, side containers (0002 point 9), handing a client the latest backup (point 9) and a database user that is no superuser. No new table and no migration.

- **Media keys** (point 2). With `STORAGE_DRIVER=s3` a backup has a third part, `media-keys.txt.enc` (part name `mediaKeys`): the keys the `media` table points at, every original and each variant, one a line, read in the backup's snapshot (`mediaStorageKeys`, `shade/features/media/server/keys.ts`, paged by key) and encrypted and hashed like the other parts, with its entry in the manifest. The manifest's `media` also holds `keys`, how many there are. `checkBackup` and so the rehearsal read the part through with the others; `verifyRestored` counts the keys of the restored tables against `media.keys`. The `files` table needs no keys: private files are `bytea` in Postgres and come with the dump, so the keys are the media table's alone. `restore` (console) decrypts the part and lists the media bucket under `media/` through the S3 client (`createS3Objects().list`, one listing, read-only), then names the recorded keys the bucket lacks (`missingMediaKeys`; the first 50). It never writes or deletes in the bucket. With local media on the instance it only says how many keys were recorded.
- **Back up now** (`features/backups/server/manual.ts`, `POST /api/backups/run`, `settings.update`, 202). `requestBackupNow` refuses where there is no target (`backups.errors.notSetUp`) and while a backup runs or one is already asked for (`backups.errors.busy`, 409; a `running` row in `backup_runs`, or an unfinished job under the key `manual`), writes the job `backups.manual` in the queue's outbox and audits `backups.request` by the admin. The worker's job takes the lease `schedule:backups.run`, the one the scheduled run holds, and starts `runBackup` with reason `manual`, as the system actor, with the retention saved at that moment, then ends: a queue's try is cut off at 55 seconds and a backup takes longer, so the job holds the lease for the backup, which goes on after it, and records itself in `backup_runs` and the audit log (`backups.run`, reason `manual`) like any other. A failure is in the error log. A lease that is taken makes the job fail and try again (30 seconds, doubling, five times). The worker's `backupSchedules` gives the job the engine's settings (`provideManualBackup`). The backup is named `backup-<time>-manual`, which is how the runs list marks it ("Asked for here"), with no new column. `GET /api/backups` has `busy`; the card shows the button (admins, where there is a target), disables it while busy and looks again every 4 seconds until the backup is done. Texts in en and nl.
- **Side containers** (0002 point 9). The record said nothing about them beyond "a backup", and the point is still to be built (nothing runs a side container yet), so the decision is the small one: **a backup holds SHADE's own data, the database and the local media. A side container, and a client's service run by shade-services, keeps its data in volumes of its own, which the operator's volume backups cover; the built-in backup does not copy them.** The docs say so. What a service keeps of personal data is covered by the erasures an admin does again after a restore (the erase asks the services first, 0024 point 8). Revisit when the first adapter (`compose` or `coolify`) is built: it may add the volumes to the manifest as a list, not their contents.
- **Handover** (point 9; `node console/restore.mjs handover <folder> [--show-secrets]`, `apps/api/src/console/restore.ts`). It takes the newest backup that opens, writes each part and the manifest as they are in the bucket (still encrypted) to `<folder>/<backup>/`, checking each part's size and SHA-256 against the manifest while writing, and writes `<folder>/README.md` (what it is, what the client needs besides it, how to restore with `list`, `check` and `restore`, with no secret in it). A folder that is not empty is refused; a failed copy removes what it wrote. It prints where the key is (`SHADE_BACKUP_KEY` in the admin's and the worker's environment, `APP_SECRET` beside it) and says to hand them over apart from the folder; `SHADE_BACKUP_KEY` and `APP_SECRET` are printed only with `--show-secrets`.
- **A database user that is no superuser** (`deploy/compose.yml`). The first Postgres now starts as `postgres` (superuser, `POSTGRES_DB: postgres`) and an init script, a Compose config (`content:`, Docker Compose 2.23.1 or newer) mounted in `docker-entrypoint-initdb.d`, makes the role `shade` (`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`, password `SHADE_DB_PASSWORD`, else `POSTGRES_PASSWORD`) and `CREATE DATABASE shade OWNER shade`. `DATABASE_URL` of the three roles uses `shade`. The health check asks over TCP, because the image's temporary server during the first start listens on its socket only. The migrations' `unaccent`: it is a trusted extension (Postgres 13 and later), so the database's owner may create it, and the migration tolerates a refusal all the same. `pg_dump` and `pg_restore` work for the owner (`--no-owner --no-privileges`; `drop schema public cascade` and `create schema public` are the owner's to do). **Not run**: Docker ran `docker compose config` only (the template test); no Postgres container was started with the init script, no `pg_dump` and no `pg_restore` as that role. An existing volume keeps the user it was made with; the docs give the commands to move one, which is optional. The own-server docs' compose file is unchanged.
- **Tests**: `shade/test/features/backups/server/{manual,backup}.test.ts` (the request, its refusals and audit, the job under the lease, the keys part), `apps/api/test/console/restore.test.ts` (missing media keys, handover and its secrets), `apps/api/test/sweep/access-table.ts` (`POST /api/backups/run`), `test/scripts/deploy-template.test.ts` (the role, the script, the health check) and `e2e/tests/backups.spec.ts`.
- **Not done, for Dimitri**: the runs of `pnpm s3:check` against AWS S3, R2 and RustFS.

The three steps, as they stand:

1. **Built**: the backup engine.
2. **Built**: restore, rehearsal, the backup before migrations and the admin card.
3. **Built**: this section. Only the runs by hand of `pnpm s3:check` are left, for Dimitri.


## Revisit when
- A client needs less than a day of possible loss: then point-in-time recovery.
- A database grows past what a nightly dump does in an hour.
