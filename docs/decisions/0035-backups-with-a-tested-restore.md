# 0035 — Backups with a tested restore

**Status: Proposed** (9 November 2026). Builds on [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
(points 1 and 5: Postgres holds every record, Redis nothing that can't be rebuilt), [0002](0002-an-instance-anywhere-docker-runs.md)
(point 6, a backup before migrations; point 9, side containers), [0001](0001-what-shade-is.md) (point 7, a client can
always leave) and [0018](0018-privacy-and-the-european-market.md) (points 3 and 4, personal data and retention). Once
accepted, it amends [0002](0002-an-instance-anywhere-docker-runs.md) (point 6 and the deploy template),
[0018](0018-privacy-and-the-european-market.md) (point 4, backups and erasure) and
[0019](0019-errors-alerts-and-security-testing.md) (point 7, a backup alert rule) in the pull requests that build it.
Nothing is built yet.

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

## Open questions for Dimitri
- **Inside SHADE or beside it?** (a) A schedule on the worker running `pg_dump` from the image, as this record
  proposes: one place, health and alerts for free, but the image carries the PostgreSQL client and the worker's
  memory pays for a large dump. (b) A small separate container in the deploy template (a side container,
  [0002](0002-an-instance-anywhere-docker-runs.md) point 9) that does the dump and upload and reports to SHADE over
  its API: the image stays as it is, but there is a second thing to update and secure. Which?
- Is the PostgreSQL client in the image (a Debian package, not an npm one) acceptable as a dependency?
- Default schedule and retention (daily at 03:00; 7, 4, 6) and the rehearsal weekly: right?
- Should the scratch database be one SHADE creates and drops on the same server (needs `CREATEDB` for SHADE's
  database user), or always one the operator provides?

## Revisit when
- A client needs less than a day of possible loss: then point-in-time recovery.
- A database grows past what a nightly dump does in an hour.
