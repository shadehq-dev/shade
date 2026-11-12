# 0045 — Usage limits per instance

**Status: Accepted** (11 November 2026; proposed the same day). Built (11 November 2026). Builds on [0002](0002-an-instance-anywhere-docker-runs.md) (point 1, an
instance anywhere Docker runs; point 11, the small-server budget; the deploy template's container limits),
[0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) (point 5, Redis holds only work in flight, and its
counters), [0010](0010-services-shade-gives-plugins.md) (points 18 and 21, plugins' kv and private files with their
quotas), [0019](0019-errors-alerts-and-security-testing.md) (point 7, the alert rules),
[0024](0024-a-host-for-client-code.md) (a client's services, each with its own limits) and
[0001](0001-what-shade-is.md) (points 7 and 8: a client can always leave; one instance per client). It amends 0019
(point 7, a `limits` rule) in the pull request that builds it.

## Context
Several instances often share one server: one Coolify server, say, with an instance per client. One client who uploads
100 GB of video or keeps a plugin busy sending email can fill the disk or the outgoing mail's reputation for all of
them. An operator also wants to sell plans: 5 GB and 3 team members, or 50 GB and 20.

What exists today:
- **Containers** have memory, CPU and process limits in the deploy template (`deploy/compose.yml`: 512 MB, 1 CPU and
  256 processes for Postgres and the API's roles, 128 MB for Redis, which runs with `--maxmemory 64mb` and
  `noeviction`). The volumes (`postgres`, `data`) have no size limit.
- **One upload** is at most 20 MB, or 100 MB for video and audio (`MAX_UPLOAD_BYTES`, `MAX_PLAYABLE_UPLOAD_BYTES`,
  `shade/features/media/shared/media.ts`). Nothing limits the total. Each media row keeps its `size`, and each variant
  its own `size` in `variants` (`shade/features/media/server/media.sql.ts`).
- **Plugins' private files** are at most 25 MB each and the plugin's declared `maxBytes` in total, checked in the
  write's transaction under a lock per plugin (`PLUGIN_FILE_MAX_BYTES`, `shade/features/files/server/files.ts`; rows
  with `size` in `plugin_files`).
- **Plugins' kv** has quotas per plugin: `maxKeys` (10,000 by default, at most 100,000) and `maxValueBytes` (256 KB, at
  most 1 MB), from the `kv` capability and agreed by an admin (`shade/features/kv/server/kv.ts`, `manifest.ts`).
- **Rate limits** count per address, account, user or token in Redis (`apps/api/src/http/limits.ts`,
  `shade/kernel/protection/protection.ts`). They stop bursts. None counts what an instance uses in total.
- **Email** goes through `sendEmail` (`shade/features/email/server/email.ts`), and every email is a row in
  `email_log`, indexed on `created_at`. Nothing limits how many a day.
- **Queued jobs** wait in `queue_outbox` until done; a partial index covers the unfinished ones
  (`queue_outbox_due_idx`, `shade/features/queue/server/queue.sql.ts`). Nothing limits how many.
- **Configuration** is read only in `apps/api/src/config.ts`. `SHADE_PLUGIN_APPROVAL` is the pattern for a switch
  "read only from the environment, never from the database, so an admin session can't switch it on".
- **Alerts** are 13 rules in `ALERT_RULES` (`shade/features/errors/shared/errors.ts`), checked every minute by
  `shade/features/errors/server/alerts.ts`, emailed to every active admin at most once per rule per hour.
- **Services** run by shade-services declare their own CPU, memory, disk and process limits (0024).

So an instance has no limit on what it stores or sends, only on how fast and how large one thing is.

## Decision
1. **Limits are the operator's, in the environment.** Each is an env var, read in `apps/api/src/config.ts`, empty by
   default, and empty means no limit:
   - `SHADE_LIMIT_STORAGE_MB`: media (originals and variants) plus plugins' private files;
   - `SHADE_LIMIT_DATABASE_MB`: the database's size, as Postgres reports it (`pg_database_size`);
   - `SHADE_LIMIT_ENTRIES`: entries in every collection, plugins' own included;
   - `SHADE_LIMIT_TEAM_MEMBERS`: active team members (API tokens are not team members and do not count);
   - `SHADE_LIMIT_USERS`: users;
   - `SHADE_LIMIT_EMAILS_PER_DAY`: emails sent, per day in the site's time zone;
   - `SHADE_LIMIT_QUEUED_JOBS`: jobs waiting or running;
   - `SHADE_LIMIT_API_REQUESTS_PER_MONTH`: requests to the content API and the user API, counted only (point 5).
   No admin screen, setting or token raises a limit. The admin only reads them.
2. **They are not licence keys.** Nothing is signed, nothing calls home, nothing names a plan or a seller. A limit is
   a number the server's environment holds; whoever runs the server can change or remove it, and a client who leaves
   (0001 point 7) runs without any. The code stays Apache-2.0 with no limit built into it.
3. **Kv keeps its quotas.** Plugins' kv quotas (0010 point 18) and private files' `maxBytes` (point 21) stay per plugin
   and stay what the admin agreed to. Kv counts toward the database size; private files toward storage as well as
   their plugin's `maxBytes`.
4. **At the limit, new things are refused; nothing is ever deleted.** The refusal is a `CONFLICT` with a key
   (`limits.errors.<limit>`, 0029), whose text names the limit and says "Ask whoever runs your server to raise it".
   - Storage: new media uploads, crops and private files are refused.
   - Database size: what the team creates is refused (entries, media, team members); visitors' writes (form
     submissions, orders, sign-ups under the users limit) go on, so a full database never loses a customer's order.
   - Entries, team members, users: creating one more is refused; a sign-up on a frontend gets the key, so the site
     can say so.
   - Emails: an email over the day's limit is logged as `limited` in `email_log` and not sent. SHADE's own account
     and security emails (sign-in, resets, alerts) always go.
   - Queued jobs: adding a job is refused. Jobs already waiting run.
   Reading, editing, publishing and deleting always work. Deleting is how a client makes room. A limit lowered below
   what an instance already has refuses only what is new.
5. **API requests are counted, never refused.** Refusing a site's visitors would take a client's site down for a
   number. Each container counts in Redis, one counter per hour (`<REDIS_PREFIX>usage:requests:<hour>`, one `INCR`);
   the worker adds them into Postgres every 5 minutes. Over the limit it warns and alerts only. The rate limits stay
   what stops a flood.
6. **Counted cheaply.** No full scan on a request:
   - In the write's transaction, under an advisory lock per limit (as private files do today): storage (a `sum` over
     `media` and `plugin_files`, with the write's own bytes added), team members and users (a `count` on an index).
   - From a snapshot the worker takes every 5 minutes, in one small table (`limit_usage`: limit, used, taken at):
     the database size, entries (a `count` per collection's table), emails today (`email_log` by `created_at`),
     queued jobs (`queue_outbox` on its partial index) and API requests. A check against the snapshot may let a few
     minutes' worth past the limit; that is accepted.
   - A new part, `features/limits` (not `features/usage`, which is the "who uses this?" registries): each part that
     owns what is counted registers its count, as media users are registered today, and asks
     `assertRoom(ctx, limit, adding)` before it writes.
7. **Warn at 80%.** At 80% and at 100% of any limit the admin shows a banner to team members who may read settings,
   and a new alert rule, `limits`, raises an alert once per limit and level per day (0019 point 7).
8. **The operator sees it too.** The metrics (0033 point 4) get a gauge per limit, `shade_limit_used` and
   `shade_limit_max`, so the operator watches every instance without being an admin of any.
9. **A Usage card on Settings.** Each limit as used, its maximum and a bar; "No limit" where none is set; when the
   snapshot was taken. Text: "Set by whoever runs your server." No button.
10. **Left to Docker, Coolify and the bucket:** CPU, memory and processes (the template's limits, 0002 point 11),
    disk quotas on volumes where the host's filesystem has them, a bucket's own quota with `STORAGE_DRIVER=s3`, and
    services' limits (0024). SHADE does not measure what the host already limits better.

## Rejected alternatives
- **Limits in the database, set in the admin.** An admin of a client could raise their own plan. The environment is
  the operator's; the database is the client's.
- **A signed plan file or a licence server.** That is a licence key, which 0001 rules out, and it fails when the
  seller is gone.
- **Deleting the oldest to make room.** It loses client data without anyone deciding to.
- **Counting on every request with a full scan.** A `sum` over every collection's table on each write gets slower as
  the instance grows, which is the opposite of what a limit is for.
- **Refusing API requests over a monthly limit.** It takes a client's site down; point 5.
- **Measuring disk per volume in SHADE.** The host knows its disks; SHADE would only guess.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| An admin raises their own limit | Limits only in the environment; no route writes them | `apps/api/test/config.test.ts`: "reads each limit from the environment only, empty or missing for none"; `apps/api/test/sweep/access-table.ts`: `GET /api/settings/usage`, the only route |
| One instance fills the shared disk with media | `SHADE_LIMIT_STORAGE_MB`, checked in the upload's transaction under a lock | `shade/test/features/media/server/media.test.ts`: "refuses an upload past the storage limit and keeps what is there; deleting makes room (decision 0045)" |
| Parallel uploads pass the limit together | One advisory lock per limit, as private files today | `shade/test/features/limits/server/limits.test.ts`: "counts team members exactly: a new or reactivated one past the limit is refused, nothing is removed" (the same lock and live count as storage) |
| A plugin floods email from the instance's address | `SHADE_LIMIT_EMAILS_PER_DAY`; over it, logged as `limited`, not sent | `shade/test/features/email/server/email.test.ts`: "logs mail over the day's limit as limited and sends it not, but always sends SHADE's own account and security mail (decision 0045)" |
| The limit blocks a password reset or an alert | SHADE's own account and security emails are exempt | the same test |
| A plugin's kv fills the database | Kv quotas per plugin; the database size limit | `shade/test/features/kv/server/kv.test.ts`: "keeps to its quota" |
| A full database loses a visitor's order | Visitors' writes go on at the database limit; only the team's are refused | `shade/test/features/limits/server/limits.test.ts`: "holds the database limit against the team only, never a visitor, a plugin or the system" |
| A lowered limit deletes data | Nothing is ever deleted; only new things are refused | `shade/test/features/limits/server/limits.test.ts`: "counts team members exactly…"; `shade/test/features/users/server/users.test.ts`: "refuses a sign-up past the users limit with its key, and keeps every account (decision 0045)" |
| Limits used to lock a client in | No keys, no call home; empty means none; the client leaves with an instance without limits | no test: the code holds no plan |

## Consequences
- An operator can host several clients on one server and sell plans, with a number per env var.
- A client sees what they use and why something was refused, and can make room by deleting.
- One new part (`features/limits`), one table (`limit_usage`), eight env vars, one alert rule, two gauges, a Settings
  card and texts in en and nl.
- Media, files, entries, the team, users, email and the queue each call `assertRoom` before they write.
- Counts from the snapshot can run a few minutes behind; storage, team members and users are exact.

## Answered (11 November 2026)
Dimitri accepted every proposed answer on 11 November 2026.

1. **API requests:** counted and shown only, never refused? [Yes: refusing takes the client's site down.]
2. **Database size:** refuse only what the team creates, and let visitors' form submissions and orders through?
   [Yes, with the alert at 80% and 100%.]
3. **Emails:** SHADE's own account and security emails exempt from the daily limit? [Yes.]
4. **The Usage card:** for team members who may read settings, or admins only? [Those who may read settings.]
5. **Hard or soft at 100%:** refuse at 100%, or allow 10% more first? [Refuse at 100%; the 80% warning is the grace.]

### Delayed or declined, and why
- Declined: refusing API requests at a limit. It would take the client's site down; they are counted and shown only.
- Declined: a 10% grace above a limit. The warning at 80% is the grace.
- Declined: refusing visitors' form submissions and orders when the database is full. Losing a customer's order is worse; the alerts at 80% and 100% tell the operator.
- Left to the host: CPU, memory, disk quotas on volumes and bucket quotas. Docker, Coolify and the bucket do them better.

## As built (11 November 2026)

Every point, in one pull request, with migration `0044_limits_usage`. Where the code is: `shade/features/limits/README.md`.

1. **The limits**: read in `apps/api/src/config.ts` (a whole number from 1, or empty) and handed to core at start by `server.ts`
   (`setLimits`), in every container role. Core keeps them in memory; nothing stores or writes them.
2. Nothing signed, nothing called.
3. Kv and private files keep their quotas; private files count toward storage too.
4. **Refusals**: `CONFLICT` with `limits.errors.<limit>`, the texts in `features/limits/admin/locales`.
   - Storage: media uploads (originals and variants), a replaced or cropped file (only what it grows by) and private files (only what a
     replacement grows by).
   - The database: `assertTeamRoom` refuses entries, media and team members created by the team's roles (`admin`, `editor` with its custom
     roles, `ai`, and their tokens); plugins, services, the system and visitors go on.
   - Users: Better Auth's `databaseHooks.user.create.before` refuses with **409** (`LIMIT_USERS`, `limits.errors.users`): with a 403 Better
     Auth answers with its made-up success for an address already taken, so the site would never know.
   - Emails: logged as `limited` with no recipient sent to; `SendEmailResult.limited` says so, a planned `notify` ends `skipped` with
     `limited`. Exempt: mail with a link and core's own sources `alerts`, `test`, `invitation`, `password-reset`, `email-change`,
     `user-accounts`, `backups` and `plugins` (the plugins' approval mail), never a plugin's own mail.
   - Queued jobs: a **plugin's** `enqueueJob` is refused. Core's own jobs (form deliveries, email, search, webhooks) are not: refusing them would
     lose a visitor's submission, which point 4 rules out for the database too. They count toward the limit.
5. **Requests**: `countRequests()` (`apps/api/src/http/middleware/usage.ts`) on the content API and the user API, one `hit` on the counters
   port per request (`usage:requests:<UTC hour>`, kept 3 hours). The snapshot writes each hour's count as a row (`period` the hour, the larger
   count kept, so taking it twice never counts twice) and keeps 62 days; the month is those rows added up, by UTC month.
6. **Counting**: `registerUsageCount(limit, part, count)` per owning part (`limit-counts.ts` in media, files, entries, team, users, email and
   queue); `assertRoom(db, limit, adding)` takes `pg_advisory_xact_lock` per limit for storage, team members and users and counts live, the
   others read the snapshot. The snapshot is the core schedule `limits.snapshot`, every 5 minutes on the worker. Entries are counted over every
   collection's main table; emails today in the site's time zone, as `sent`, `retrying`, `bounced` or `complained`.
7. **Warnings**: `LimitsBanner` on every screen (both layouts) for `settings.read`, asked every 5 minutes; the `limits` alert rule
   (`limitsToAlert`) marks each limit and level once a day in `limit_usage` (`period` `alert`).
8. **Metrics**: `shade_limit_used` and `shade_limit_max` (label `limit`), the maximum only where one is set, from the worker's metrics.
9. **The Usage card**: `UsageCard` in Settings (`#usage`, in the settings search too), from `GET /api/settings/usage` (`settings.read`; an
   automation token with it too).
10. Nothing measured that the host limits.

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
- 11 November 2026: built; 0019 point 7 gained the `limits` rule.
- 12 November 2026: core review R5. A snapshot older than two rounds (10 minutes), or taken before email's day began,
  is not trusted: the limit is counted live until the next one. The users limit is counted again, under its lock, once
  the new user is in the table, so two sign-ups cannot both take the last room. An alert level raised that day is not
  raised again, nor 80% after 100%, however often the use moves between them.
