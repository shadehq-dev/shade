# 0035 — Backups with a tested restore

**Status: Accepted** (11 November 2026; proposed 9 November 2026). Dimitri answered its questions on 11 November 2026. Builds on [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
(points 1 and 5: Postgres holds every record, Redis nothing that can't be rebuilt), [0002](0002-an-instance-anywhere-docker-runs.md)
(point 6, a backup before migrations; point 9, side containers), [0001](0001-what-shade-is.md) (point 7, a client can
always leave) and [0018](0018-privacy-and-the-european-market.md) (points 3 and 4, personal data and retention). Once
accepted, it amends [0002](0002-an-instance-anywhere-docker-runs.md) (point 6 and the deploy template),
[0018](0018-privacy-and-the-european-market.md) (point 4, backups and erasure) and
[0019](0019-errors-alerts-and-security-testing.md) (point 7, a backup alert rule) in the pull requests that build it.
Built in three steps: step 1 (the backup engine, with multipart upload in the S3 client of [0037](0037-our-own-s3-client.md)) is built; steps 2 and 3 are next (see *As built*).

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
2. **Next: restore and rehearsal** (points 5, 6 and 7). The console's restore command (`apps/api/src/console/restore.ts`: list, check hashes and
   manifest, refuse a database that is not empty unless `--replace`, restore the database and the media, list the erasures made after the backup); the
   weekly rehearsal into the operator's scratch database (`SHADE_BACKUP_REHEARSAL_DATABASE_URL`: the manifest's hashes, migrations and row counts, a
   sample of private files read back; the scratch database emptied), with the deploy template's second Postgres and no `CREATEDB` for SHADE's user;
   the backup before migrations (`SHADE_BACKUP_BEFORE_MIGRATE`, named with the version it came from, the container stopping with the reason when it
   fails); the rehearsal half of the `backups` alert; the admin screen (the last good backup and rehearsal, a Back up now button, the retention
   and schedule as settings).
3. **Next: what remains**: the media keys an S3 instance's backup refers to (point 2), the operator's restore procedure rewritten around the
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
- **Image**: `postgresql-client-16` (build argument `POSTGRES_CLIENT_MAJOR`) from PostgreSQL's own apt repository, its key checked against the
  published fingerprint, `curl` and `gnupg` removed again. **A change from the answer above**: Debian's own `postgresql-client` on bookworm is
  version 15, and `pg_dump` refuses a server of a newer version (the template runs 16), so "matched to the database's major version" needs that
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

## Revisit when
- A client needs less than a day of possible loss: then point-in-time recovery.
- A database grows past what a nightly dump does in an hour.
