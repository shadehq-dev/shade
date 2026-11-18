# 0003 — Postgres holds every record, Redis only work in flight: the queue, backups and exports

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Built, except point
11.7 (importing an instance's export) and point 11's Part 2 (importing from WordPress, points 11.8 to 11.11). Consolidates the two
stores every instance has and what goes in each: old 0043 (point 7, Postgres the only database), and the places where
processes shared state: old 0011 and old 0036 (the plugin switch and custom roles re-read), old 0049 (the Site URL),
old 0034 (the sandbox reload), old 0026 and old 0035 (jobs on the single-runner lock), old 0054 (the alerts job), old
0053 and old 0069 (rate limits). On 13 November 2026 it took in 0026 (point 8), 0035 (point 9), 0040 (point 10) and
0044 (point 11), which were records of their own.

## Context
Postgres has been SHADE's only database. Old 0043 point 7 closed the roadmap item "other databases": splitting plugin
data into other databases would lose the transactions, foreign keys, privacy and retention queries and the single backup
that span core and plugins. It left one idea open: a SQLite file per sandboxed plugin as its own storage.

When this record was written, the processes of one instance shared state through Postgres alone, by polling: the plugin
switch, custom roles and the untrusted plugins' version every 5 seconds, the Site URL and the admin's frame origins at
most every 10, restart requests every 5. Schedules ran on the `admin` container role, one at a time across replicas on
`pg_try_advisory_xact_lock` per schedule name; the retention purge, the scheduled-publish schedule and the security
alerts schedule used it. Rate limits were fixed-window counters in a Postgres table (`rate_limits`), each attempt
counted in one upsert. Polling is slow to react and does work when nothing changed, and the capabilities planned for
plugins (processes, a queue with retries, live updates; [0010](0010-services-shade-gives-plugins.md)) need leases, queues
and messages between containers that Postgres does poorly. Dimitri chose (20 October 2026) to require Redis on every
instance, "in case any plugin wants to use them".

What changed against the old records:
- Redis joins Postgres in every instance; leases, messages and rate-limit counters move to it, behind ports. Old 0043
  point 7 stands. Its SQLite idea is dropped: an untrusted plugin's storage stays in Postgres, and every plugin gets kv
  storage there ([0010](0010-services-shade-gives-plugins.md)).
- Where Redis sits in the code (Dimitri, 21 October 2026): the kernel declares the ports only; the providers that use
  them are in foundation; the Redis client lives only in `apps/api`. A raw Redis capability for trusted plugins is not
  offered now.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): **schedules**
  (was "jobs"; a **job** is now only a queued job), **processes** (was "supervised services"), **kv** (was "key-value
  storage"), **ports** and **drivers**, **user role memberships** (was "visitor memberships"), **container role** in
  full ([0004](0004-the-code-and-the-api.md) point 18 lists the renames).

Later work (point 8). SHADE did work later in five ways, each with its own loop: the queue (form and webhook
deliveries, with retries and backoff); email retries (failed mail waiting in `email_log` for a schedule); notifications
at a set time (rows a schedule polled every minute); plugins' schedules on the `Scheduler`; payments' missed statuses,
delivered when a plugin is switched on. Four of them computed backoff their own way (the queue consumer without a cap
or jitter, processes, email and webhooks), and each polled on its own timer.

Backups (points 9 and 10). SHADE took no backups of an instance; the docs told the operator what to keep (the
database, `APP_SECRET`, the data volume) and how, through Coolify's scheduled Postgres backups or `pg_dump`. What a
backup must hold:
- **Postgres** holds every record (point 1), private files included: they are `bytea` in the files table
  ([0010](0010-services-shade-gives-plugins.md) point 21), and a plugin's data saved when it is turned off is in
  `plugin_backups`.
- **Media**: on the local volume by default (the deploy template sets `STORAGE_DRIVER: local`), or in an S3 bucket,
  which [0002](0002-an-instance-anywhere-docker-runs.md) point 13 requires once an instance runs more than one container.
- **Redis** needs none (point 5), and the template runs it without persistence.
- **`APP_SECRET`** encrypts stored secrets; it is configuration and belongs apart from the backup.

[0002](0002-an-instance-anywhere-docker-runs.md) point 6 said a backup is taken before migrations run, but nothing did,
and the image had no `pg_dump`. A backup nobody has restored is a hope. And only whoever runs the server could get one
out: the admins of a hosted instance had neither the console nor the bucket's keys, while a copy of their own is what a
client wants before a big change, for their records, or when they leave.

Rotating `APP_SECRET` (point 12). `APP_SECRET` seals the secrets SHADE stores (`shade/kernel/vault.ts`: AES-256-GCM
under a key derived per purpose with HKDF), signs sessions, preview tokens and keyed hashes, and encrypts the team's
two-factor secrets through Better Auth. A changed `APP_SECRET` made every stored secret unreadable ("they have to be
entered again"), and trusted plugins seal values in their own tables too (the planned fleet plugin's status tokens). A
leaked secret could not be replaced without losing them.

Exports (point 11). A client who leaves gets "a dump of their database" ([0001](0001-what-shade-is.md) point 7). Since
points 9 and 10 that is an encrypted backup, opened only with `SHADE_BACKUP_KEY` and only by SHADE's restore command. It
brings an instance back; it does not let a client, a spreadsheet or another system read their content. Before point 11
there was an export per person (`shade/features/privacy/server/privacy.ts`, made as JSON in the browser), per plugin
(`exportPluginData`, `shade/features/plugin-manager/server/turn-off.ts`, held whole in memory) and per form (submissions
as CSV), nothing for a whole instance, and no import of any kind. The data has shapes an export must keep: an entry's
default language is in its own columns and every other language in `<table>_locales`; a json field (a page's tree)
holds every language itself ([0014](0014-pages-are-a-typed-node-tree.md) point 4); rich text is a JSON document, not
HTML; media have alt text per language (`media_locales`); variants can be made again.

WordPress is where most clients come from. The website plugin keeps `website-pages` (a `content` tree checked by
`website:tree`), `website-posts` (title, slug, date, excerpt, image, rich text `body`, SEO; no categories, tags or
author), `website-navigation` (12 items, one level of 20 children) and redirects in its own table `website_redirects`.
A trusted plugin may already create entries and upload media (`createEntry`, `uploadMedia`) and call the address of one
of its settings (`network.fromSettings`) under the outbound rules (`shade/kernel/outbound.ts`: public addresses, pinned,
redirects checked, 10 seconds, 5 MB).

## Decision
1. **Postgres is the only database of record.** Anything that must survive, be backed up, be exported or be erased lives
   in Postgres: content, accounts (the team's and users'), settings, the audit and error logs, plugins' tables, plugins'
   kv data (with atomic counters), the queue's outbox and finished jobs, outgoing webhooks' delivery logs, processes'
   status, user role memberships, idempotency keys and their stored answers. One backup holds an instance's records.
   Privacy's find, export and erase and retention's purge are queries on one database
   ([0018](0018-privacy-and-the-european-market.md)).
2. **Redis is required on every instance**, as part of it ([0002](0002-an-instance-anywhere-docker-runs.md)). The API
   refuses to start without it, so no plugin and no part of core needs a fallback. It is reached only on the instance's
   own network, with a password, at an address `config.ts` reads (`REDIS_URL`; refused at start when it is missing,
   has no password or does not answer). The server is Valkey (BSD-licensed, the Linux Foundation's fork of Redis 7.2),
   which SHADE's compose files and deployment template ship, with `noeviction` and no persistence; any server that
   speaks the Redis protocol works. "Redis" stays the name of the role in code, settings and docs (`REDIS_URL`, the
   `redis` service).
3. **Redis is always behind SHADE's own ports.** The kernel declares the ports, as interfaces only
   (`shade/kernel/ports.ts`); the providers in foundation use them; the Redis client and the drivers that implement the
   ports live only in `apps/api/src/redis/`, with memory ports for tests (`shade/kernel/coordination/memory.ts`, one
   contract for both). Core and plugins never import a Redis client; a lint rule keeps `ioredis` out of everything but
   `apps/api`'s drivers (`eslint.config.mjs`). Every port is built, on every request's context, and in use:
   - **Leases**: the single-runner lock of core's and plugins' schedules, singleton processes, and work that runs one at
     a time per instance (a backup, a backup download, an export). A lease has an owner and an expiry and is renewed
     while the work runs. Schedules run on the worker container role through the kernel's `Scheduler`: each due time is
     taken once across workers (`once`, SET NX PX, a key of its own beside the leases), then the run holds the
     schedule's lease, renewed while it goes on and checked before its transaction commits; a lost lease aborts the run
     and rolls it back. The `croner` library only works out when a cron schedule is next due
     ([0010](0010-services-shade-gives-plugins.md) point 17).
   - **Queue**: queued jobs in flight, with retries (a Redis stream; point 8). A job is written with its change in
     Postgres (`queue_outbox`) and sent to the stream by the worker's relay once it is due, woken by the `queue` message
     after a commit and otherwise looking every 5 seconds; a job Redis lost is sent again after an hour. A job out of
     tries is recorded in Postgres where it belongs (a failed webhook delivery, an email marked failed), never in a list
     of its own in Redis.
   - **Messages between containers**: the plugin switch, custom roles, the Site URL and frame origins, the sandbox
     reload, restart requests, optional features ([0004](0004-the-code-and-the-api.md) point 20.5), maintenance mode
     ([0002](0002-an-instance-anywhere-docker-runs.md) point 16), breakers and the queue's wake-up are announced when
     they change, and each process re-reads from Postgres when told. Live updates to visitors fan out through it too
     (`live:` and `socket:` topics).
     - A service announces a change after its transaction commits (`announce`, `shade/kernel/coordination/follow.ts`),
       without waiting: the change is in Postgres, so a message that cannot be sent never fails or slows it.
     - The channels: `plugins` (a switch, a removed server package, an optional capability), `features`, `maintenance`,
       `breakers`, `sandbox` (an untrusted plugin installed, updated or removed), `roles`, `site` (the Site URL, the
       site's time zone, which plugins' cron schedules without one of their own run in, the frontends, a plugin's
       settings, which may hold a framed address), `restart` and `queue`. A feature adds its own channel where it lives
       (`ShadeChannels`).
     - Each container follows them (`follow`; the API's `Runtime.follow()` and `followRestartRequests`): it re-reads
       at once on a message, at once when the connection to Redis comes back (`onReconnect`), and every 60 seconds
       (`SAFETY_REREAD_MS`), so a lost message delays a change by at most a minute. Re-reads never run twice at once.
       The untrusted plugins' switch and versions are the exception: compared every 5 seconds
       (`UNTRUSTED_SWITCH_REREAD_MS`; [0007](0007-trusted-and-untrusted-plugins.md) point 7), so a sandbox stop or
       switch never waits a minute.
     - The message says only "re-read"; Postgres stays the truth (the row of a restart request is the request).
   - **Counters**: every rate limit: sign-in and the team's auth steps, the user API's (`user.auth.*`,
     `user.account.*`, `user.data`), error reports, the payment webhook, MCP, plugins' declared and default route
     limits, the approval step's re-authentication, the sandbox bridge's call limit, and the daily limits of backup
     downloads and exports. Per address (IPv4 as is, IPv6 by /64, mapped addresses as IPv4, by `rateLimitSubject`), per
     account, per user and per token; each attempt counted atomically (one Lua script: INCR, then PEXPIRE on the first),
     so a burst at once never passes a limit. A refusal answers 429 with `Retry-After` and `RateLimit-*` and is audited.
     - Each limit is a sliding window (`hitRateLimit`, `shade/kernel/protection/protection.ts`): this window's count
       plus the previous window's, weighted by how much of it still lies in the last window. Windows are aligned to the
       clock; each is a counter of its own, `<REDIS_PREFIX>counter:<limit>:<client>:<window>`, that lives two windows,
       so the previous one can still be read (`peek`). The client is an HMAC of the address, token, account or user,
       never the value itself.
     - **Fails closed.** While Redis does not answer (or a container has no counters), a limited request is refused
       with 503 (`UNAVAILABLE`, `Retry-After: 5`), recorded in the error log at most once every few seconds, and never
       let through uncounted: sign-in, the user API, plugins' routes and the approval step alike, and the sandbox
       bridge refuses an untrusted plugin's calls. Once the connection is known to be down a count fails at once, so a
       lost Redis answers quickly instead of holding requests open.
   - **Cache**: values that can be rebuilt, always with an expiry: the worker's heartbeat, the tickets of signing in
     again, the last run of each schedule for the plugins' health, when an email event was last seen, and the plugins'
     cache (below). The OpenAPI document is still built once per process; read models come on this port when one needs
     it.
     - **The plugins' cache** (built 14 November 2026, `features/cache`): `pluginCache(ctx)` in the plugin SDK, for
       trusted plugins with the `cache` capability ([0008](0008-one-capabilities-declaration.md) point 1): `get`,
       `set(key, value, { ttlMs, tags })`, `delete`, `clearTag` and `wrap(key, read, options)`. Keys and a plugin's
       own tags are scoped to the plugin core made the context for (`cache:plugin:<plugin>:<key>`), never one it names.
       Every value expires (an hour by default, a day at most); values are JSON of at most `maxValueBytes` (default
       64 KB, at most 1 MB), at most `maxKeys` per plugin (default 1000, at most 10 000), kept as a group on the port
       (`cache-group:<name>`, one script on Redis): past it the oldest written goes.
     - **Cleared by content events.** A value is tagged with what it depends on: `collection:<slug>`,
       `entry:<slug>:<id>`, `media`, `site`, or a tag of the plugin's own. Core clears the first two when an entry is
       saved, published, unpublished, moved to the trash or restored (an immediate subscriber of the entries' events, right
       after the commit, [0051](0051-one-event-bus.md)),
       `media` when a media item is uploaded, changed, replaced, cropped, trashed or restored, and `site` when the site
       settings change. A tag is a version, not a list of keys: clearing it writes a new random version (one Redis
       write, seen by every container at once), and a value kept with an older version reads as a miss. Chosen over
       tag-to-key sets, which grow with every value, must be kept in step with expiries and cost a write per key on
       every clear; a version costs one read per tag on a hit. A version lives a day, as long as the longest-lived
       value, so one that expired never makes an older value valid again. `wrap` reads the versions before it reads
       the content, so a change while it reads is never served afterwards.
     - **Redis down is a miss.** A read that fails is a miss (`wrap` runs its function), a write or clear does
       nothing, and it is logged (a plugin's at most every 10 seconds): the cache never breaks a plugin or a save.
     - **A content clear lost while Redis is down is owed, not lost.** Every value also keeps a content epoch. A
       container whose content clear failed remembers it owes one, and before its next call to the cache, and every
       5 seconds through a follower of its own (`settleContentClears`, `apps/api/src/bootstrap/follow.ts`), it moves
       the epoch on, so every plugin's cached values read as a miss once Redis answers again. One write for whatever
       was missed, instead of remembering which tags. What is owed lives in the container's memory: a container that
       stops while it owes a clear leaves it to the values' expiry.
     - Untrusted plugins have no cache yet: they keep kv with `ttlMs`. Their bridge fails closed while Redis is down
       (the call limit), so the cache's "a miss, never an error" could not hold there, and `wrap` would cross the
       bridge twice; it comes behind the same capability when one needs it.
   - **Breakers**: the state of outside services' circuit breakers, shared by every container role
     ([0019](0019-errors-alerts-and-security-testing.md) point 13).
4. **kv is stored in Postgres.** A plugin's kv keys are records: durable, in the backup, found, exported and erased by
   privacy with the plugin's data. `features/kv` keeps every key in `plugin_kv` (untrusted plugins' too); counters are
   one atomic statement there, and expired keys read as missing at once and are deleted by a core schedule. Redis holds
   nothing of kv; it may speed up kv's counters and expiring keys only when a plugin needs that, and then holds nothing
   that cannot be rebuilt from Postgres.
5. **Redis holds nothing that cannot be rebuilt.** Losing Redis loses work in flight and counters, never a record:
   - leases expire, and the next runner takes the work over; every schedule and queued job is idempotent, so running one
     twice changes nothing;
   - queues are fed again from Postgres outbox rows that are not marked done;
   - messages that were missed are caught by the slow re-read;
   - caches are rebuilt on the next read;
   - rate-limit counters start again from zero (see *Threat model*).
6. **Migration was gradual.** Each move was its own pull request with its tests, and behaviour stayed the same for
   callers: the advisory locks of schedules gave way to leases with the worker container role, polling to messages,
   and the Postgres rate limits to the counters (`rate_limits` dropped in migration
   `0014_protection_rate_limits_to_redis`, with its purge, nothing being live). Switching plugins keeps its Postgres
   advisory lock (`shade:plugins`): it guards a transaction on records, not work in flight, so a plugin and its
   requirement cannot be switched off together.
7. **A plugin needing data outside Postgres gets a data source**, never a second database
   ([0005](0005-collections-fields-languages-and-media.md)).
8. **Later work on one queue.** Work that runs once, later or again goes on the queue; timed work that repeats stays a
   schedule. A job waits in Postgres until it is due and only then moves to Redis to run (point 5), so a reminder days
   ahead is a row and a Redis restart loses nothing. Finished jobs keep how they ended (`outcome`, `attempts`, the last
   `error`) without their data, for the retention kind `queue-jobs` (7 days by default). A job that gave up is in the
   error log and counts on its owner's health card on the Plugins page
   ([0010](0010-services-shade-gives-plugins.md) point 23); core's own show on the Errors screen.
   1. **One queue for work that runs once, later or again**: `enqueue(tx, queue, data, { runAt, key })` and `cancelJob`
      (`features/queue`). `runAt` means not before; `key` keeps one job per key while it waits (a moved appointment
      replaces its reminder). Retries use one backoff helper with a cap and jitter, `backoffDelay` in the kernel,
      shared by the queue's consumer, the process supervisor and webhooks.
   2. **Email goes on the queue.** A failed send is a job of `email.send` (five more tries after the first, 1 minute
      doubling to an hour), and it sends only while its log entry still waits. `email_log` keeps what was sent and how
      it went (`retrying`, `sent` or `failed`, and the tries), no message and no retry state. The email retry schedule
      is gone.
   3. **Notifications at a set time are jobs** (`notify.send`) with their time and the key `<plugin>:<key>`. Moving the
      notification moves the job; calling it off takes the job back. The poller is gone; a notification still shows
      on the plugin's records.
   4. **Plugins get `enqueueJob`** (and `cancelPluginJob`) with the `queue` capability, trusted plugins only: their own
      job kinds, declared in the manifest part `jobs` (`{ name, run, giveUp? }`) with retries and an optional
      `timeoutMs` in `capabilities.queue.queues`, on queues named `plugin:<plugin>:<job>`. Each runs on the worker as
      the plugin's own actor, counts on its health card, and waits its tries out while its plugin is off.
   5. **Schedules stay schedules.** Timed work that repeats keeps the `Scheduler` and its leases; a schedule may enqueue
      jobs.
9. **Backups with a tested restore.** A core feature, `shade/features/backups` (its `README.md` says where the code
   is), with the Node parts (`pg_dump`, `tar`, the settings, the migrations read from the journal) in
   `apps/api/src/bootstrap/backups.ts`; the engine reads no environment and starts no process. A backup holds SHADE's
   own data: the database and the local media. A client's service run by shade-programs keeps
   its data in volumes of its own, which the operator's volume backups cover; the built-in backup does not copy them.
   What a service keeps of personal data is covered by the erasures an admin does again after a restore (the erase asks
   the services first, [0002](0002-an-instance-anywhere-docker-runs.md) point 14.8).
   1. **Built-in backups, off until the operator gives a target.** With `SHADE_BACKUP_URL` set (`s3://bucket/prefix`,
      its keys beside it in `SHADE_BACKUP_S3_*`, as the media driver's `STORAGE_S3_*` are), the worker takes a backup
      daily, at 03:00 by default in `SHADE_BACKUP_TIME_ZONE` or the site's time zone, as the system actor
      ([0006](0006-accounts-roles-and-permissions.md) point 14), once per instance on the lease `schedule:backups.run`. `backups.run` looks every
      5 minutes whether the cron's time came since the last backup began (or since the worker started); several missed
      times make one backup. An admin changes the cron and how many are kept on the Backups card (`PATCH /api/backups`,
      `settings.update`, audited; stored in the backups' own `backup_settings`, the `provider_settings` row `backups`
      until migration 0063); the environment's values
      (`SHADE_BACKUP_CRON`, `SHADE_BACKUP_KEEP_*`) are the defaults. The upload uses SHADE's own S3 client, with
      multipart upload and streamed reads ([0005](0005-collections-fields-languages-and-media.md) point 13). A key
      without a target, a target without the key or the bucket's keys, and a cron or time zone that is none are refused
      at start; `SHADE_BACKUP_*` are read only in `apps/api/src/config.ts`.
   2. **What one backup holds**, in a folder `backup-<UTC time>/` under the prefix (with a note on the end for a backup
      before migrations or one asked for, `-from-<migration>` or `-manual`): `database.dump.enc`, a
      `pg_dump --format=custom` (so private files, kv and plugins' tables come with it); `media.tar.enc`, the local
      volume's uploads, when the driver is local; with `STORAGE_DRIVER=s3`, `media-keys.txt.enc`, the keys the `media`
      table points at, every original and each variant, one a line; and `manifest.json.enc`, last, so a folder without
      one is unfinished. The manifest holds the format, id, reason (`schedule`, `migration`, `manual`), time, SHADE's
      and Postgres' versions, the migrations applied (core's and each plugin's), every table's row count, the number
      of media keys, up to 25 private files with the hash of what was stored, and each part's name, size and SHA-256
      of the stored, encrypted bytes, so damage is found before anything is decrypted. The run opens a read-only
      transaction in `repeatable read`, exports its snapshot and runs `pg_dump --snapshot` joined to it, reading the
      row counts, migrations and media keys in the same snapshot, so they match the dump exactly while the instance
      keeps working. The password goes to `pg_dump` in `PGPASSWORD`, never on a command line. `pg_dump` runs as a
      child process whose output streams through the encryption to the bucket, so the worker never holds the dump
      (two upload parts of 16 MiB and one frame of 1 MiB). A child that exits with an error makes the stream throw, so
      a half dump is never stored as good. With S3 media the bucket is the client's: the docs say to switch on its
      versioning. `APP_SECRET` and the environment are never in a backup.
   3. **Encrypted before it leaves**, in the API's process (`features/backups/server/crypto.ts`, Node's `crypto`, no
      dependency): AES-256-GCM in frames of 1 MiB under a key per part (HKDF-SHA-256 of `SHADE_BACKUP_KEY` and a random
      salt in the part's header). Each frame is authenticated alone, so a changed frame is refused before any of its
      bytes are used; a frame's number is its nonce and a last-frame flag its additional data, so a frame moved or
      repeated, and a part cut short, fail. `SHADE_BACKUP_KEY` (32 random bytes in base64) is a key of its own, not
      `APP_SECRET`, so one leaked secret opens only one of the two. The docs say to keep it with `APP_SECRET`, out of
      the bucket.
   4. **Retention**: after a good backup, the newest of each of the last 7 days, 4 weeks and 6 months (UTC, weeks from
      Monday) stay; the others are deleted, the manifest first. Unfinished folders a day old go too. A failed run
      deletes nothing. The docs advise the bucket's object lock where the host offers it, so a stolen key can't delete
      backups.
   5. **One before every migration.** The admin container takes a backup before applying a new image's migrations
      ([0002](0002-an-instance-anywhere-docker-runs.md) point 6) when the image carries migrations the database lacks
      and the database holds some, named with the last migration it came from; or, when only plugins' migrations are
      pending and one of those plugins already has some applied, before those (`-plugins`). One per start, through the
      kernel's port (`upgradeBackupFor`, asked by `bootstrap/start.ts` and by the plugin loader). It keeps no row in `backup_runs` and no audit entry: those tables may be among the
      migrations about to run. If it fails, start-up throws with the reason and the migrations don't run, unless the
      operator set `SHADE_BACKUP_BEFORE_MIGRATE=false` (true by default where backups are set up).
   6. **A restore command** in the API's console (`apps/api/src/console/restore.ts`, built to `console/restore.mjs`),
      run with the API's own settings and the API stopped: `list`, `check <backup>` and
      `restore <backup> [--replace]`. It checks every part's size and SHA-256 and every encrypted frame before anything
      changes; refuses a database that isn't empty; with `--replace` checks the backup first, refuses while a worker
      heartbeat younger than two minutes is in Redis, asks for the instance's address (the host of `SHADE_API_URL`)
      typed back, reads the erasures (`privacy.erase` in the audit log) the old database recorded after the backup, and
      empties it. It restores with `pg_restore --no-owner --no-privileges --exit-on-error` and the uploads with `tar -x`
      when the backup holds media and the instance stores them locally, then compares the result with the manifest
      (exit code 2 when it differs) and lists the erasures for an admin to do again: a restore must not bring back a
      person who asked to be forgotten. Into an empty database it cannot know them, and says to check the operator's
      own records. With S3 media it lists the bucket under `media/` (read-only) and names the recorded keys the bucket
      lacks (the first 50). Every restore leaves maintenance mode on in the restored database, so the instance starts
      closed until an admin has redone the erasures and switches it off
      ([0002](0002-an-instance-anywhere-docker-runs.md) point 16.5). `check` and `restore` also read a downloaded
      backup (`--from <file>`, point 10.7). The API then starts as usual and applies any newer migrations.
   7. **A restore rehearsal every week** (`runRehearsal`, the schedule `backups.rehearse`, looking hourly). The worker
      checks the newest backup that opens, restores it into a scratch database (`SHADE_BACKUP_REHEARSAL_DATABASE_URL`:
      an empty database the operator provides), verifies it (the migrations the manifest lists, every table's rows and
      no table it does not list, the media keys, each sampled private file read back with its stored hash), and empties
      the scratch database again whatever the outcome. The address may not be the instance's own database (host, port
      and name, refused at start); a scratch database that holds anything when the rehearsal begins is refused and left
      as it was, since SHADE empties only what it filled. Nothing in it is served. The deployment template ships
      `postgres-rehearsal`, a second small Postgres with its own volume, and sets the address for the worker.
   8. **Shown in health and alerted.** `backup_runs` records each backup and rehearsal (a run still `running` after a
      day is marked failed by the next one), with the audit actions `backups.run` and `backups.rehearse` and metrics
      (`shade_backup_runs_total{outcome}`, `shade_backup_last_success_timestamp_seconds`, `shade_backup_last_bytes`,
      `shade_backup_last_duration_seconds`, `shade_backup_rehearsals_total`,
      `shade_backup_last_rehearsal_success_timestamp_seconds`). `GET /api/health/backups` (`errors.read`) and the
      Backups card on Settings show the last backup and rehearsal, the last good ones, and the last 20 runs. The
      `backups` alert rule ([0019](0019-errors-alerts-and-security-testing.md) point 7), raised by `backups.check` every
      10 minutes and emailed to the admins as the other rules are, fires when no good backup is younger than 26 hours
      (with none yet, 26 hours after the first attempt or the worker's start) and once for a rehearsal that failed in
      the last 20 minutes. A failed run is in the error log with its reason, scrubbed. **Back up now**
      (`POST /api/backups/run`, `settings.update`, 202; `features/backups/server/manual.ts`) writes the job
      `backups.manual` and audits `backups.request`; it is refused without a target and while a backup runs or one is
      already asked for (409). The job takes the scheduled run's lease and starts the backup as the system actor, then
      ends, holding the lease for the backup, which takes longer than a try of the queue (55 seconds); a lease that is
      taken makes the job try again (30 seconds, doubling, five times).
   9. **The operator's own backups stay supported.** Coolify's scheduled Postgres backups or `pg_dump` remain a choice;
      the built-in one is a second line, or the only one for a server without a host's backups. A client leaving
      ([0001](0001-what-shade-is.md) point 7) can be handed the latest backup: `restore.mjs handover <folder>` copies
      the newest backup that opens, each part checked against the manifest while it is written and still encrypted,
      with a `README.md` on restoring it; a folder that is not empty is refused, and a failed copy removes what it
      wrote. It prints where the key is and says to hand `SHADE_BACKUP_KEY` and `APP_SECRET` over apart from the
      folder, printing them only with `--show-secrets` (and `APP_SECRET_PREVIOUS` when it is set, for backups taken
      before the last rotation, point 12.2). A client's admins can also download any good backup themselves (point
      10); the operator still hands over the key.

   The image carries `postgresql-client-18` (build argument `POSTGRES_CLIENT_MAJOR`) from PostgreSQL's own apt
   repository, its key checked against the published fingerprint. The deploy template connects SHADE as the role
   `shade` (`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`, password `SHADE_DB_PASSWORD`, else
   `POSTGRES_PASSWORD`), made by an init script that owns `CREATE DATABASE shade OWNER shade`; the bootstrap superuser
   `postgres` is used only for that script. The owner may create `unaccent` (a trusted extension) and run `pg_dump`,
   `pg_restore` and `drop schema public cascade`. An existing volume keeps the user it was made with; the docs give the
   commands to move one.
10. **Downloading a backup from the admin, on the one way a copy of the instance's data leaves it.** The
    `SHADE_BACKUP_KEY` stays out of the admin, always, so a stolen admin session cannot open a backup. The `.tar` is
    written by SHADE's own writer, `shade/kernel/tar.ts` (ustar, with GNU's base-256 size for a part of 8 GiB or more,
    streamed, no dependency), which point 11 reuses. Every copy an admin takes of the instance's data goes one way,
    written once (`features/team/server/take-data.ts`): a kind registers a producer (its kind, its admin-only action,
    what to take, and how its file is read, measured and checked), and the way out does items 2, 5 and 6 below for
    every kind, through one route set and one dialog. Its kinds are the backup (`backup`), the instance export (`instance`,
    point 11) and the audit log export (`audit`, [0019](0019-errors-alerts-and-security-testing.md) point 12). The
    producers keep their own files and actions; a kind may allow more copies a day (the audit log's ten) and show what
    the copy holds while the browser saves it (the audit log's count and SHA-256).
    1. **A Download action per backup** on the Backups card, beside each good backup still in the bucket
       (`GET /api/backups/downloads`, which reads every manifest), for the action `backups.download`: the admin role
       only, never a custom role's, a plugin's, an automation token's or MCP's. The routes take a session only. While
       backups are not set up there is nothing to download and no action.
    2. **Sign in again first** with the password and the second factor (`confirmTakeData`, with `confirmIdentity`,
       [0006](0006-accounts-roles-and-permissions.md)): the kind's action is checked, then a ticket in the cache for
       five minutes, bound to the admin, the session, the kind and what to take (the backup), used up by the copy.
       Tries are limited as approvals' are: 5 in 15 minutes per admin. The routes are
       `/api/instance/data/:kind/factors`, `…/options` (a passkey challenge) and `…/confirm`.
    3. **The backup as it is, still encrypted**: one uncompressed `.tar` (the parts are encrypted, so compressing does
       nothing) with `README.md`, `<backup>/manifest.json.enc` and every part as stored, the layout of the console's
       handover. The download is a form post (`POST /api/instance/data/backup` with the ticket), so the browser saves
       the file as it streams; the answer has the exact `content-length`. The API streams it from the bucket, checking
       each part's size and hash on the way; a mismatch ends the stream with an error (and an error log entry), so
       nothing incomplete looks finished. The bucket's keys never leave the server.
    4. **The key is not in the admin.** It is in no answer and on no screen; the card, the dialog and the README say
       that opening it needs the backup key from whoever runs the server, who hands it over separately (point 9.9).
    5. **Seen by every admin.** Audited before the first byte (`data.taken`: who, the `kind`, its size, the IP address
       as a keyed hash, `ipHash`, never in clear ([0019](0019-errors-alerts-and-security-testing.md) point 12), and
       what the kind adds; for a backup, which one), and emailed to every active admin in their own language with the
       site's name, in the kind's own email template (a backup's: `alerts.backup-downloaded`), so a copy nobody
       expected is noticed the same day. Every copy is refused (CONFLICT) until email is set up, and the dialog says so.
    6. **Limits.** One copy of each kind at a time per instance (a lease, renewed while it streams, given back when
       the stream ends, fails or the browser stops reading) and at most five of each kind a day (a counter, counted at
       the start). A copy that stops part way counts.
    7. **Restoring a download happens on the server**, with the restore command (point 9.6), never in the admin:
       `restore --from <file>` and `check --from <file>` read the `.tar` as a read-only backup target
       (`apps/api/src/console/tar-source.ts`), so every check is the bucket's. They need `SHADE_BACKUP_KEY` and none of
       the bucket's settings, so a client who leaves restores on a new server of their own, even a backup the retention
       has since removed from the bucket. A file that is no tar, one cut short or one holding more than one backup is
       refused before the database is touched.
11. **Exporting an instance, and importing from WordPress.** The export (points 11.1 to 11.6) is built: it is what makes
    [0001](0001-what-shade-is.md) point 7 true without SHADE, since only SHADE can restore a backup. Importing an export
    (point 11.7) waits until moving between hosts needs more than a restore. Part 2 waits for a survey of the WordPress
    sites of actual clients, which likely run more than plain WordPress: a page builder (Elementor, Divi, WPBakery),
    whose pages the REST API gives only as rendered HTML; ACF fields and custom post types, which appear in the REST
    API only when each is set to; WooCommerce, whose products belong to the commerce plugin; Yoast or Rank Math SEO
    data; and WPML or Polylang. Points 11.8 to 11.11 are rewritten around what the survey finds before Part 2 is
    built. The code is in `shade/features/instance-export` (management layer; its `README.md` says where).

    *Part 1: exporting an instance*
    1. **A readable export beside the backup, not instead of it.** One `.tar` (Windows and macOS open it), streamed by
       the API and written by `shade/kernel/tar.ts`. It brings an instance's content to another system; the backup
       brings the instance back.
    2. **Its layout.** JSON a person can read; NDJSON where there can be many rows, so nothing is held in memory. A
       `README.md` first, saying what each file holds and what is left out, then:
       - `collections/<slug>.schema.json` (`slug`, `labels`, `description`, `singleton`, `drafts`, `titleField`,
         `slugField` and `fields` as declared) and `collections/<slug>.ndjson`: one entry a line with `id`, `status`,
         `createdAt`, `updatedAt`, `publishedAt`; `data`, the published version in the default language (or the
         working copy when nothing is published or the collection has no drafts); `translations`, each other language's
         text as stored, never filled in from the default; `draft`, only when the working copy differs; relations and
         media as ids. Only current versions, not the history; `createdBy` and `updatedBy` left out;
       - `media/media.ndjson` (id, filename, type, size, `alt` by language code) and `media/files/<id>/<filename>`,
         the originals only, the name made safe and cut to 100 bytes with its extension kept;
       - no `forms/` section: forms left core (batch E3a, 18 November 2026), so a form's submissions are the forms
         plugin's own table and travel as a plugin's data does; the forms plugin's inbox has its own CSV export;
       - `team.ndjson` (`id`, `name`, `email`, `role`, `customRole`, `active`, `createdAt`, `lastSeenAt`) and
         `users.ndjson` (`id`, `name`, `email`, `emailVerified`, `roles` as `<plugin>:<role>` with scope, `createdAt`,
         `lastSeenAt` from a session still kept, so it can be null);
       - `settings.json`: the site's settings and each registered provider's (email, payments, user accounts) without
         secrets; core's own rows (alerts, retention, backups) left out;
       - `plugins/<name>/`: what point 11.4 gives, for every installed plugin, on or off;
       - `manifest.json`, last: format `shade-export/1`, SHADE's version, the admin's address (or the API's) with the
         site's `siteUrl`, the language codes and the default, when it was made, each plugin with its version, whether
         it is trusted and whether it is on, every file with its rows (null for non-NDJSON) and SHA-256 in tar order,
         and `missingMedia`, the media whose original was not in storage (kept in `media.ndjson` without a file instead
         of failing the export). The file is named `<host>-export-<day>.tar`.

       One read-only `repeatable read` transaction holds the export to one snapshot. A tar header needs a file's size
       before its bytes, and the API's only writable disk is a 64 MB tmpfs, so every file is written twice: once to
       count its bytes, rows and SHA-256 (keeping nothing), then into the tar, checked against the first pass (a
       difference ends the stream with an error). Media originals are read once, while streaming, one at a time.
    3. **What is left out, by an allow-list per kind**, kept by the part that owns each table behind its front door
       (`collectionSchemaOf`, `exportEntriesPage`, `exportedMedia`, `exportedSubmissions`, `exportedTeamMembers`,
       `exportedUsers`, `pluginTables`…), so a new column is out until someone adds it there: password hashes, sessions,
       passkeys, two-factor secrets, API and service tokens, preview tokens, webhook signing secrets, every setting a
       plugin or provider marks secret, `APP_SECRET`, `SHADE_BACKUP_KEY`, the environment, Redis, the audit log, the
       error log, entry history, media variants, storage keys and focal points. Private files come only through their
       plugin's part.
    4. **Plugins: a manifest part `export`.** Without it a plugin's folder holds `settings.json` (without its secret
       settings), `tables/<table>.ndjson` for its own tables (read in pages by `ctid`) and `core/<table>.ndjson` for
       what core keeps for it (kv, private files, roles and the rest, as uninstall's backup reads them); its collections
       are already under `collections/`. A trusted plugin may give `export(ctx, write)` instead (`PluginExportWrite`,
       `PluginExportBody`), run as the plugin (`asPlugin`) in the snapshot, twice, so it must write the same files both
       times; `write(path, body)` takes a relative path of plain parts (at most 120 characters, no `..`, each path once)
       and a string, bytes or an iterable of either. An untrusted plugin with the part is refused at load, and untrusted
       plugins always get the default. (to be built) Its other half, `import(ctx, read)`, comes with point 11.7.
    5. **Who.** The action `instance.export`, for the admin role only, that no custom role can be given. The export is
       the kind `instance` of the one way a copy leaves the instance (point 10): signing in again first, as point 10.2
       (`/api/instance/data/instance/factors`, `…/options` for a passkey challenge, `…/confirm` for the ticket), and
       never with a token (`assertInPerson`); the `.tar` is a form post with the ticket
       (`POST /api/instance/data/instance`), session only. The card is on Settings under Backups. One export at a time
       per instance (a lease) and five a day (a counter), as point 10.6; one that stops part way counts.
    6. **Seen by every admin.** Audited before the first byte (`data.taken`, kind `instance`, target type `instance`:
       `bytes`, `parts` (counts of files, collections, entries, media, missing media, team members
       and users, and the plugins' names) and `ipHash`, as point 10.5) and emailed to every admin with the size and the
       counts. The screen and the
       email say plainly that the file is not encrypted and holds personal data. Refused (CONFLICT) until email is set
       up.
    7. **An import of the same format, on the server.** (to be built) A console command, `node console/import.mjs
       <file>`, into an empty instance only, with the same plugins installed: hashes checked against the manifest
       first, ids kept, collections' fields compared with the schema files (a mismatch stops before anything is
       written), media uploaded through the media service again. Team members and users come back without passwords
       and get a link to set one. Like a restore, it lists the erasures made on the old instance after the export, if
       it can read them. (when a client asks) An import by upload in the admin.

    *Part 2: importing from WordPress*
    8. **An official trusted plugin, `wordpress-import`.** (to be built) In its own repository. Not core
       ([0007](0007-trusted-and-untrusted-plugins.md) point 3: core never knows a plugin, and the target is the website
       plugin's) and not inside the website plugin (most instances never need it; it is uninstalled after the move). It
       depends on `@shadestack/plugin-website` and builds trees with its SDK.
    9. **WordPress's REST API first.** (to be built) It answers JSON, so the importer needs no new dependency. Published
       pages, posts, media, categories, tags and authors come from its public endpoints. Drafts and menus need an
       application password: the admin makes one in WordPress, pastes it into a secret setting (sealed with the vault,
       sent only to the site's origin over https), and is told to revoke it after the move. The site's address is a
       setting (`network.fromSettings`), and only URLs on that origin are fetched, through `pluginFetch`; other hosts
       are listed, never fetched. `pluginFetch` takes a per-call size limit up to the media upload limit, for trusted
       plugins only, so media over 5 MB come too ([0008](0008-one-capabilities-declaration.md) point 3). WordPress's
       own export file (WXR) is a later source, for sites whose REST API is switched off, once an XML parser is
       approved as a dependency.
    10. **What goes where.** (to be built) Always as drafts; an editor publishes, so the accessibility check
        ([0016](0016-accessibility-blocks-only-wcag-failures.md)) runs as usual.
        - pages → `website-pages`: the HTML parsed into `element` and `text` nodes in the default language, through the
          tree builders, and saved like any page, so `website:tree` and `validateTree`
          ([0014](0014-pages-are-a-typed-node-tree.md) point 5) decide. Never an `embed` node;
        - posts → `website-posts`: the HTML into rich text (headings, lists, links, quotes, code), the featured image as
          `image`, excerpt and date kept;
        - attachments → `uploadMedia`, with the alt text; references in pages and posts become media ids;
        - the primary menu → `website-navigation` (deeper levels flattened, extras listed);
        - each old permalink that changes → a 301 redirect to the new path, through a new server entry of the website
          plugin (`@shadestack/plugin-website/server`, `addRedirect`), not its table
          ([0013](0013-website-editing-is-an-official-plugin.md) point 20);
        - categories, tags and authors: the website plugin adds a categories collection, tags and an author text field
          to posts first; until then the importer lists them and redirects their archives to the posts' page.
          WordPress users never become team members or users;
        - the default language only; WPML and Polylang translations are listed.

        Shortcodes, unknown blocks and anything the checks refuse become plain text or are dropped, and are listed.
    11. **A dry run, then batches.** (to be built) The dry run gives a report first (counts, what will be dropped, URLs
        on other hosts). Running it queues jobs of 25 items, as the team member who started it (`forPlugin`), so their
        collection rights apply. A table maps WordPress ids to entries, so a second run updates instead of duplicating.
        Action `wordpress-import.run`, admin only by default, audited per run.

    *Part 3: a content export, without people* (14 November 2026, for Shade Desk's pull)
    12. **The content and settings, from the console, and back.** A developer's machine needs a client's content and
        settings, never its people, and Shade Desk reaches an instance as an operator: through console commands, never a
        route of its own (the management agreement of 14 November 2026). The instance export can't serve it: it needs
        an admin to sign in again in a browser, and it holds the team and users.
        - `node console/export.mjs --content --out <file>` (or `--out -` for stdout, the log on stderr, as
          `docker exec … > content.tar` needs: the API's `/tmp` is small) writes the same format, `shade-export/1`,
          from the same allow-lists and in one snapshot, with `scope: "content"` in `manifest.json` (the admin's
          download says `"instance"`). It holds `collections/` (forms' definitions are the forms plugin's `forms-forms` collection), `media/`,
          `settings.json` (with the wording admins gave core's emails, [0010](0010-services-shade-gives-plugins.md) point 30) and, of
          each plugin, `plugins/<name>/settings.json` without its secret settings. Never
          `team.ndjson`, `users.ndjson`, plugins' tables, kv or private files (they may hold
          people: a later manifest part may let a plugin name what holds none), nor any secret the instance export
          leaves out. `writeExport` takes the scope; `startContentExport` is the service.
        - The console only: `startContentExport` refuses any `via` but `cli`, and needs `instance.export`. Whoever runs
          the console has the server's environment already, so it asks no second sign-in and sends no email; it is
          audited `instance.export` with `scope: "content"`, its size and its counts.
        - The console loads the installed plugins as the API does, without migrating, serving or starting them (an
          untrusted plugin's manifest only, its code refused), and refuses while a plugin cannot be loaded or is
          switched on but not installed: its collections would be missing.
        - `node console/import.mjs --content <file>` loads a content export into an empty instance (no entries in
          any collection, no media) with the same plugins installed: point 7 for content exports only (`importContent`,
          action `instance.import`, the admin role only, never a custom role's, a token's, a plugin's or MCP's; the
          console only). Nothing is written until the whole file was checked: every file's size and SHA-256 against
          the manifest, no file it does not list, the export's plugins installed, each collection's fields equal to its
          schema file, no media without their original. Then one transaction: the media through the media service
          (`importMedia`: every upload check, metadata stripped and variants made again, ids, names and times kept),
          the site's settings, each provider's settings through its own update service (`importSettings` on its
          registration; the providers' too, Dimitri's choice of 14 November 2026), the wording of core's emails
          (`updateEmailTemplate`), the entries, and each plugin's
          settings through `updatePluginSettings`. A setting its own service refuses (user accounts while email lacks
          its secret) is left as it is and named; secrets are never in the file. The entries keep their ids, status
          and times, the published version and the draft as two versions (`importEntryShell`, then
          `importEntryContent`: two passes, since relations are foreign keys and entries point at each other); items
          of lists get new ids, as every version's items do. Audited `instance.import` as a whole, with no hook per
          entry; the public paths are worked out after it commits (`followPublicPaths`). Plugins are not switched on:
          the command names those the export says were on. Media files a failed import stored stay in storage: start
          again from an emptied instance. Point 7 for an instance's export stays to be built.

12. **Rotating `APP_SECRET`.** (built 14 November 2026) An operator replaces `APP_SECRET` without losing what was sealed
    with it: the new one in `APP_SECRET`, the old one in `APP_SECRET_PREVIOUS`, a restart, `rotate-secrets`, then the
    old one removed. The operations guide has the steps (shade-docs `content/2.run/`, "Rotating APP_SECRET").
    1. **Keys.** `APP_SECRET` is the current key; `APP_SECRET_PREVIOUS` holds the earlier ones, newest first,
       comma-separated, each at least 32 characters and never `APP_SECRET` itself (refused at start, without repeating
       them). They only open and verify; nothing is sealed or signed with them. Each secret has a key id, 8 hex
       characters of HKDF-SHA-256 over it for the purpose `shade:key-id` alone (`secretKeyId`), which names it and
       reveals nothing of it. A value is sealed as `v2.<key id>.<iv>.<tag>.<data>`, and the vault opens it with the key
       its id names. A `v1` value (`v1.<iv>.<tag>.<data>`, sealed before key ids) still opens: the vault tries its keys
       in order, current first. That is acceptable because GCM authenticates, so a wrong key fails rather than giving
       wrong text, and there are one to a few keys; `rotate-secrets` turns every `v1` value into `v2`. The vault
       (`ctx.vault`) gains `keyId`, `isCurrent(value)` (from the prefix, without opening it), `reseal(value)` (the
       value sealed with the current key, the same string when it already is) and `hashMatches(value, hash)` (a keyed
       hash checked, in constant time, against the current and the previous keys).
    2. **What depends on `APP_SECRET`, and what a rotation does to each:**
       - **Sealed with the vault** (`plugins.secrets`, untrusted plugins' too; `provider_settings.secrets`: SMTP
         passwords, payment and other providers' keys, and the key of erased people's objections to list mail, row
         `email-objections`, [0010](0010-services-shade-gives-plugins.md) point 31.6; `webhook_endpoints.secret_sealed`):
         opened with the previous key until `rotate-secrets` seals them again. Webhook receivers notice nothing: the
         signing secret is the same, and so is the objections' key, so their hashes stay valid.
       - **Trusted plugins' own sealed values** (`ctx.vault.seal` in their tables): the same, sealed again by their
         `onSecretsRotated` (point 12.3).
       - **Plugins' OAuth2 tokens** (`plugin_oauth_grants`, [0049](0049-what-belongs-in-core.md) point 9.9): core's
         store, not the plugin's, so `rotate-secrets` seals them again itself (`oauthTokens` in its counts) and the
         plugin needs no `onSecretsRotated` for them. A connection started and not yet finished
         (`plugin_oauth_states`) keeps its sealed verifier for ten minutes at most, opened with the previous key
         meanwhile, and is not sealed again.
       - **The team's two-factor secrets and backup codes** (`auth_two_factors`, Better Auth's encryption): the team's
         Better Auth gets versioned secrets (`secrets`, each secret's version its key id as a number, current first;
         `teamAuthSecrets`), so a value names the secret that encrypted it and codes keep working during the rotation.
         Values from before versions (bare hex) open with the oldest secret given; `rotate-secrets` encrypts all of
         them again with `APP_SECRET`.
       - **Sessions** of the team and of users, the "trust this browser" and pending two-factor cookies: Better Auth
         signs its cookies with the current secret alone, so **everyone signs in again once**. Chosen as the simpler
         way (keeping old sessions would mean replacing Better Auth's cookie handling) and documented.
       - **Users' confirmation links** (a JWT signed with the users' key, derived from `APP_SECRET`): one sent in the
         hour before the change no longer works; the user asks for a new one. Password reset links are random tokens
         in the database and keep working.
       - **Preview tokens** (`shade:preview-tokens`): read with the previous keys too, so a preview open during the
         change works for its 10 minutes.
       - **Keyed hashes** (`vault.hash`): the appointments plugin's cancel and confirm links check with `hashMatches`,
         so links in emails already sent keep working while the old key is in `APP_SECRET_PREVIOUS`. Stored IP hashes
         (sign-ins, the forms plugin's submissions, downloads, exports, orders and bookings) and the analytics plugin's daily visitor
         hash are one-way and stay as they are: the same address hashes differently before and after, and a returning
         visitor counts twice on the day of the change.
       - **The client key of rate limits** (`shade:client-key`): counters start over once.
       - **Not affected**: API and service tokens and approval tickets (SHA-256 without a key), backups
         (`SHADE_BACKUP_KEY`, point 9.3). A backup taken before the change holds values sealed with the old key: it is
         restored with the old secret in `APP_SECRET_PREVIOUS`, then `rotate-secrets`. So the old secret is kept, apart
         from the backups as `APP_SECRET` is, for as long as such backups are (6 months by default, point 9.4).
         `restore.mjs handover --show-secrets` prints `APP_SECRET_PREVIOUS` too when it is set, with a line saying so
         (point 9.9).
       - **A plugin's uninstall backup** (`plugin_backups`, [0007](0007-trusted-and-untrusted-plugins.md) point 8) is
         not sealed again: it holds the plugin's tables as JSON, so values the plugin sealed there keep the
         key they had. A known limit: restoring one taken before a rotation needs the old secret in
         `APP_SECRET_PREVIOUS`, then `rotate-secrets`.
    3. **`rotate-secrets`** (`apps/api/src/console/rotate-secrets.ts`, `node console/rotate-secrets.mjs
       [--batch-size <n>]`, `rotateSecrets` in `features/plugin-manager/server/secrets-rotation.ts`): seals core's
       stores again in batches (100 rows by default) by key, writing a row only if it still holds what was read (a row
       saved meanwhile is skipped: what was saved is current already, and a second run takes the rest), then runs each
       trusted plugin's `onSecretsRotated(ctx)` as the plugin, whether it is on or off. A value no key opens is left
       and counted (it has to be entered again); a plugin that throws is reported and the others still run. It is
       idempotent: a second run seals nothing again. It acts as the system (`system: rotate-secrets`), audited as
       `secrets.rotate` with the counts, and can run while the instance serves. A run that leaves nothing records the
       key id it finished with in core's own state (`provider_settings`, row `secrets-rotation`). Exit code 0 when
       everything is sealed with `APP_SECRET`, 2 when something is left (keep `APP_SECRET_PREVIOUS`), 1 when refused or failed. It loads the
       trusted plugins without migrating, so it is built with the server and shares its modules.
    4. **Plugins re-seal through a hook.** The manifest part `onSecretsRotated(ctx)` (trusted plugins; SDK contract,
       release note) seals again what a plugin keeps in its own tables, with `ctx.vault.isCurrent` and
       `ctx.vault.reseal`, and resolves to how many it sealed. Previous keys alone would keep those values readable,
       but the old key could then never go; core cannot find them itself, since it never knows a plugin's tables
       ([0007](0007-trusted-and-untrusted-plugins.md) point 3).
    5. **Status.** `GET /api/health/secrets` (`errors.read`, as the backups' status) answers how many previous secrets
       are set, how many of core's stored values are not yet sealed with `APP_SECRET`, and whether `rotate-secrets`
       has finished with the current key (`finished`: its last run that left nothing was with it). Plugins' own tables
       are not counted, so `finished` is what covers them. Settings shows a warning while `APP_SECRET_PREVIOUS` is set,
       until it is removed: the count while there is one, else, until `rotate-secrets` has finished, that it is still
       to run, else that the old secret can go.
    6. **No background job.** The values are few (settings, providers, addresses, team members): the console command
       is enough.

13. **`doctor`: one report from the console.** (built 15 November 2026) An operator, or Shade Desk, checks what an
    instance needs with `node console/doctor.mjs [--json]` (`apps/api/src/console/doctor.ts`), in each container whose
    environment they want checked. It reads only (selects, a ping): nothing is written, sealed again or stored, and it
    adds no setting or table. Five checks, each `ok`, `warning` or `failed` with its reason: `env` (the API's own start
    check, `readConfig` in `config.ts`, which `loadConfig` also uses), `url-passwords` (the password in every `*_URL` the
    API reads is URL-safe or percent-encoded; it names the variable, never the value), `redis` (a ping within 3
    seconds), `sealed-values` (up to 20 rows from each store sealed with the vault, point 12.2, opened with `APP_SECRET`
    and then with `APP_SECRET_PREVIOUS`, counted as opened of tried; the database's reach is part of it; two-factor
    secrets and plugins' own tables are not tried) and `backup-key` (`SHADE_BACKUP_KEY` usable when backups are on,
    a failure without it; a warning while backups are off). A missing `APP_SECRET_PREVIOUS` is fine. Exit code 1 when a
    check failed, else 0; `--json` prints `{ ok, checks: [{ name, status, message }] }`. Every message passes through a
    filter that hides the values of the secret variables and the URLs' passwords before it is printed.

## Rejected alternatives
- **Redis optional.** Every plugin and capability using it would need a Postgres fallback, tested both ways. Requiring
  it costs one small container per instance.
- **Redis 8 as the server** (Dimitri, 22 October 2026). Redis 8 is licensed AGPLv3, RSALv2 or SSPL (Redis 7.4
  RSALv2 or SSPL only), so every client would inherit a licence question, which SHADE promises they never have. Valkey
  is BSD-licensed, speaks the same protocol and runs the same commands and Lua, so the drivers and the ports do not
  change.
- **Redis as a store of record.** It is not in the backup, export or erase; persistence settings vary by host; and a
  record split between two stores loses transactions and foreign keys. So kv lives in Postgres too.
- **A second database per plugin** (old 0043 point 7), or a SQLite file per untrusted plugin (old 0044's open idea).
  Loses joins, transactions, privacy and retention across plugins, and the single backup.
- **Postgres-only messaging with LISTEN/NOTIFY.** Each process would hold one extra connection outside the pool,
  notifications sent while a listener is disconnected are lost, payloads are capped at 8,000 bytes, and it gives no
  leases, queues or counters. With Redis required for those, one mechanism is simpler.
- **Rate limits that fail open while Redis is down** (23 October 2026). A limit that lets requests through when it
  cannot count would turn a Redis outage, or an attacker able to cause one, into unlimited password guessing; sign-in
  must never be open without its limit ([0006](0006-accounts-roles-and-permissions.md) point 7). A fallback count in
  Postgres or in each process's memory would be point 2's fallback by another name, untested most of the time. So
  every limited request waits for Redis, and while it is down gets 503; routes without a limit (the content API,
  reading) keep working.
- **Keeping the polling.** Seconds of delay after every switch, and work every few seconds in every process when nothing
  changed.
- **A Redis client in core or the kernel.** Core would depend on one store's client; ports keep the kernel free of it,
  and tests and drivers can swap what is behind them.
- **A raw Redis capability for trusted plugins, now.** A plugin could read another plugin's queue or flush the counters,
  and its data would be outside the backup and privacy's reach. The ports cover what plugins need; a raw capability
  could come later, with a key prefix per plugin (see *Revisit when*).
- **Keeping each loop of later work and sharing only the backoff helper** (point 8): the smallest step, but every new
  kind of later work would still bring its own poller.
- **An outside job runner**, a separate service (point 8): against [0002](0002-an-instance-anywhere-docker-runs.md)'s
  one image.
- **Only documenting backups** (point 9): works when the operator remembers; nothing says when it stopped working or
  whether a backup restores.
- **Backups to the same server's disk** (point 9): a lost server loses them too.
- **Encrypting backups with `APP_SECRET`** (point 9): one leaked value would open both the backups and every stored
  secret.
- **Backing up Redis** (point 9): it holds nothing that can't be rebuilt (point 5); restoring stale leases and counters
  would do harm.
- **Point-in-time recovery (WAL archiving)** (point 9): minutes instead of a day of loss, but it needs Postgres
  configured for it, which a hosted Postgres resource may not allow; possible later for a client who needs it.
- **Copying S3 media into the backup** (point 9): doubles the storage for media that rarely change; the bucket's
  versioning keeps them.
- **Debian's own `postgresql-client`** (point 9): on bookworm it is version 15, and `pg_dump` refuses a server of a newer
  version, so the image takes PostgreSQL's own repository.
- **Copying a client service's volumes into the backup** (point 9): they are the operator's volume backups' to cover.
- **A short-lived signed link straight to the bucket** (point 10). Less load on the API, but the link carries the
  bucket's signature, ends up in the browser's history and in proxies' logs, needs the bucket to be reachable from the
  client's network, and cannot check the parts' hashes on the way.
- **Decrypting on the server, so a download opens without a key** (point 10). It turns any admin session (stolen, or an
  admin who is leaving on bad terms) into a full copy of everyone's personal data in the clear.
- **Showing the backup key in the admin, after signing in again** (point 10): the same exposure one step later.
- **Only the latest backup to download** (point 10): simpler, but the backup a client wants is often the one from before
  a mistake.
- **Uploading a backup in the admin and restoring it there** (point 10). A restore empties the database, so the command
  runs with the API stopped: a button would stop the instance from inside itself and could not say how a half-done
  restore went. It is the most destructive action there is, which a stolen admin session should never reach; the admin
  has no key to open the backup with; and an upload of gigabytes through the admin times out.
- **The backup as the only way out** (point 11): it needs SHADE and the key to read; a client's next system needs
  neither.
- **One JSON file per instance, or CSV everywhere** (point 11): one file cannot stream; CSV cannot hold rich text, trees,
  languages or repeaters. CSV stays where it already is: the forms plugin's submissions.
- **Exporting every table as it is** (point 11): it would carry hashes and secrets, and a new column would leak by
  default.
- **The audit log and entry history in the export** (point 11): the backup holds them; the export is current content.
- **A `.zip` export** (point 11): it needs a zip library; a `.tar` opens on Windows and macOS too, and SHADE writes it
  itself.
- **An import by upload in the admin, now** (point 11.7): gigabytes through the admin time out, and filling an instance
  is not for a stolen session.
- **The WordPress importer in core** (point 11.8): core would name the website plugin's collections, which
  [0007](0007-trusted-and-untrusted-plugins.md) point 3 forbids.
- **Keeping WordPress HTML as an `embed` or as HTML in rich text** (point 11.10): it brings scripts, inline styles and
  broken markup past every check; parsing into nodes keeps the gate in one place.
- **Trying every key for every value** (point 12.1): a key id says which key sealed a value, so nothing is tried in
  vain and the status counts what is left without opening anything. Kept only for `v1` values.
- **Keeping sessions through a rotation** (point 12.2): Better Auth verifies its signed cookies with one secret; keeping
  them would mean handling its cookies ourselves, for a step taken rarely. Everyone signs in again instead.
- **A manifest part listing a plugin's sealed columns** (point 12.4): core would read and write a plugin's tables by
  name, for columns of any shape (a value, a map, JSON); the hook keeps that in the plugin.
- **The WXR file first** (point 11.9): it needs no credential, but reading it needs an XML parser, a new dependency, and
  parsing XML safely (external entities, entity bombs) is a risk of its own. Kept for later, for sites without the REST
  API.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A burst of sign-in attempts passing a limit at once | Each attempt counted in one atomic step on Redis (a Lua script: INCR, then PEXPIRE) | `apps/api/test/http/middleware/protection.auth-limits.test.ts` (on Valkey): "holds under a burst of attempts at once: each one is counted in one statement (unlike GHSA-44jh-23m7-hpcf)"; `shade/test/kernel/protection/protection.test.ts`: "never lets concurrent requests past the limit"; `shade/kernel/coordination/contract.ts` (memory ports and Redis): "counts every hit of a burst once, in a fixed window" |
| A limit given a budget per container, so several containers multiply it | Every limit counts on the instance's Redis, the sandbox bridge's call limit too | `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "still limits $name to $limit, counted across two containers" (`user.account.confirm`, `user.auth.read`, `user.data`, `forms.submit`, `errors.report`, `payments.webhook`), "still limits a plugin route to what it declares, trusted or untrusted, across two containers", "counts a token's budget once across containers (MCP's `token` key)"; `apps/api/test/sandbox/bridge.test.ts`: "limits an untrusted plugin to 600 calls a minute across containers, on one Valkey"; `apps/api/test/routes/user.test.ts`: "limits visitor sign-ins per IP in Redis, shared by every container" |
| A client sending a full budget at the end of one window and again at the start of the next | A sliding window estimated from the previous window and this one, each window's counter kept for two windows | `shade/test/kernel/protection/protection.test.ts`: "allows no double burst at the edge of a window: the previous window still counts, fading out", "keeps each window two windows long on the counters, so the previous one is still there to weigh" |
| Guessing passwords around the limits from many addresses | Per-account limits beside per-address ones; IPv6 by /64; mapped addresses as IPv4 | `protection.auth-limits.test.ts`: "limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in", "is limited per IPv6 /64: a fresh address in the same network gets no new budget", "counts an IPv4-mapped IPv6 address as its IPv4 address"; `apps/api/test/http/middleware/protection.test.ts`: "limits one account however many addresses ask for it" |
| A counter reset by a Redis restart letting a burst through | Counters reset only with Redis; the per-account limits and the window still hold; while Redis is down every limited request is refused with 503, never let through uncounted, and the 503s go to the error log (the lost connection to the console, `[redis]`, once a minute) | `protection.rate-limits.test.ts`: "refuses signing in with 503 before Better Auth sees it, for the team and for users, recorded in the error log", "refuses every other limited route with 503 too, quickly once the connection is known to be down"; `shade/test/kernel/protection/protection.test.ts`: "refuses as UNAVAILABLE, counting nothing, without the counters or while they fail (fails closed)"; `bridge.test.ts`: "refuses every call with 503 while the counters do not answer: never an uncounted call"; `shade/test/features/plugin-manager/server/approvals.test.ts`: "refuses signing in again as UNAVAILABLE while its attempts cannot be counted, before the password is checked" |
| A forged message between containers (a fake "plugin switched" or "restart") | Redis only on the instance's network, with a password; a message only says "re-read", and the process reads the truth from Postgres | `shade/kernel/coordination/contract.ts`: "carries only kind and version: a message says re-read, never the truth"; `test/scripts/deploy-template.test.ts`: "runs Redis with a password, refusing writes when full instead of evicting, and keeping nothing on disk (decision 0003)"; `apps/api/test/bootstrap/restart.test.ts`: "changes nothing for a forged message: the row is the request" |
| A lost message (Redis down while a change is announced) leaving a container on the old plugin switch, roles or Site URL | Postgres holds the change; every container re-reads every 60 seconds, the untrusted plugins' switch every 5 seconds, and everything at once when Redis comes back | `shade/test/kernel/coordination/follow.test.ts`: "catches a lost message with the safety re-read after 60 seconds", "re-reads at once after a reconnect, for the messages it may have missed"; `apps/api/test/bootstrap/runtime.messages.test.ts`: "catches a change whose message was lost, within 60 seconds", "catches a lost message about an untrusted plugin's stop within 5 seconds, while the rest waits for 60", "re-reads at once when Redis comes back, for what it missed meanwhile" |
| A lease lost mid-run, so a schedule runs twice | Schedules and queued jobs are idempotent; a lease is renewed while the work runs and checked before it commits; a full Redis refuses writes (`noeviction`) instead of evicting a lease | `shade/kernel/coordination/contract.ts`: "aborts lost when a renewal fails", "raises the fencing token on every new holder", "marks a due time once across holders, until it expires"; `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back" |
| Work lost when Redis is lost | Queues are re-fed from Postgres outbox rows not marked done; a job out of tries is recorded in Postgres where it belongs | `shade/test/features/queue/server/queue.test.ts`: "sends each job to the queue once while it is in flight, again after an hour, and forgets it once done"; `shade/test/features/forms/server/deliveries.test.ts`: "tries a failing delivery again by itself, and calls it failed only after its last try" |
| A plugin reaching Redis directly (reading another plugin's queue, flushing counters) | No Redis client in the SDK or core; the client only in `apps/api`; a lint rule; untrusted plugins have no network access to it; Redis only on the instance's network, with a password | `test/scripts/redis-imports.test.ts`: "refuses ioredis in shade/plugin-sdk/server.ts", "allows it in the API's Redis driver"; `test/scripts/deploy-template.test.ts`: "publishes no port, the database's least of all" |
| Records kept only in Redis, so a backup or an erase misses them | Everything that must survive is in Postgres (point 1), kv included (point 4); review of each provider against it | Review; for kv: `shade/test/features/kv/server/kv.test.ts`: "exports and erases a user's keys with the user account", "backs up a trusted plugin's keys when it is uninstalled, then deletes them, and nobody else's" |
| A plugin reading or clearing another plugin's cached values | Keys and own tags by the plugin core made the context for (`pluginOf`), never one it names; content tags only core clears | `shade/test/features/cache/server/cache.test.ts`: "keeps each plugin's values and tags to itself", "refuses a plugin without the cache capability, core's own contexts and a context a plugin made up", "refuses content tags it may not clear and tags that are not one" |
| A plugin's cache serving content that changed, in this or another container | Content tags cleared on every content event as one Redis write; a value read before a change is never kept as current; every value expires within a day | `cache.test.ts`: "clears an entry's and its collection's tags when it is saved, published, unpublished, trashed, restored or a version comes back, from another container", "clears `media` when a media item changes and `site` when the site settings do", "wraps a read: runs it once, keeps null too, and never keeps what a clear during the read made stale" |
| A plugin filling Redis's memory through its cache | At most `maxKeys` values of at most `maxValueBytes` each, the oldest written dropped past it; every value with an expiry | `cache.test.ts`: "keeps to the plugin's quotas …", "gives every value an expiry …"; `shade/kernel/coordination/contract.ts`: "keeps at most a group's limit of values, dropping the oldest written" (memory ports and Redis) |
| A plugin or a save broken by Redis being down | The cache reads as a miss and its writes and clears do nothing, logged | `cache.test.ts`: "reads as a miss when Redis does not answer, and never breaks the plugin or a save; it logs" |
| A content clear lost while Redis was down, so a stale value is served once it answers again | The container owes it and moves the content epoch on at its next cache call or within 5 seconds: every value misses once | `cache.test.ts`: "never serves what a content clear lost while Redis was down would have cleared …", "makes good a lost content clear with the retry alone …"; `apps/api/test/bootstrap/follow.test.ts`: "makes good a content clear of the plugins' cache owed while Redis was down every 5 seconds …" |
| A job for later held only in Redis, lost with it (point 8) | A waiting job is a row until it is due; Redis holds only what is due | `queue.test.ts`: "keeps a job for later in Postgres until it is due (decision 0003 point 8)" |
| A moved reminder sent at its old time too (point 8) | One waiting job per key, replaced by the next | `queue.test.ts`: "keeps one waiting job per key, replaced by the next, and takes it back (decision 0003 point 8)"; `shade/test/features/notify/server/notify.test.ts`: "waits on the queue with its time and key, moved and called off with it, and is sent by its job when due (decision 0003 point 8)" |
| A person's data kept in finished jobs (point 8) | A finished job's data is cleared; finished jobs are purged after their period | `queue.test.ts`: "purges finished jobs after 7 days, never waiting ones (decision 0003 point 8)" |
| An email sent after its person was erased (point 8.2) | Its job sends only while its log entry still waits | `shade/test/features/email/server/email.test.ts`: "does not lose an email when the provider is down: it tries again later, then gives up" (an entry erased while it waits is not sent) |
| A plugin queuing work it may not, or another plugin's (point 8.4) | `enqueueJob` only from the plugin's own context, with the `queue` capability, for its declared jobs; each runs as the plugin | `shade/test/features/queue/server/plugin-jobs.test.ts`: "refuses core's own contexts, a plugin without the capability, and a job the manifest does not have", "runs a job the plugin asked for in its change later, as the plugin's own actor, once it is due" |
| A backup read by whoever gets the bucket (it holds personal data) (point 9.3) | Encrypted before upload with a key that never goes to the bucket; the bucket the client's own, in the EU | `shade/test/features/backups/server/crypto.test.ts`: "writes what it holds as ciphertext, with a salt of its own each time"; `shade/test/features/backups/server/backup.test.ts`: "stores the dump and the media tar encrypted, then a manifest that says what is in them" |
| A stolen bucket key deleting the backups (point 9.4) | Object lock advised; the alert when no good backup is younger than 26 hours | `backup.test.ts`: "raises no alert while a good backup is younger than 26 hours, and one when the last good one is older" |
| A half or failed dump kept as a good backup (point 9.2) | A child's error makes the stream throw; the manifest goes last; a failed run deletes nothing | `backup.test.ts`: "stores nothing as good when the dump fails, records why without secrets, and says so in the status and the alert", "deletes the backups past retention only after a good one is stored, and clears unfinished folders a day old" |
| A restore over a live database by mistake (point 9.6) | Refused unless empty; `--replace` refused while a worker is alive, then asks for the instance's address typed back | `apps/api/test/console/restore.test.ts`: "refuses a database that is not empty, and with --replace asks for the instance's name before it empties anything", "with --replace refuses while a worker wrote its heartbeat in the last two minutes, before it asks or empties anything" |
| A tampered backup restored (points 9.3 and 9.6) | SHA-256 of each stored part in the manifest, checked before restore; AES-GCM frames refuse altered, moved or cut data | `crypto.test.ts`: "refuses another key, a changed byte, a cut part, frames out of order and what is not a part"; `shade/test/features/backups/server/rehearsal.test.ts`: "checks a backup through, and refuses one whose part was changed, cut or taken away"; `restore.test.ts`: "does not touch the database when the backup does not check out, even with --replace and the right name" |
| A restore bringing back erased personal data (point 9.6) | Erasures after the backup listed for an admin to redo, the instance left in maintenance mode; backups expire by retention | `restore.test.ts`: "with --replace and the name typed back, empties the database, restores, and lists the erasures made after the backup"; `rehearsal.test.ts`: "lists the erasures made after a moment, for an admin to do again" |
| The rehearsal reaching the live database (point 9.7) | Its own address, refused when it is the instance's database; a scratch database that holds anything is refused and left as it was | `apps/api/test/config.backups.test.ts`: "give the rehearsal its scratch database and the backup before migrations by default, and refuse a scratch database that is the one in use"; `rehearsal.test.ts`: "refuses a scratch database that holds something, and leaves it as it is" |
| Back up now used to start backups over each other (point 9.8) | Settings rights only; refused while a backup runs or one is asked for; the job takes the scheduled run's lease | `shade/test/features/backups/server/manual.test.ts`: "asks for a backup once, audited, and refuses an editor, an instance with no target and a second asking", "has the worker take the backup as the system under the scheduled backup's lease, and wait while that lease is held" |
| SHADE's database user doing more than it needs (point 9) | The role `shade` is no superuser and cannot create databases or roles | `test/scripts/deploy-template.test.ts`: "connects SHADE as a role that is not a superuser, made by an init script, and keeps the bootstrap superuser to itself (decision 0003 point 9, step 3)" |
| A stolen admin session downloads a backup (point 10.2) | Signing in again with the password and a second factor; a five-minute ticket for one backup, in its session | `shade/test/features/backups/server/download.test.ts`: "lists the good backups in the bucket, and asks for a second factor that is set up", "streams the backup its ticket was given for, and ends the stream with an error when a part does not match its manifest"; `shade/test/features/team/server/take-data.test.ts`: "binds a ticket to its kind and its options, takes it once, and checks what to take before signing in again"; `apps/api/test/http/controllers/take-data.test.ts`: "refuses editors, tokens and other sites, and answers 404 for another kind and where backups are not set up" |
| An admin takes everyone's data (point 10) | The file is encrypted and the key is not in the admin; admins only; every download audited and emailed to all admins, refused until email is set up | `download.test.ts`: "stays with the admin role: never a custom role's, a plugin's, an automation token's or MCP's", "streams the backup as it is in the bucket, with a README and no key, audited with the IP hashed"; `take-data.test.ts`: "refuses every core kind to editors, to tokens and to plugins: each kind's action decides", "refuses until email is set up, so every admin is always told" |
| A downloaded file left on a laptop (point 10.3) | Encrypted with a key that is not with it | `crypto.test.ts`: "refuses another key, a changed byte, a cut part, frames out of order and what is not a part" |
| The bucket's keys leaking to the browser (point 10.3) | The API streams the parts; no signed link, no key in any answer | `take-data.test.ts` (the API's): "lists, confirms and streams the .tar to an admin, as a file to save with its size"; `download.test.ts`: "streams the backup as it is in the bucket, with a README and no key, audited with the IP hashed" |
| A part changed in the bucket handed over as good (point 10.3) | Each part's size and hash checked while it streams; a mismatch ends the download with an error | `download.test.ts`: "streams the backup its ticket was given for, and ends the stream with an error when a part does not match its manifest" |
| Downloads used to load the server or the bucket (point 10.6) | One at a time per instance, five a day | `take-data.test.ts`: "makes one of each kind at a time, gives the lease back when a stream ends or fails, and allows five a day" |
| A changed or forged file given to `restore --from` (point 10.7) | Each part's hash and every encrypted frame checked with the instance's key before the database is touched; a file not made with that key does not open | `restore.test.ts`: "refuses a file that is no tar, one cut short, and a changed part, before the database is touched", "checks and restores from the file with no bucket at all, as from the bucket" |
| A stolen admin session exports everyone's data (point 11.5) | Sign in again (password and second factor, five-minute ticket); no tokens; admins only; audited and emailed to all admins; five a day | `shade/test/features/instance-export/server/export.test.ts`: "stays with the admin role: never a custom role's, a plugin's, an automation token's or MCP's", "asks for a second factor that is set up and the right password, and takes a ticket only once, in its session", "runs five times a day at most; one that stops part way counts and frees the lease", "refuses until email is set up, so every admin is always told"; `e2e/tests/take-data.spec.ts`; the access sweep (`apps/api/test/sweep/access-table.ts`) |
| Secrets or password hashes in the export (point 11.3) | An allow-list of columns per kind; plugin settings marked secret stripped by core | `export.test.ts`: "streams a .tar whose files match the manifest, holds the content and no secret, and is audited before the first byte" (a fixture with known secrets, searched for in the export) |
| People or secrets in a content export (point 11.12) | The instance export's allow-lists; the content scope writes no team, users, submissions or plugin data; console only | `shade/test/features/instance-export/server/content.test.ts`: "holds the content and settings, and no person or secret" (people and secrets seeded and searched for byte for byte), "is the console's only"; `apps/api/test/console/export.test.ts` |
| A plugin's export writing outside its folder (point 11.4) | Relative paths of plain parts, each once, checked against the first pass | `export.test.ts`: "refuses a path outside the plugin's folder or written twice, and a file that differs the second time" |
| An export left on a laptop (point 11.6) | Not encrypted by design; the screen and the email say so; the encrypted backup stays the way to keep a copy | none |
| An erased person coming back through an import (point 11.7) | The import lists erasures made after the export, as restore does | To be built |
| A changed export file given to the import (point 11.7) | Every file's SHA-256 against the manifest before anything is written; an empty instance only | For a content export (point 11.12): `shade/test/features/instance-export/server/import.test.ts`, "refuses a file that differs from its manifest, or holds more, before anything is written", "loads into an empty instance only, from the console only, as an admin"; an instance's export: to be built |
| A content export carrying content that harms (an SVG with script, a disguised file, entries the checks refuse) (point 11.12) | Its media through every check of an upload; every entry through its collection's schema, json checks and reference checks; settings through their own services | `import.test.ts`, "gives the same entries, media and settings…"; the media and entries tests of `uploadMedia` and the save checks |
| Scripts or event attributes in imported HTML (point 11.10) | Parsed into tree nodes and rich text through allow-lists; `validateTree` refuses `script`, `on*`, `javascript:` and `srcdoc`; no `embed` nodes | `packages/tree/test/validate.test.ts`, `packages/tree/test/validate.rules.test.ts`, `packages/tree/test/urls.test.ts`; the importer's own to be built |
| A hostile WordPress site answering the REST API (huge or malformed JSON, redirects elsewhere) (point 11.9) | `pluginFetch`'s size cap and redirect checks; each item checked against a schema before it is used | To be built |
| The application password leaking (point 11.9) | A secret setting sealed with the vault, sent only to the site's origin over https, never in the audit or error log; the admin is told to revoke it after the move | To be built |
| SSRF through media URLs (point 11.9) | Only the origin of the site setting, through `pluginFetch`: public addresses, pinned, redirects checked hop by hop | `shade/test/kernel/outbound.test.ts`, `shade/test/features/plugin-manager/server/network.test.ts` |
| A harmful media file (SVG with script, a disguised type) (point 11.10) | `uploadMedia` sniffs the type, checks SVG and applies the size limits | `shade/test/features/media/server/media.test.ts`, `shade/test/features/media/server/svg.test.ts`, `shade/test/features/media/server/sniff.test.ts` |
| Imported redirects sending visitors elsewhere (point 11.10) | Redirects made only from old permalinks to paths on the site | To be built |
| A replaced `APP_SECRET` still opening what is stored, because old values are never sealed again (point 12) | `rotate-secrets` seals everything again with the current key, plugins' own values through `onSecretsRotated`; Settings warns while `APP_SECRET_PREVIOUS` is set | `shade/test/features/plugin-manager/server/secrets-rotation.test.ts`: "seals core's stores and the plugins' own values again, once, and audits it as the system"; `shade/test/features/team/server/secrets-rotation.test.ts`: "keeps asking for and accepting the code with the old secret in APP_SECRET_PREVIOUS, until it is sealed again"; `e2e/tests/health.spec.ts`: "warns on Settings while APP_SECRET_PREVIOUS is set, with what is left to seal again" |
| A value opened with the wrong key during a rotation | Each `v2` value names its key; GCM refuses any other; a value no key opens is left and counted, never replaced | `shade/test/kernel/vault.test.ts`: "opens what a previous key sealed, v2 by its key id and v1 by trying the keys in order", "seals again with the current key only what an older key sealed, and says which are current without opening them" |

## Consequences
- Every instance runs one more container; the budget in [0002](0002-an-instance-anywhere-docker-runs.md) has it. The
  deployment template and the development and test compose files have Valkey, and the test suites a Redis for the tests
  that need one.
- A Redis client (`ioredis`) is a dependency of `apps/api` only.
- The plugin SDK offers the providers built on the ports (leases, the queue, messages, counters, kv), never Redis itself
  ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- The retention kind `request-protection` covers idempotency keys only; rate-limit counters expire in Redis at most two
  windows after their first hit.
- A Redis outage refuses every rate-limited request (sign-in, the user API, plugins' limited routes, the
  sandbox's calls) with 503 until it is back; the content API and other unlimited routes keep answering.
- One place to watch for work that is late or failing, one backoff, and no pollers beside the queue's own (point 8).
  Email and notify changed their tables without a migration of old rows, no instance being in production.
- An instance can show it is recoverable, and a client leaving can be handed, or download, a backup that is known to
  restore, then restore it on a server of their own with `restore --from`. The console's `handover` stays for
  operators.
- The image carries the PostgreSQL client tools (a few MB), matched to the template's Postgres major version (18).
  Run by hand, not by the tests: `pnpm s3:check` against AWS S3, R2 and RustFS, a Docker build, and `pg_dump` and
  `pg_restore` against a real database.
- The API carries a download's or an export's bytes: a few gigabytes take as long as the connection needs; the limits
  are per instance and per day, not per size. A large export holds one read-only transaction open while it streams.
- [0001](0001-what-shade-is.md) point 7 is real for content: a client leaves with files any developer can read, beside
  the backup. Plugins can opt in to a readable shape; without it they still appear, as their raw tables.
- New actions `backups.download` and `instance.export` (admin only) and two emails; later `wordpress-import.run`, an
  official plugin, the `import` half of the manifest part `export`, a console command and a server entry in the website
  plugin. No new dependency: the tar writer is SHADE's own and the REST API answers JSON; reading WXR files later needs
  an XML parser, asked for then.
- `APP_SECRET` can be replaced (point 12): one more variable (`APP_SECRET_PREVIOUS`), one more console command
  (`rotate-secrets`), a manifest part (`onSecretsRotated`) and four methods on the vault. Replacing it signs everyone out
  once, and the old secret is kept as long as backups taken before the change are. No new dependency.

## Revisit when
- Better Auth verifies signed cookies with more than one secret: then sessions could survive a rotation (point 12.2).
- A plugin needs data outside Postgres: then a data source ([0005](0005-collections-fields-languages-and-media.md)), not
  a second database.
- Redis's memory shows in the small-server budget.
- A host can't run Redis next to the instance (a managed Redis then, on the instance's private network).
- A trusted plugin needs Redis itself, beyond the ports: a raw capability with a key prefix per plugin, never across
  prefixes, with its own record.
- A client needs less than a day of possible loss: then point-in-time recovery.
- A database grows past what a nightly dump does in an hour.
- Moving between hosts needs more than a restore: then the import of an export (point 11.7).
- The survey of clients' WordPress sites is done: points 11.8 to 11.11 are rewritten around it before Part 2 is built.
- A site's REST API is switched off: the WXR file, once an XML parser is approved.
- An untrusted plugin needs a cache beyond kv with `ttlMs`: the bridge's `cache.*` behind the same capability (point 3).

## History
- 21 October 2026: accepted; point 3 settled with Dimitri (who takes a schedule's lease, and what `croner` does); paths
  and names follow naming pull requests 2 and 3.
- 22 October 2026: Redis built: `REDIS_URL` required, the ports on every request's context, the lint rule, Redis in the
  compose files and the deployment template (points 2 and 3).
- 22 October 2026: Valkey as the server, Redis 8 rejected for its licence (point 2).
- 22 October 2026: leases used: schedules on the worker container role through the `Scheduler`, the advisory locks of
  schedules gone; cron schedules on the same leases, the `site` message carrying the time zone (points 3 and 6).
- 22 October 2026: messages replace polling (points 3 and 6).
- 22 October 2026: kv in Postgres built, untrusted plugins' moved from `uploaded_plugin_data` (point 4).
- 23 October 2026: every rate limit on the counters, failing closed; `rate_limits` dropped (points 3 and 6).
- 31 October 2026: the queue used for core's own work first, fed from `queue_outbox` (point 3).
- 4 November 2026: later work on one queue accepted and built (point 8; was 0026).
- 11 November 2026: backups with a tested restore accepted and built in three steps (point 9; was 0035): the engine;
  restore, rehearsal, the backup before migrations and the Backups card; then media keys, Back up now, handover, side
  containers' data left to the operator, and a database user that is no superuser.
- 11 November 2026: downloading a backup from the admin accepted and built (point 10; was 0040), with `--from` for the
  restore command (points 9.6 and 9.9).
- 11 November 2026: maintenance mode added `--replace`'s worker check and the restored instance starting closed (point
  9.6; [0002](0002-an-instance-anywhere-docker-runs.md) point 16).
- 11 November 2026: the download's audit entry keeps the IP as a keyed hash
  ([0019](0019-errors-alerts-and-security-testing.md) point 12; point 10.5).
- 11 November 2026: exporting an instance and importing from WordPress accepted (point 11; was 0044); the export moved
  before the first release, Part 2 waiting for a survey of clients' WordPress sites; the export (points 11.1 to 11.6)
  built.
- 12 November 2026: Postgres 18 (18.6) in place of 16, supported until November 2030: the deployment template (its
  database and the rehearsal's, pinned by digest), the compose files and the image's `pg_dump`
  (`POSTGRES_CLIENT_MAJOR`). The 18 image keeps its data in `/var/lib/postgresql/18/docker`, so every volume mounts at
  `/var/lib/postgresql`. New databases get data checksums.
- 12 November 2026: backup downloads and exports refused until email is set up, so every admin is always told (points
  10.5 and 11.6).
- 13 November 2026: 0026, 0035, 0040 and 0044 folded in (points 8 to 11); statuses and paths checked against the code.
- 14 November 2026: the plugins' cache built on the cache port, cleared by content events through tag versions, with
  the `cache` capability (point 3).
- 14 November 2026: rotating `APP_SECRET` accepted and built (point 12): previous secrets for reading, key ids in sealed
  values, `rotate-secrets` with the plugins' `onSecretsRotated`, and the status on Settings.
- 15 November 2026: `doctor` built (point 13), read-only; `REDIS_URL`'s database is no longer repeated in its error.
- 15 November 2026: the backups' settings are stored in their own table, `backup_settings` (point 9; migrations 0062
  and 0063, [0049](0049-what-belongs-in-core.md) batch S4).
- 16 November 2026: the host of the client's programs is `shade-programs` (was `shade-services`; [0002](0002-an-instance-anywhere-docker-runs.md)
  point 14).
- 16 November 2026: core clears an entry's cache tags as an immediate subscriber of its events (point 3; [0051](0051-one-event-bus.md), P2b part 2).
- 17 November 2026: plugins' OAuth2 tokens are a store of core's that `rotate-secrets` seals again (point 12.2; [0049](0049-what-belongs-in-core.md) point 9.9, batch C2).
- 18 November 2026: the key of erased people's objections to list mail is one of the sealed values `rotate-secrets` seals again (point 12; [0010](0010-services-shade-gives-plugins.md) point 31.6).
- 18 November 2026: one way a copy of the instance's data leaves it (F4a): signing in again, the ticket (now bound to the kind too), the limits per kind, the audit entry `data.taken` and the email are written once, in the team's `take-data.ts`, and the backup is its first kind; the routes `/api/backups/download/…` and `/api/backups/:id/download…` were replaced by `/api/instance/data/:kind/…`, with no alias (nothing is live before 0.1.0), and the audit action `backups.download` by `data.taken`. The file and the action `backups.download` are unchanged, so `restore --from` reads a download as before (point 10).
- 18 November 2026: the instance export and the audit log export moved onto the one way out (F4b and F4c): kinds `instance` and `audit`, one dialog for every kind, the routes `/api/instance/export/…` and `/api/audit/export/…` replaced by `/api/instance/data/:kind/…` with no alias, and the audit action `instance.export` by `data.taken` (points 10 and 11.5 to 11.6; [0019](0019-errors-alerts-and-security-testing.md) point 12). The action `instance.export` and the export's format are unchanged.
- 18 November 2026: the instance export has no `forms/` section: forms left core for the forms plugin, whose submissions travel as a plugin's own data; the rate-limit and export-count lines no longer name forms (batch E3a).
