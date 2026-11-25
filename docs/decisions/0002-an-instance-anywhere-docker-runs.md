# 0002 — An instance: one business, one image, Postgres and Redis, and how it is run

**Status: Accepted** (21 October 2026). Built, except update waves and the release script
(points 5 and 8), read replicas (point 13), the liveness check of a stuck event loop (point 15.1), thread tasks given
the shutdown's deadline (point 15.3), and several instances of one client (point 18, when a client
asks); the host of point 14 is built but not yet released. Consolidates what an instance is and how it runs and is
updated: old records 0005 (one server per client, the small-server budget), old 0017 (one image for every client), old
0043 (points 5 and 7), old 0044 (point 7), old 0002, old 0010 and old 0033 (the container roles), old 0001 and old 0010
(measured memory), old 0040 (section 1, privileges), old 0058 (point 11) and old 0059 (point 7) on migrations, and old
0065 (point 7, worker threads). On 13 November 2026 it took in 0024 (point 14), 0034 (point 15), 0041 (point 16), 0045
(point 17) and 0048 (point 18), which were records of their own.

## Context
Each client always had an instance of their own: their own server, database, uploads, secrets and backups (old 0005).
Every client runs the same image at some version, pulled from a registry and updated in waves (old 0017). Plugins are
installed per instance and updated on their own (old 0044).

The old records tied all of this to Coolify: "each client runs on their own server (Coolify)" (old 0005), "each client's
Coolify app is a Docker Image app" (old 0017), "RG Digital hosts and manages the instances" (old 0043 point 5), and a
small-server budget with Coolify's own memory in it. Coolify is one way to run an instance. It is not something SHADE
needs. A client who leaves (old 0001, point 7), or a developer who takes over, may run the image with
plain Docker Compose or anything else that runs containers.

What changed against the old records (Dimitri's direction, 20 and 21 October 2026):
- **Host-neutral.** Nothing in core assumes Coolify. Running an instance on Coolify is an operating choice, described
  as one.
- **Redis is part of every instance**, beside Postgres. What goes where is in
  [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md).
- **A worker container role** joins the container roles, for schedules, queued jobs, processes and other background
  work. It has no fallback on the `admin` role: the deployment template always has a worker. `all` was for development
  only until 15 November 2026; it is now also the supported small profile (point 3).
- **Side containers** a plugin needs (a headless browser, another runtime) were to be declared and run through an
  orchestrator adapter, after an operator approves them. Dropped on 15 November 2026: client services (point 14) are
  the one way to run a container next to SHADE (point 9).
- **Scaling** is stated: several containers per role behind a load balancer are supported; multi-tenant instances and
  sharding one client's database are not (point 13).
- The registry is GitHub Container Registry, no longer a private registry on RG Digital's server (old 0046 is replaced;
  [0020](0020-releases-licence-and-names.md)).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): **schedules**
  (was "jobs" and "cron schedules"; a **job** is now only a queued job), **processes** (was "supervised services"), the
  **team** (was "editors"), **users** (was "visitor accounts"), the **content API** (was "read API"), the **build hook**
  (was the site's "deploy webhook"; **deploy** now means only shipping a new SHADE image), **container role** always in
  full. The naming pull requests renamed the code to match ([0004](0004-the-code-and-the-api.md) point 18).

**Client code that is not a plugin (point 14).** Plugins are TypeScript and run in SHADE's process (trusted) or in the
`workerd` sandbox (untrusted; [0007](0007-trusted-and-untrusted-plugins.md)). Some client work fits neither: code in
another language (a Python model, a Go service, a PHP application the client already has); long-running services with
their own ports and dependencies (a headless browser, a search engine); work a developer wants to write and deploy
without learning SHADE's plugin format. On 27 October 2026 Dimitri kept point 9's side containers for this and turned
down a separate host with the Docker socket. On 3 November 2026 he asked for a public project of its own instead: like
a host such as Coolify, but aimed at running the code people need in the language they prefer, with oversight, and
tied into the API of the instance it runs beside. It is what a company uses when it wants to own all of its software:
SHADE and the code around it on its own servers, with no outside service to depend on. Since November 2026 Coolify can
limit a team member or an API token to selected projects, environments or resources, at the levels read, read
sensitive, deploy, write, delete and root, each including the ones below it.

**Starting and stopping (point 15).** Before point 15, `/health` answered 200 even when Redis or the database was down,
so whoever read the status learnt only that the process listened; nothing outside the deploy template checked that the
database held the migrations the image expects; and on SIGTERM the `admin` and `public` container roles closed the
database pool under the requests in flight and cut open live streams (Server-Sent Events, up to 5 minutes each,
`REALTIME_STREAM_MS` in `apps/api/src/http/realtime.ts`) and keep-alive connections, within Docker's default 10 seconds. The
worker's work already stopped well: schedule runs, processes and queued jobs each within their timeouts.

**Closing an instance on purpose (point 16).** An instance had no "back soon" state. A restore
([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9.6) ran "with the API stopped", an
instruction the command did not check; a proxy answered visitors with its own error page meanwhile, and the instance
came back serving at once, before an admin had redone the erasures the command lists. A release that converts data in
place (point 6's exception) or a large import needs the same. Static frontends are files served by Caddy
([0017](0017-frontends-and-the-rendering-core.md) point 6) and stay up whatever the API does; server islands,
on-demand routes, forms and checkout call the user API and fail while it is down. The feature switch
([0004](0004-the-code-and-the-api.md) point 20.5) already turned something off across containers, and its gates are
reused: routes refuse, a queue waits with its jobs in place, a schedule skips its due time.

**Several instances on one server (point 17).** Several instances often share one server: one Coolify server, say,
with an instance per client. One client who uploads 100 GB of video or keeps a plugin busy sending email can fill the
disk or the outgoing mail's reputation for all of them. An operator also wants to sell plans: 5 GB and 3 team members,
or 50 GB and 20. What already limits size and speed stays: the template's container limits (`deploy/compose.yml`:
512 MB, 1 CPU and 256 processes for Postgres and the API's container roles, 128 MB for Redis with `--maxmemory 64mb`
and `noeviction`; the volumes have no size limit); one upload at most 20 MB, or 100 MB for video and audio
(`MAX_UPLOAD_BYTES`, `MAX_PLAYABLE_UPLOAD_BYTES`, `shade/features/media/shared/media.ts`); plugins' private files at
most 25 MB each and their declared `maxBytes` in total (`PLUGIN_FILE_MAX_BYTES`); plugins' kv quotas; the rate limits,
which stop bursts (`apps/api/src/http/limits.ts`, `shade/kernel/protection/protection.ts`). Before point 17 nothing
limited what an instance stores or sends in total.

**One client outgrowing one instance (point 18).** An instance grows up first: a bigger server, more `public`
containers, a larger Postgres. The one limit that does not move is the database: one Postgres primary, never sharded.
No client is near it. A small or medium business's content, orders and bookings fit one Postgres on one server for a
long time; raw event data (analytics, logs) is the likely exception. A client may still want more than one instance
for other reasons: several brands, countries or sites, each with its own team and content; one workload that grows
apart from the rest (analytics events, a busy shop); parts of the business kept apart (a shop and an appointments
system run by different teams). Every instance stands alone today, with no way for two of one client's instances to
know each other. The building blocks exist: read tokens for the content API, signed outgoing webhooks on the queue
([0010](0010-services-shade-gives-plugins.md)) and plugins' outgoing calls through `pluginFetch` to declared hosts
([0008](0008-one-capabilities-declaration.md) point 3). Dimitri, 11 November 2026: there is no client case yet; this
is preparation. Several instances stay one client's; one instance never holds several clients.

## Decision
1. **An instance is one business: SHADE's one image, plus Postgres, plus Redis.** It runs from the image or, natively,
   from the flake ([0052](0052-native-on-nixos.md)); frontends run anywhere, but the instance never runs on a third-party edge
   (a CDN's workers or functions), since it holds the database, the secrets and the personal data. No instance holds
   two businesses, and no instance shares a Postgres or Redis (Valkey) server with another: each has its own database,
   uploads, secrets and backups, and businesses' data is never combined in one database or process (old 0005). Who
   hosts an instance (the business itself, a developer, an agency or a host) is an operating choice (point 2). Every
   instance has Redis; there is no instance without it
   ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
2. **Nothing in core assumes a host.** No code, setting or check in core names Coolify or another orchestrator. The
   deployment template (`deploy/compose.yml`, [0019](0019-errors-alerts-and-security-testing.md)) is plain Docker
   Compose. Where the host matters it is behind an adapter (points 9 and 14). Coolify, one app per instance, is one
   way to run an instance, and the docs describe it as one way among others.
3. **Container roles of the one image**, chosen by `SHADE_API_ROLE` (old 0002, old 0010, old 0033 point 3):
   - **`admin`**: the team (session cookie), the admin's built files, the content API (`/api/v1/content`) for frontends'
     builds and previews, the data API (`/api/v1/data`), MCP, uploads. The admin and the API on one address by default
     ([0004](0004-the-code-and-the-api.md)).
   - **`public`**: the user API (`/api/v1/user/*`: the forms intake, checkout, user accounts, payment
     webhooks, plugins' user and public routes), plus the health checks, `/.well-known/security.txt` and
     `/api/v1/openapi.json`, and the content API with its search for **read tokens only** (15 November 2026, batch Q2
     of [0049](0049-what-belongs-in-core.md)), so a server-rendered frontend never loads the admin's container. It
     opens no file (media are answered as addresses) and reads no session; a build token, a program's token and the
     build's `/api/v1/content/plugin-sites` stay on `admin`, as the data API (writes) and MCP do. Several copies if needed; a traffic spike on visitor routes never slows the team down.
     Whatever proxy sits in front of an instance, for any frontend, routes `/api/v1/user/*` to it by path (the site's
     Caddyfiles do; [0017](0017-frontends-and-the-rendering-core.md)). Dynamic features for visitors and users go to
     this container role, never to `admin`. The site's error endpoint (`/api/v1/user/errors`) is the one core route
     the public container role gained for its own sake (old 0054; [0019](0019-errors-alerts-and-security-testing.md)).
     "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor`
     bindings and the content API's `visitorAccounts` keep the word.
   - **`worker`**: schedules (core's and plugins'), queued jobs (`startQueues` in `apps/api/src/bootstrap/worker.ts`),
     processes and other background work ([0010](0010-services-shade-gives-plugins.md)). It serves no routes besides
     the health checks (point 15). There is **no fallback**: an instance split by role runs schedules, processes and
     queued jobs on its workers only, and the `admin` and `public` container roles never run them. The deployment
     template always has a worker. Each worker writes a heartbeat (a Redis key with a time to live); with none for two
     minutes, the admin shows "Background work is not running" on every screen (never on `all`), and the error log
     gets an entry once an hour. **Processes never run outside the worker**: the kernel's `ProcessSupervisor` starts
     only there. Several worker copies may run: each schedule's due time runs on one of them (the kernel's `Scheduler`),
     holding a Redis lease ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)), and so does each
     singleton process, while a process of every worker (`per-instance`) runs on each. What must stay in each process
     stays there: trusted plugins' thread tasks (point 4), and the sandbox of untrusted plugins with its 5-second
     re-read, which runs in every container role, the worker's too, because a schedule's hooks (a scheduled publish)
     reach untrusted plugins there ([0007](0007-trusted-and-untrusted-plugins.md)).
   - **`all`**: everything in one process: development, and the **small profile** (15 November 2026, batch Q3 of
     [0049](0049-what-belongs-in-core.md); `deploy/compose.small.yml`): one `all` container, Postgres and Redis, and no
     scratch database for the restore rehearsal. Supported and tested like the template (`test/scripts/deploy-template.test.ts`,
     `pnpm deploy:smoke`), with the same hardening. What it gives up: visitor traffic shares the admin's process (a
     spike on the user API or the content API slows the team down, and the reverse); one restart takes everything
     down at once, so no update without a gap and no scaling of `public` on its own; and no weekly restore rehearsal
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9.7: the backups still run and are
     checked, and are restored by hand). `all` runs the background work itself, so the admin never shows "Background
     work is not running". Moving to the split template later keeps the same database, Redis and data volume.

   An "API only" instance (no admin screens) is the same image without the admin's files: no separate build or image
   (old 0032, old 0033).

   **Keep-alive.** A proxy in front of an instance keeps idle connections to the API open for a while (Coolify's
   Traefik 90 seconds, the site's Caddy 2 minutes, nginx and AWS's load balancer about 60). The API keeps them open
   longer, so the proxy always closes first; otherwise the proxy can send a request on a connection the API is closing,
   and it fails (ECONNRESET, a 502). Every container role listens with a keep-alive timeout of 125 seconds and a headers
   timeout one second more (`apps/api/src/bootstrap/listen.ts`), changed by `KEEP_ALIVE_TIMEOUT_MS` (5 to 280 seconds;
   Node's default was 5). An operator keeps their proxy's idle timeout below it. How every container role starts and
   stops is point 15.
4. **The worker container role is not worker threads.** Trusted plugins' thread tasks run in worker threads
   (`node:worker_threads`) inside the API process that asks for one, whatever its container role, each with its budget
   and at most two at once ([0010](0010-services-shade-gives-plugins.md) point 26; the website's accessibility check on
   publish is one, [0016](0016-accessibility-blocks-only-wcag-failures.md)). Processes run in worker threads too, on
   the worker container role, one thread per process with its heap limit (the thread factory
   `apps/api/src/threads/thread-factory.ts` and the entry `apps/api/src/threads/process-thread.ts`, `process-thread.mjs`
   beside the server; thread tasks' entry is `threads/task-thread.ts`, `task-thread.mjs`). "Worker" alone means the
   container role; a thread is always called a worker thread.
5. **Every client runs the same image at some version** (old 0017). A client is the image version, their database, their
   Redis, their environment variables and their installed plugins. No client branches, no client repositories, no
   per-client config file.
   - **What the image holds** (old 0033 point 6): the API's bundle, the admin's built static files, core's migrations
     and the official plugins' migrations. There is no Nuxt server in production. It runs as a non-root user (`USER
     node`) from a Debian slim base pinned to a digest (`apps/api/Dockerfile`; old 0071 context, old 0046). Its
     `HEALTHCHECK` calls the readiness answer (point 15.1). The site's Dockerfile pins its bases to digests the same way.
   - **Build once:** a release builds the image once and pushes it to GitHub Container Registry with a version tag
     (`1.4.0`) and a channel tag (`stable`) ([0020](0020-releases-licence-and-names.md)).
   - **Instances pull** the tag they are on. How a pull is triggered depends on the host: `docker compose pull` and
     `up`, or, on Coolify, the app's deploy webhook or Coolify's API. Moving registries changes one
     setting. Where the host offers it, containers are replaced one at a time (point 15.5).
   - **Waves** (to be built): the demo instance first, then a few clients, then everyone, with health checks between
     waves. A failed health check stops the wave and keeps the previous version. A wave reads the readiness answer's
     `checks.maintenance` and does not count an instance in maintenance as updated (point 16.9).
   - **Pinning:** a client can stay on a fixed version and move up later.
   - **A site rebuilds after an update**, so new rendering code reaches static pages (batch UP3): when the start that
     migrates records an upgrade whose SHADE version or a plugin's changed (installed, updated or removed), it asks the
     rebuild trigger for one burst, reason `update: SHADE 0.1.0 to 0.2.0, shop 1.0.0 to 1.1.0` (`updateRebuildReason`,
     `kernel/upgrades/history.ts`). Any plugin counts, since what frontends read can come from any of them; the
     first start and a start that only migrated ask for none, and maintenance holds it as it holds a publish's.
   - **The update notice** (batch UP3; [0001](0001-what-shade-is.md) point 10's one exception): opt-in, off by
     default. With a feed the operator chose (`SHADE_UPDATE_FEED_URL`), Settings, Updates names the newest release it
     lists that is newer than the running one, with its release notes; it never downloads or installs anything.
6. **Database changes across every client** (old 0017):
   - a database backup is taken before migrations run, core's and the plugins' (one per start, through the kernel's
     port `UpgradeBackup`, `shade/kernel/upgrades/README.md`); the last few are kept;
   - releases only add tables and columns; removals come a release later, so the previous image still runs on the new
     database and rolling back is safe;
   - every migration runs against a full instance with all official plugins on and realistic content
     (shade-workspace: `pnpm migrations:check`, `scripts/migration-check/`, in the workspace's CI): from an empty
     database, core's migrations, then each official plugin installed as a signed package and switched on, the API
     started (it applies the plugins' migrations), the site tests' content in (`e2e/site-content.ts` and each
     plugin's `e2e/site-seed.ts`), every migration found in its history table, and a few reads; core's own from an
     empty database run before every database test too (`kernel/db/testing.ts`'s template);
   - only the `admin` container role (or `all`) migrates on start (`MIGRATE_ON_START`); the others wait for it
     (point 15.2);
   - which migrations are pending is asked once, over core and every plugin (`pendingMigrations`, `kernel/upgrades`);
   - every upgrade is written down: the migrating container records each start that applied a migration or runs
     another SHADE or plugin version than the last record, in `upgrade_history` (versions before and after, the
     migrations applied, the container that ran it, `<role>@<host>`, the backup taken before its migrations, and
     when). No person starts an upgrade: an operator deploys the image;
   - an update is previewed before it is taken (batch UP1, `shade/features/upgrades`): each release attaches a release
     file (`shade-<version>.release.json`: its migrations with a line each and the operator steps of every release,
     kept in `docs/releases/operator-steps.json`), and an admin uploads it on Settings, Updates, or an operator runs
     `update-preview`, to see the steps for the releases in between, the migrations it will run, the installed plugins
     that won't run after it and the background tasks not done. The upload is untrusted data (a strict schema, a size
     cap); previewing runs nothing and the admin's preview is audited. The same card shows the upgrade history, and a
     plugin update's consent screen shows the plugin's changelog since the installed version.
   - plugin updates (batch UP2, `features/plugin-manager/server/package-versions.ts`) are for server packages only;
     sandbox packages are later work:
     - **Staged.** A signed package whose `shade` range only fits a later SHADE is staged, with its consent, beside the
       installed version (`plugin_staged_packages`); it needs an installed version, and installing, switching or
       removing that plugin drops it. The upgrade order switches it in after core's migrations and before the plugins'
       (`switchStaged`, `kernel/upgrades/order.ts`), on the migrating container only; the others wait for it. A
       staged package that no longer checks out or whose consent no longer holds is dropped and reported, and the
       installed version keeps running. The update preview counts staged packages as the target's plugins.
     - **Several at once.** Up to five server packages are checked together and installed in one transaction, under
       one restart; each gets its own consent screen, and what they require of each other counts. One that fails
       installs none.
     - **The kept version.** Installing or switching keeps the version it replaces, with its capability states
       (`plugin_previous_packages`); an admin with `plugins.manage` may switch back to it, and from there forward
       again, after a restart. Switching is allowed only when (a) the kept package still checks out (its signature
       or approval holds now) and what it requires is installed, (b) no migration of the plugin applied to the
       database is missing from the kept package's journal, and (c) none of the plugin's data migrations ran since
       the running version was installed. Otherwise it is refused with the reason. The earlier capability states are
       restored without a new consent when they fit the kept package exactly; when they don't, its consent screen is
       shown. Each switch is audited (`plugins.switch-version`).

   **Until 0.1.0** (Dimitri, 17 November 2026; batch K0): no instance is live, so there is no data to protect. A
   schema change is a plain migration `db:generate` writes from the tables in code. An old name is renamed in place,
   in the schema, with no alias, no kept stored name and no conversion of rows, and no migration is tested on a
   database holding data. Core's history and each plugin's were squashed into one baseline (`0000_baseline`) on
   17 November 2026, and are squashed again just before 0.1.0; a database migrated by an earlier history is refused
   with a message to reset it (`runMigrations`, `kernel/db/migrate.ts`), never converted. Migration numbers that
   records cite from before 17 November 2026 name the earlier history (in git). The bullets above about releases
   that only add, and the paragraph below, are the rules from 0.1.0 on. Before then, old 0058's node tree conversion,
   old 0059's move of the website's tables and the naming pull requests of 21 and 22 October 2026
   ([0004](0004-the-code-and-the-api.md) point 18) shipped without a way back besides the backup.

   From 0.1.0 on, the full rules hold: a release that converts stored data in place, renames, or moves tables between
   owners is a hand-written migration (never one drizzle-kit guesses), tested on a database holding data, and needs
   its own answer in its record: a rollback script, or two releases. Such a release says so in its release notes, and
   the operator switches maintenance on before pulling it (point 16.6).
   6.1 **Data migrations: the "copy" of expand and contract** (14 November 2026, called background data tasks until
   15 November 2026, [0049](0049-what-belongs-in-core.md) point 9.2; "background tasks" in the admin; shade-workspace:
   plans/kernel-additions-2026-11-14.md, KA11). A release that changes how data is stored adds the new column or table
   (expand), copies the data in the background while the old image and the new one both still work, switches reads, and
   removes the old a release later (contract), so it needs no maintenance mode. The copy is a data migration
   (`shade/features/data-migrations/README.md`):
   - **A task** has an id (`core:<name>` for core's, `<plugin>:<name>` for a trusted plugin's), a whole-number `version`
     and a `run(ctx, { cursor, signal })` that does one batch and answers `{ cursor, done, processed, total? }`; the
     cursor is any JSON value, null for the first batch. Their types, registry and version rule are the kernel's
     (`kernel/upgrades/data-migrations.ts`, batch B2); the runner below stays on the queue. Core registers its tasks in
     code (`registerDataMigration`, beside the migration a task follows); a trusted plugin declares them in the manifest part `dataMigrations` (`{ <name>: {
     version, run, pauseMs? } }`, in the SDK's contract; `dataTasks`, its earlier name, was removed in batch K2), and an untrusted plugin with tasks is refused. They need no capability:
     a trusted plugin can already write its own data.
   - **Stored** in Postgres, one row per task in `data_migrations`: its version, state (`pending`,
     `running`, `done`, `failed` or `paused`), cursor, batches done, processed and total, the failed tries of the batch
     under way with the last error, and when it started and finished. A done task keeps its row, so the same version
     never runs twice.
   - **Queued at start.** The worker, once the migrations are in and the plugins loaded, queues every task the database
     has not seen and every one whose registered version is higher than the stored one, which starts again from the
     beginning (`queueDataMigrations`; an upsert, so two workers starting at once queue it once). An older image beside a
     newer one leaves a higher stored version alone.
   - **A batch per job.** Each batch is a job of core's queue `data-migrations.run` (one at a time per worker), and runs in one
     transaction with the task's row locked: what it writes and the cursor it reached are kept together or not at all.
     A worker that dies mid-batch loses only that batch, and the job's next try (or the relay's resend) starts it again
     from the last cursor. The lock keeps one batch of a task at a time across containers: a copy of the job that finds
     the row locked, or a container whose image has an older version of the task (a rolling update), hands the job back
     to the queue for 15 seconds, its try not counted (`QueueHandBack`, the queue port's `release` with a delay), as
     often as it takes, so a long rolling update never ends with the task failed; a copy for a batch already done is
     skipped. The next batch is queued in the same
     transaction, `pauseMs` later (1 second by default, then sent at the relay's next round, within 5 seconds), so a
     task never keeps real work waiting.
   - **Stopping** (point 15.3): the batch's `signal` aborts, the batch rolls back whatever it did, and the queue gives the
     job back without counting the try; it goes on from the same cursor.
   - **Failing**: a batch that throws, or answers something else than a batch, is tried again with backoff (4 more
     tries, from 30 seconds), its error and try shown meanwhile; past them the task is `failed` with its last error.
     A plugin's task waits while the plugin is off, handed back the same way without a try counted, and goes on once
     it is switched on. Uninstalling a plugin forgets its tasks' rows.
   - **On Settings** (Background tasks, admins only, `features.manage`, as the features' switches beside it): each
     task's state, processed of total, and its last error, with Pause (its waiting batch is taken back; a batch running
     now ends first), Resume, and Retry for a failed one, each audited (`data-migrations.pause`, `data-migrations.resume`,
     `data-migrations.retry`). A failed task's batch counts as a job that gave up of the required feature `data-migrations`, so it
     shows among the features that need attention on the Plugins page and raises the `feature-health` alert
     ([0004](0004-the-code-and-the-api.md) point 20.6), until an admin retries it: Retry marks that job `retried`
     (`markJobsRetried`), so it no longer counts.
   - **Before the contract step.** A plugin's contracting version names its own data migrations that must be done
     first, in the manifest part `contractAfter` (`{ <name>: <version> }`), signed into its package: installing it is
     refused while one is not `done` at that version or a later one, so the version installed keeps running, and the
     API leaves it out at start (reason `contract`) as a backstop for development folders. A first install (none of its
     schema migrations ran) has nothing to wait for. Core has no mark yet, and no source for a target release's marks:
     a contracting release's notes say which tasks must be done first, and the release docs say to check that Settings,
     Background tasks shows them done before pulling it. Core ships no task yet: the first expanding release brings the
     first, and core's tests use an example in their fixtures.
   - **The plan and the order.** `upgradePlan(target, state)` (`kernel/upgrades/plan.ts`) is pure: given the target's
     SHADE version, journals and staged plugins and the instance's applied stamps and data migration rows, it lists the
     migrations that will run, the plugins that will no longer fit (their `shade` range or what they require), the data
     migrations still open and the `contractAfter` marks that block. The order of an upgrade is written once, in
     `kernel/upgrades/order.ts` (preflight, backup, core's migrations, the plugins' migrations, load, ready, data
     migrations on the worker, rebuild, history row); the migrating container runs it through `upgradeInOrder`.
7. **Installed plugins update on their own** (old 0044 point 7). A new plugin version is installed on the instances that
   use it without a new image, in the same waves as SHADE's updates. Installs, updates and removals take effect after a
   restart the admin asks for: every process that started before the request stops gracefully (point 15.3) and the
   host's restart policy starts it again (`restart: unless-stopped` in the template). In development `pnpm dev` says
   what to do instead.
8. **Automation grows with the number of instances** (old 0017): a handful need the `stable` tag and a pull, which is
   where SHADE is today; tens (to be built), a release script deploying in waves through the orchestrator adapter; many
   (to be built), a page listing every instance's version, health and pinned state.
9. **No side containers** (15 November 2026, [0049](0049-what-belongs-in-core.md) point 9.4). A plugin that needs a
   container next to SHADE (a headless browser, another runtime) names the client program it requires in its `programs`
   capability ([0008](0008-one-capabilities-declaration.md)), and calls it through the host (point 14). The service is
   registered and approved on the usual path: an admin approves it on the Programs screen, and the host runs it. A
   plugin never starts a container itself. The `sideContainer` capability, its `SHADE_ORCHESTRATOR` adapters (`none`,
   `compose`, `coolify`) and its `Orchestrator` port were never built and are dropped: two ways to run the same thing.
10. **SHADE's own site has its own images**, in the shade-site repository
    ([0017](0017-frontends-and-the-rendering-core.md)). Its runner image builds the client's site on start and on every
    `POST :8081/rebuild` (the site's build hook, with a token) into a new folder, switches the `current` link in one
    step, and serves it with Caddy; builds queue one at a time and the newest two are kept (old 0017, *Implemented*).
11. **The small-server budget** (1–2 vCPU, 2 GB RAM), host-neutral:

    | Process | Approx. memory |
    | --- | --- |
    | The host's own tools (on Coolify: its app, proxy, Postgres and Redis) | from a few MB (plain Docker) to 0.5–1 GB (Coolify) |
    | Postgres for the instance | 100–250 MB |
    | Redis for the instance | `maxmemory` 64 MB, the container capped at 128 MB (`deploy/compose.yml`); its use to be measured |
    | API `admin` and `public`, or one `all` | ~85 MB each (old 0001); 77–81 MB measured for the bundle (old 0010); cap with `NODE_OPTIONS=--max-old-space-size` |
    | API `worker` | to be measured; at least as an `admin` process, plus its processes' heaps, at most `SHADE_PROCESSES_MEMORY_MB` together (192 by default); SHADE's server code takes about 30 MB of each process's heap |
    | Each untrusted plugin's workerd process | heap capped at `SANDBOX_MEMORY_MB` (128 by default) ([0007](0007-trusted-and-untrusted-plugins.md)) |
    | Site `static` (Caddy) | ~20 MB |
    | Site build on publish | 300–800 MB for a minute; can run in CI instead |

    Old 0001 measured the bundled API at ~85 MB RSS after 1,500 requests (a Go equivalent: ~20–30 MB). Old 0010
    measured the standalone bundle's working set at 77 MB idle and 81 MB under load (private memory 39 and 76 MB; the
    one-app Nuxt build measured 47 and 88 MB private). Development runs `all`; an instance runs `admin`, `public`
    and `worker` with Postgres and Redis, or, as the small profile (point 3), one `all` container (768 MB limit) with
    Postgres and Redis.
12. **Isolation stays inside the container.** Real cgroups, or a container per untrusted plugin, need privileges a
    hosted container lacks (old 0040 section 1). Untrusted plugins get heap caps and a watchdog instead
    ([0007](0007-trusted-and-untrusted-plugins.md)). A client service (point 14) is the admin's choice, never the
    plugin's.
13. **Scaling.** One instance may run several `admin`, `public` and `worker` containers behind a load balancer, with one
    Postgres primary (with managed failover where the host offers it), one Redis, and S3 for files. This is supported:
    - every container is stateless; what processes share goes through Postgres and Redis
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); one-at-a-time work holds a lease;
    - **S3 is required for files once an instance runs more than one container**: a local volume is seen by one
      container only ([0005](0005-collections-fields-languages-and-media.md));
    - with two or more `public` containers, a host that replaces one at a time updates without a gap (point 15.5);
    - (when a client asks) read replicas for the content API, with care for reading one's own writes (a publish
      followed by a build must read what it published);
    - still one client per instance: a bigger client gets more containers, never a share of another's. A client who
      wants more than one instance for a reason of their own follows point 18.
14. **A host for client code: `shade-programs`.** Programs ("client programs"; called client services until
    15 November 2026, [0049](0049-what-belongs-in-core.md), batch A5) are for code in other languages, long-running work and
    anything that needs its own ports. TypeScript plugins, trusted or untrusted, stay the way to extend SHADE itself in
    small steps: routes, hooks, admin pages, starter components. A client's project may use both. The repository and
    its image are `shade-programs` (Dimitri, 16 November 2026, after the programs rename; `shade-services` from
    8 November, `shade-host` from 4 November): `shade-host` read as where SHADE is hosted, and `shade-sidecar` would be
    confused with point 9's side containers (since dropped). In running text, "the host". SHADE's side is built; the
    host is built too, and its first release waits for a rehearsal beside a test instance (shade-workspace
    `plans/shade-programs-rehearsal-2026-11-04.md`), with its `examples/echo-program` as the test program.
    - **14.1 A separate, public repository** (Apache License 2.0, [0020](0020-releases-licence-and-names.md)), with its
      own image and releases. SHADE never needs it: an instance without it runs as before, and nothing in SHADE's core
      names it (point 2).
    - **14.2 What it runs: the client's programs, beside one instance.** A program is code in any language, as a
      container with limits on CPU, memory, disk and processes. It has no inbound route: only the host's sanctioned
      calls reach the ports it declares (14.5). One host serves one instance (one client per instance), so one client's
      code never shares a host with another's. It runs client code only; SHADE keeps running as before (Compose,
      Coolify or anything else this record allows). Running SHADE too can be decided later.
    - **14.3 How code arrives: ready-made images.** A developer pushes an image to a registry and names it in the
      program's declaration, pinned by its digest (`<image>@sha256:…`), so what was approved is exactly what runs. The
      host pulls it by that digest, checks Docker holds exactly it, scans it and runs it. Building from a repository (a
      Dockerfile, buildpacks) can come later.
    - **14.4 SHADE is where people see and approve programs** (`shade/features/programs`).
      - A program declares what it needs in `program.json` (`ProgramDeclaration`, mirroring shade-programs' schema),
        in the words of the capabilities declaration ([0008](0008-one-capabilities-declaration.md)): its image, its
        limits, its ports, the hosts it calls (`network.hosts`), the SHADE actions it uses (`uses`) and the personal
        data it keeps (`personalData`).
      - An admin registers it and approves it on the Programs screen (Dutch: Programma's) after signing in again with the
        password and two-factor or a passkey and typing its name, as a plugin's approval asks
        ([0007](0007-trusted-and-untrusted-plugins.md) point 6). An admin may revoke it. The actions are
        `programs.read` and `programs.manage`, admins only; each step is audited (`programs.register`,
        `programs.approve`, `programs.revoke`, `programs.start`, `programs.stop`), and approving and revoking raise
        the `programs` security alert.
      - SHADE reaches the host through a port of its own, `ProgramHost` (`ctx.programHost`), set when
        `SHADE_PROGRAMS_URL` and `SHADE_PROGRAMS_TOKEN` are (both or neither, read only by `config.ts`), not by
        `SHADE_ORCHESTRATOR`. Its adapter, `host`, lives in `apps/api/src/orchestrators/host.ts`, so core names no
        host. Without a host, programs are approved but never run or called.
      - Approving registers the declaration with the host without starting it. An admin starts and stops it on the
        Programs screen, which shows the host's status, a program's last log lines and its use (the latest sample and
        the day's highest CPU and memory). Revoking takes it off the host.
    - **14.5 How it reaches SHADE, and SHADE it.**
      - **A token per program**, of kind `program` ([0006](0006-accounts-roles-and-permissions.md)), limited to the
        actions it declared and never one that stays with admins, accepted on the content and data APIs only (never
        MCP), and audited as `program:<name>`. It belongs to the approving admin and stops working when that admin's
        account does: when it is deactivated or removed. Demoting that admin to another role does not stop it, since the
        token acts as the program with its declared actions, never with its owner's; revoking the program deletes it.
      - **A new token at every start.** SHADE keeps only a token's hash, so it can hand the raw token over only when
        it makes one. Every **Start** issues a new token and sends it in the body of the host's start request; the
        host keeps it in its state (mode 0600, in a folder of mode 0700), so restarts of the program and of the host
        keep using it, never logs it and no route answers it. The container gets `SHADE_TOKEN` and `SHADE_API_URL` as
        environment variables, passed to `docker run` by name only, never on a command line. The old token is deleted
        once the host took the new one, in a second transaction, so the call to the host never runs inside one: a
        start the host refuses deletes the new token and leaves the old one working; a program revoked meanwhile keeps
        no token and is stopped. A start whose approving admin is no longer active is refused
        (`programs.errors.tokenStopped`). With a host, approving shows no token; without one it is shown once, for
        whoever runs the program elsewhere.
      - It calls SHADE's versioned API ([0004](0004-the-code-and-the-api.md)). Clients for other languages are
        generated from the OpenAPI document.
      - **SHADE reaches a program through a sanctioned call, never by plain address** (`pluginFetch` refuses private
        addresses, [0010](0010-services-shade-gives-plugins.md)): the host's `POST /v1/programs/:name/call`, only to a
        running program, on a port it declared, at its container's address on its own network, a path only (never
        `/.well-known/shade/`), a short list of headers (`PROGRAM_CALL_HEADERS`), 1 MB of body, 10 seconds by default
        and 60 at most, redirects returned, 5 MB of answer, each call in the program's log. Core calls it with
        `callProgram(ctx, name, request)`, and so do trusted plugins through the plugin SDK, only for the programs
        their `programs` capability names ([0008](0008-one-capabilities-declaration.md)). The SDK's testing entry has
        `fakeProgramHost` for their tests.
    - **14.6 Trust and isolation.** Programs follow plugins' split ([0007](0007-trusted-and-untrusted-plugins.md)). An
      approved program is trusted, for exactly the digest approved, and SHADE registers every program it approves with
      the host as trusted. The host also runs untrusted programs (`trusted: false`) under gVisor, a stronger boundary
      between their code and the host, and refuses to start one where Docker lacks it; nothing in SHADE registers one
      today. Every program runs in a container with every capability dropped, `no-new-privileges`, a read-only root,
      its limits, no mount, no published port and a network of its own, never privileged and never with the Docker
      socket.
    - **14.7 Oversight.**
      - Outgoing calls go through the host's egress with the same rules as `pluginFetch`: declared hosts only, over
        port 443, every resolved address public, the tunnel pinned to the address checked, redirects checked hop by
        hop. The one exception is the instance's own API: the host's `SHADE_API_URL` (required) is the instance's
        address as the programs reach it, on Coolify usually an internal plain-http one, and a `CONNECT` to exactly
        that host and port, or a plain-HTTP request to exactly that origin, passes even when the address is private or
        the port isn't 443.
      - Images are scanned with Trivy before they run: a high or critical finding with a fix refuses the start.
        Signing images can come later.
      - Logs and metrics are kept per program for a set period (`SHADE_PROGRAMS_KEEP_DAYS`, 14 days by default), each
        egress decision and each call among them.
      - Nothing reaches the Docker socket from a program. The host itself is the one component that holds it, and runs
        separately from SHADE's image.
    - **14.8 Personal data.** A program that keeps personal data declares it (`personalData`, kept per `person` or per
      `user`), serves a port, and answers `POST /.well-known/shade/personal-data/find` (`{ records }`) and `…/erase`
      (`{ deleted }`) for `{ email }` (`kept: person`) or `{ userIds }` (`kept: user`), called only by the host.
      Core's privacy source `programs` asks every approved one ([0018](0018-privacy-and-the-european-market.md)), so a
      lookup finds and exports what they keep. Erasing a person's data asks the programs first, outside any
      transaction, before SHADE deletes anything of its own: a program that fails stops the erase there, and asking
      again erases the rest. Deleting a user account erases what `kept: user` programs keep through a job
      (`programs.erase-accounts`). A program that keeps no personal data keeps nothing that must survive a restart
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
15. **Readiness and graceful shutdown**, the same on every container role.
    - **15.1 Two health answers.** `GET /health/live` answers `{ ok: true, role }` and checks nothing outside the
      process, so a database or Redis outage never makes a container restart. (to be built) It also says when the
      event loop is stuck. `GET /health` is the readiness answer, the one the image's `HEALTHCHECK`, the template's
      `depends_on` and the host's proxy call: `{ ok, role, checks: { redis, database, started, migrations, running,
      maintenance } }`, each `up` or `down` (`maintenance` `on` or `off`), 200 only when every check is up, else 503.
      `database` means Postgres answers `select 1` within a second; `started` that start-up is done, which covers the
      plugins and the content model; `running` that the container is not stopping. `maintenance` never makes it 503
      (point 16.9). The body names checks and statuses only, never an address or an error's text. The Redis and
      Postgres answers are kept for 2 seconds once start-up is done (`apps/api/src/bootstrap/readiness.ts`), so a
      stream of probes costs one round of checks; the rest are read fresh from the container's lifecycle
      (`bootstrap/lifecycle.ts`). There is no files check: it would write to the storage on every probe. The server
      listens before start-up and, until start-up is done, answers only the two health checks, and 503
      `api.errors.starting` with `Retry-After: 5` to everything else. The admin also asks whether a worker's heartbeat
      came in (`GET /api/health/worker`).
    - **15.2 Migrations are checked, not assumed.** `pendingMigrations` (`kernel/upgrades/migrations.ts`) compares a
      drizzle journal (`<MIGRATIONS_DIR>/meta/_journal.json`, a plugin's `db.migrationsFolder`) with the `created_at`
      values in its history table (`drizzle.__drizzle_migrations`, a plugin's `drizzle.__drizzle_migrations_<name>`); a
      missing table means all are missing. Every container that does not migrate
      itself (`public`, `worker`, and `admin` or `all` without `MIGRATE_ON_START`) waits in start-up
      (`waitForMigrations`): not ready, checking every 5 seconds, for at most `SHADE_MIGRATION_WAIT_MS` (5 minutes by
      default), then it stops with an error naming the first missing migration. It waits for core's first, which the
      admin applies before anything else, then, once it has read its plugins, for theirs (`waitForMigrations`,
      `bootstrap/migrations.ts`), so it never loads a plugin whose tables are not there yet. An older image on a newer
      database is ready: releases only add (point 6).
    - **15.3 Graceful shutdown** (`bootstrap/shutdown.ts`; on SIGTERM, SIGINT and a restart the admin asked for),
      within one deadline, `SHADE_STOP_GRACE_MS` (30 seconds by default, under the container's stop grace):
      1. readiness turns 503 at once, so a proxy that probes stops sending new requests;
      2. the server stops accepting connections and closes idle keep-alive ones, at once and again every 250 ms;
         requests in flight run on until they finish or the deadline comes;
      3. open live streams end with a `reconnect` event (`retry: 500`, `endLiveStreams`), so pages open a new stream on
         another container at once;
      4. in parallel the role's work stops: the heartbeat, the scheduler (runs in progress get the deadline less 5
         seconds, then are aborted and rolled back), the queue consumer (it stops claiming and waits for its jobs) and
         the processes (each its stop timeout, at most 30 seconds), leases given back as each run or process ends
         (`shade/kernel/coordination/leases.ts`). A queued job not done by the deadline less 5 seconds has its signal
         aborted and is given back to its queue at once, the try not counted (`QueueConsumer.stop`, the queue port's
         `release`), rather than waiting for its claim to run out (`QUEUE_VISIBILITY_MS`, 60 seconds);
      5. (to be built) thread tasks in flight get the deadline, then their thread is terminated and the caller gets
         `UNAVAILABLE`; today they end with the process;
      6. last, the runtime closes (followers, sandbox, a pending rebuild fired, Redis, the database) and the process
         exits 0. At the deadline it logs what was still running (`requests in flight`, `background work`), closes the
         remaining connections and exits 1. A second signal does nothing. A signal during start-up ends the wait for
         migrations and closes the runtime without an error.
    - **15.4 The deploy template follows.** Every API container gets `stop_grace_period: 40s` (the shared `x-api`
      block); the image's `HEALTHCHECK` calls `/health` every 30 seconds after a 15-second start period; `public` and
      `worker` wait for the admin's health (`depends_on: admin: condition: service_healthy`), and point 15.2 covers
      hosts that start them differently.
    - **15.5 Rolling updates where the host offers them.** With two or more `public` containers (point 13) a host that
      replaces one container at a time, waiting for readiness, updates without a gap: the admin first (it migrates),
      then the others. Docker Compose recreates each service's containers on `up`, and Coolify, as far as its
      documentation goes, does not roll a Docker Compose resource; there an update is a short restart (seconds), which
      points 15.1 to 15.3 keep clean: no request is cut, a page reconnects its live stream. An instance on
      Coolify may keep one compose resource and accept that restart. The docs (*Run SHADE*) say so, and how to
      get rolling updates (separate resources per container role, or more than one `public` behind the proxy). No
      host-specific code.
16. **Maintenance mode.** A way to close an instance on purpose, for a release that converts data in place, a large
    import, or the check after a restore, while visitors get a clear answer and admins can still work. The code is
    described in `shade/features/settings/README.md`.
    - **16.1 One state, two ways in.**
      - **The switch** (`maintenance` on or off, with an optional message) is one row in the table `maintenance`,
        owned by `settings` (`features/settings/server/maintenance.ts`), audited (`maintenance.on`, `maintenance.off`;
        a new message while it is on is audited as `maintenance.on` too) and announced on the `maintenance` channel.
        Every container follows it (`kernel/maintenance.ts`), and re-reads it every 5 seconds as the untrusted plugins'
        switch is (`UNTRUSTED_SWITCH_REREAD_MS`), so a lost message costs seconds, not a minute. The message is plain
        text: one line, at most 200 characters, no control characters and no angle brackets.
      - **`SHADE_MAINTENANCE=true`** in a container's environment, for when the database cannot be used (a restore, a
        broken database). The container skips start-up and metrics: no database, no Redis, no plugins. It answers the
        always-open routes and the admin's files and refuses everything else, admins included. It is read only in
        `apps/api/src/config.ts`.
    - **16.2 What each sees while it is on.** One app-wide middleware, next to the start-up gate
      (`apps/api/src/http/middleware/maintenance.ts`), plus two places that need what it cannot know yet.
      - **Visitors on a static frontend**: the pages, which are files. A form, a checkout or an island gets the user
        API's answer below; the islands' runtime gives the status `closed` (`CALL_ROUTE_STATUSES`,
        `SEND_FORM_STATUSES`), so a page shows its own "back soon" text. The admin's message is in the answer
        (`error.params.message`; `ShadeApiError.key` and `isMaintenance` in the read client), not put in a page's
        state.
      - **The user API** (`/api/v1/user/*`, plugins' public and user routes, payment webhooks): 503 `UNAVAILABLE`,
        key `api.errors.maintenance`, `Retry-After: 120`, and the admin's message, refused after CORS so a page reads
        it and its preflight is answered. Nothing goes to the error log. A payment provider retries its webhook. Open
        live streams and plugin sockets ([0011](0011-visitors-routes-and-groups.md) point 21) end with a `reconnect`
        event and new ones are refused. Signed-in users stay signed in.
      - **The content API** (`/api/v1/content`): reads keep answering, so a frontend that renders per request stays
        up and a build can still run; writes are refused. Rebuilds are held: no build hook is called while on, and
        one rebuild is asked when it turns off if any was asked meanwhile, per container.
      - **The admin**: team members with `maintenance.manage` sign in and work as usual, under a banner "Maintenance
        mode is on" with the switch, who switched it and since when. Every other team member gets a "back soon"
        screen with the message (`/maintenance`), at sign-in too: signed out, `/api/auth/me` still says 401 and every
        sign-in route stays open; once the session is read, the team's API refuses them. API tokens, the data API and
        MCP are refused like the user API.
      - **Always open**: `/health`, `/health/live`, `/.well-known/security.txt`, `/api/v1/openapi.json`, and the
        admin's own files and reading uploads, so the admin can load and show its screens.
    - **16.3 Who gets in.** Team members whose role has the action `maintenance.manage`, which only the admin role
      has: never a custom role's, a plugin's, an automation token's or MCP's. No user.
    - **16.4 On and off.** An admin switches it in the admin (Settings) or with the console command
      `node console/maintenance.mjs on|off [--message <text>]` (`apps/api/src/console/maintenance.ts`, audited as
      `system: maintenance`; it needs `DATABASE_URL`, and `REDIS_URL` only to announce). The command is the way back
      when the admin cannot be reached. With `SHADE_MAINTENANCE=true` the environment wins: the container is in
      maintenance whatever the row says, until it is restarted without it. Switching it on does not ask for signing in
      again: it is undone in one click and audited.
    - **16.5 Restore leaves it on.** `restore --replace` asks Redis for the worker heartbeat first and refuses while
      one is younger than two minutes; it refuses too when Redis cannot be asked, unless the operator adds
      `--worker-stopped` (they stopped every worker by hand), and a fresh heartbeat refuses whatever the flag says.
      After the restore's comparison with the manifest, also when it finds a difference, the command switches
      maintenance on in the restored database, as `system: restore`, and says so beside the erasures to redo. The
      instance then starts closed: an admin signs in, redoes the erasures, checks, and switches it off. The docs'
      restore steps: set `SHADE_MAINTENANCE=true` on `admin` and `public`, stop the worker, restore, remove the
      variable, start everything.
    - **16.6 Migrations do not switch it.** The start-up gate already answers 503 while they run (point 15.1). A
      release that converts data in place says so in its release notes, and the operator switches maintenance on
      before pulling it.
    - **16.7 Across containers.** `admin` and `public` gate requests; requests in flight when it turns on finish. The
      worker keeps its heartbeat and `/health`, so the admin's "Background work is not running" error does not fire,
      and pauses the rest (16.8).
    - **16.8 Background work.** While on, the queue consumer claims nothing and jobs stay in their queue, as for a
      feature that is off; schedules skip their due times (plugins' runs are lost, not caught up; core's backup looks
      every 5 minutes, so it catches up on its own); processes are wanted by none (`wantedProcesses`), so the
      supervisor stops them as at shutdown, leases given back, and starts them again when it ends. The outbox keeps
      filling the queues. Thread tasks run only inside requests, which are refused.
    - **16.9 Health.** `/health` keeps answering 200 when the container is otherwise ready, with
      `checks.maintenance: 'on'`, so a proxy that probes it keeps routing visitors to SHADE's own 503 instead of its
      error page. With `SHADE_MAINTENANCE=true` it leaves out the `redis` and `database` checks, which that container
      does not use. Update waves (point 5) read the field.
17. **Usage limits per instance.** The code is described in `shade/features/limits/README.md`.
    - **17.1 Limits are the operator's, in the environment.** Each is an env var, read in `apps/api/src/config.ts` (a
      whole number from 1, or empty) and handed to core at start in every container role (`setLimits`); empty means
      no limit, and nothing stores or writes them:
      - `SHADE_LIMIT_STORAGE_MB`: media (originals and variants) plus plugins' private files;
      - `SHADE_LIMIT_DATABASE_MB`: the database's size, as Postgres reports it (`pg_database_size`);
      - `SHADE_LIMIT_ENTRIES`: entries in every collection, plugins' own included;
      - `SHADE_LIMIT_TEAM_MEMBERS`: active team members (API tokens are not team members and do not count);
      - `SHADE_LIMIT_USERS`: users;
      - `SHADE_LIMIT_EMAILS_PER_DAY`: emails sent, per day in the site's time zone;
      - `SHADE_LIMIT_QUEUED_JOBS`: jobs waiting or running;
      - `SHADE_LIMIT_API_REQUESTS_PER_MONTH`: requests to the content API and the user API, counted only (17.5).
      No admin screen, setting or token raises a limit. The admin only reads them.
    - **17.2 They are not licence keys.** Nothing is signed, nothing calls home, nothing names a plan or a seller. A
      limit is a number the server's environment holds; whoever runs the server can change or remove it, and a client
      who leaves ([0001](0001-what-shade-is.md) point 7) runs without any. The code stays Apache-2.0 with no limit
      built into it.
    - **17.3 Kv keeps its quotas.** Plugins' kv quotas ([0010](0010-services-shade-gives-plugins.md) point 18) and
      private files' `maxBytes` (point 21) stay per plugin and stay what the admin agreed to. Kv counts toward the
      database size; private files toward storage as well as their plugin's `maxBytes`.
    - **17.4 At the limit, new things are refused; nothing is ever deleted.** The refusal is a `CONFLICT` with a key
      (`limits.errors.<limit>`, [0004](0004-the-code-and-the-api.md) point 19), whose text names the limit and says "Ask
      whoever runs your server to raise it".
      - Storage: new media uploads (originals and variants), a replaced or cropped file (only what it grows by) and
        private files (only what a replacement grows by) are refused.
      - Database size: what the team creates is refused (entries, media, team members), by the team's roles (`admin`,
        `editor` with its custom roles, `ai`, and their tokens) through `assertTeamRoom`. Plugins, services, the
        system and visitors go on (form submissions, orders, sign-ups under the users limit), so a full database never
        loses a customer's order.
      - Entries, team members, users: creating one more is refused. A sign-up on a frontend gets the key, so the site
        can say so: Better Auth's `databaseHooks.user.create.before` refuses with 409 (`LIMIT_USERS`), since with a
        403 Better Auth answers its made-up success for an address already taken.
      - Emails: an email over the day's limit is logged as `limited` in `email_log` and not sent
        (`SendEmailResult.limited`; a planned `notify` ends `skipped` with `limited`). Exempt: mail with a link and
        core's own sources `alerts`, `test`, `invitation`, `password-reset`, `email-change`, `user-accounts`, `backups`
        and `plugins` (the plugins' approval mail), never a plugin's own mail.
      - Queued jobs: a plugin's `enqueueJob` is refused. Core's own jobs (form deliveries, email, search, webhooks)
        count toward the limit but are not refused, which would lose a visitor's submission. Jobs already waiting run.
      Reading, editing, publishing and deleting always work. Deleting is how a client makes room. A limit lowered below
      what an instance already has refuses only what is new. There is no grace above 100%: the warning at 80% is the
      grace.
    - **17.5 API requests are counted, never refused.** Refusing a site's visitors would take a client's site down for
      a number. `countRequests()` (`apps/api/src/http/middleware/usage.ts`) adds one `hit` per request on the content
      API and the user API to a Redis counter per UTC hour (`<REDIS_PREFIX>usage:requests:<hour>`, kept 3 hours). The
      snapshot (17.6) writes each hour's count as a row (the larger count kept, so taking it twice never counts twice)
      and keeps 62 days; the month is those rows added up, by UTC month. Over the limit it warns and alerts only. The
      rate limits stay what stops a flood.
    - **17.6 Counted cheaply.** No full scan on a request. A new part, `features/limits` (not `features/references`, the
      "who uses this?" registries, called `usage` until 15 November 2026): each part that owns what is counted registers its count
      (`registerUsageCount(limit, part, count)` in a `limit-counts.ts` of media, files, entries, team, users, email and
      queue) and asks `assertRoom(db, limit, adding)` before it writes.
      - Exact, in the write's transaction under an advisory lock per limit (`pg_advisory_xact_lock`): storage (a `sum`
        over `media` and `plugin_files`, with the write's own bytes added), team members and users (a `count` on an
        index). The users limit is counted again, under its lock, once the new user is in the table, so two sign-ups
        cannot both take the last room.
      - From a snapshot, the core schedule `limits.snapshot`, every 5 minutes on the worker, into one small table
        (`limit_usage`): the database size, entries (over every collection's main table), emails today (in the site's
        time zone, as `sent`, `retrying`, `bounced` or `complained`), queued jobs (`queue_outbox` on its partial
        index) and API requests. A check against the snapshot may let a few minutes' worth past the limit; that is
        accepted. A snapshot older than two rounds (10 minutes), or taken before email's day began, is not trusted:
        the limit is counted live until the next one.
    - **17.7 Warn at 80%.** At 80% and at 100% of any limit the admin shows a banner (`LimitsBanner`, on every screen,
      asked every 5 minutes) to team members who may read settings, and the alert rule `limits`
      ([0019](0019-errors-alerts-and-security-testing.md) point 7) raises an alert once per limit and level per day,
      marked in `limit_usage`. A level raised that day is not raised again, nor 80% after 100%, however often the use
      moves between them.
    - **17.8 The operator sees it too.** The metrics ([0019](0019-errors-alerts-and-security-testing.md) point 11.4) have the gauges
      `shade_limit_used` and `shade_limit_max` (label `limit`; the maximum only where one is set), from the worker, so
      the operator watches every instance without being an admin of any.
    - **17.9 A Usage card on Settings** (`UsageCard`, `#usage`, in the settings search too), from
      `GET /api/settings/usage` (`settings.read`, an automation token with it too): each limit as used, its maximum and
      a bar; "No limit" where none is set; when the snapshot was taken. Text: "Set by whoever runs your server." No
      button.
    - **17.10 Left to Docker, Coolify and the bucket:** CPU, memory and processes (the template's limits, point 11),
      disk quotas on volumes where the host's filesystem has them, a bucket's own quota with `STORAGE_DRIVER=s3`, and
      services' limits (point 14.2). SHADE does not measure what the host already limits better.
18. **One client, several instances** (when a client asks). Nothing is built, and nothing needs to be until a client
    asks: it is written down so the first client who outgrows one instance meets a plan, not a redesign.
    - **18.1 One instance first.** A client gets one instance and grows it up before out: more containers (point 13),
      the append-only tables partitioned by month (a record of its own, written when the load test on the staging
      instance shows the need), then read replicas for the content API. Several instances are for a reason the client
      has, not a default.
    - **18.2 Three shapes, each with what it needs:**
      - **Separate instances** (per brand, country or site): supported today, nothing new. Each has its own team,
        users, content, backups and updates. Content moves between them by the export and import of
        [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11, or by a small sync over the content
        API with a read token.
      - **One workload apart**: the way to scale out. One plugin's workload (the analytics plugin's events, say) runs
        on an instance of its own with its own Postgres; the other instances reach it through a link (18.3). Needs the
        links and nothing else.
      - **Split by function** (a shop, a site and appointments, each its own instance, used as one system): allowed
        only once 18.4 to 18.6 are built, and only through links. 18.7 says how it would work.
    - **18.3 Linked instances.** A new, small concept, the base of the last two shapes:
      - An admin of each side adds the other on a new **Linked instances** screen: its address, and a token the other
        side made for this link. A link holds two tokens, one each way, each with only the actions the link needs (a
        content read, a webhook subscription, the privacy calls of 18.6), sealed with the vault.
      - Each side lists its links, when each was last used and what it may do. Adding, changing and removing a link
        is audited and emailed to every admin, and needs signing in again ([0006](0006-accounts-roles-and-permissions.md)),
        so a link is as strong as a plugin approval.
      - Events cross a link as SHADE's signed webhooks; reads cross it as API calls with the link's token. Nothing
        reads another instance's database.
      - A link names the SHADE version range both sides support; the screen warns when one side leaves it.
      - Both sides must be the same client's. SHADE cannot check that; the operator does, and the docs say so.
    - **18.4 References across instances** use one format, `shade://<instance address>/<collection or kind>/<id>`,
      stored as a plain value with no foreign key. A reference field may point at a linked instance. Because nothing
      stops the other side from deleting the target, each side checks its references on a schedule and lists the
      dangling ones on the screen, as the media "who uses this?" check does inside one instance; it never deletes
      anything on its own. The address changes only when an instance moves, and the docs say how to update references
      then.
    - **18.5 Signing in across instances, per link and only when chosen.**
      - **Users (customers):** off by default. A client who wants one customer account across two instances turns it
        on for that link: one instance becomes the sign-in provider (OpenID Connect) and the other trusts it for users
        only. A client who wants separate accounts per brand leaves it off. Users keep their roles per instance; the
        provider only says who someone is.
      - **The team:** stays per instance (18.8). A client who already has its own identity provider (Microsoft Entra
        ID, Google Workspace) may later use it for the team on every instance, through a generic OpenID Connect
        sign-in, a record of its own; SHADE instances never act as the team's provider for each other.
    - **18.6 Privacy across instances.** A request to find, export or erase a person
      ([0018](0018-privacy-and-the-european-market.md)) on an instance with links offers to run on every linked
      instance as well. Each side runs it itself, with its own checks, and answers with what it found or did; the
      instance that started it shows one report. A linked instance that cannot be reached is named in the report, and
      the request stays open for it.
    - **18.7 Split by function, if it is ever used**, works like this:
      - The frontend reads each instance's content API. Customers sign in at the provider instance (18.5) and every
        instance accepts that sign-in.
      - Entries point at each other with 18.4's references: an order names a product on the shop instance and a page
        on the site instance.
      - Work that touches two instances is an event, never a shared transaction: the shop sends `order.paid`, the
        appointments instance books the slot. Each receiver handles the same event twice without harm (it keeps the
        ids of the events it applied), and an event that arrives late is applied in order of its time.
      - Each instance is backed up and restored alone. After a restore, the restored side asks its links to send again
        the events from the time of the backup on. That needs each side to keep the events it sent for as long as
        backups are kept ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9's retention), which
        the queue ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8) does not do today: built
        with this shape.
      - Each team signs in to its own instance; a person in two teams has two team accounts (18.5).
    - **18.8 Why the team does not share a sign-in between instances.** One sign-in for a team member across instances
      means:
      - **A larger blast radius.** One stolen password, session or second factor opens every instance, not one.
      - **One instance that must never fall.** If the provider instance is down or compromised, nobody can sign in to
        any instance, or an attacker can sign in to all of them. Each instance would need a local admin account kept
        for emergencies, which is a second way in to guard.
      - **Tokens that must not travel.** Every instance must check that a token was made for it (issuer and audience),
        or a token from one instance works on another.
      - **Roles that must stay local.** The provider may say who someone is, never what they may do: an admin on one
        instance must not become an admin on another. Each instance keeps its own roles and `can()`.
      - **Signing in again must still mean it.** `confirmIdentity` ([0006](0006-accounts-roles-and-permissions.md))
        guards plugin approval, backup downloads and exports; across a provider it has to ask the provider for a fresh
        second factor and check that it got one.
      - **Handover gets harder.** A client who leaves takes instances that depend on a provider they must also take,
        or replace.
      One place to switch off a leaving team member is the one real gain, and a client's own Entra ID or Google
      Workspace gives it without SHADE becoming the provider (18.5).

## Rejected alternatives
- **Many client instances sharing one server, database or process** (old 0005, old 0001 *Revisit*). Clean ownership and
  handover need one instance per client; no cross-client access bugs by construction; backups, restores and deletion per
  client. Several instances may share a server's hardware (point 17); never a database or a process.
- **Multi-tenant instances** (several clients in one instance, told apart by a tenant id). The same reasons: every query
  would need the tenant, one bug would show one client's data to another, and backups, exports and deletion per client
  would be partial.
- **Sharding one client's database.** Each client already has its own database; splitting it would break transactions
  and references (foreign keys, the references registry, privacy's find and erase across core and plugins) for a size no
  client of small or medium companies reaches.
- **One Coolify app built per client from GitHub** (old 0017 context). It tied updates to GitHub and built the same code
  once per client.
- **Client repositories or branches.** Every client runs the same tested image.
- **A Coolify-only setup in core.** A client who leaves, or a developer who takes over, must be able to run the image
  anywhere Docker runs.
- **Background work falling back to the `admin` container role** when no worker runs. Two places to run the same work,
  and a fallback hides a missing worker; nothing is live, so the template's worker is enough, and the admin says when it
  is missing.
- **Side containers started by a plugin without operator approval.** Starting containers needs the host's Docker socket
  or API, which would give a plugin control of the server.
- **Side containers beside client services** (point 9; [0049](0049-what-belongs-in-core.md) point 9.4): two ways to run
  a container next to SHADE, each with its approval and adapter. A plugin names the service it needs instead.
- **A private registry and build runner on RG Digital's server** (old 0046): see
  [0020](0020-releases-licence-and-names.md).
- **Plugins in other languages inside SHADE's process or sandbox** (point 14): one runtime for every language is out of
  reach, and the sandbox's guarantees are `workerd`'s.
- **Running client services only through Coolify, with the `coolify` adapter** (point 14): it runs containers but gives
  SHADE's admins no consent, no audit and no scoped API token per service. With Coolify's scoped tokens the adapter
  stays possible, so instances on Coolify keep working without the host.
- **One health answer that checks everything, also used for restarts** (point 15): a database outage would make every
  container restart over and over while the database is the problem. Liveness restarts; readiness only stops traffic.
- **Keeping `/health` at 200 whatever happens** (point 15): a container that has lost Redis keeps getting traffic it
  can't serve.
- **A separate `/health/ready`** (point 15): `/health` is the one Docker's `HEALTHCHECK` and Coolify call, so it became
  the readiness answer without new settings.
- **Waiting for migrations by retrying start-up in a loop** (point 15; exit and let the restart policy try again): works,
  but every try reloads the plugins and fills the error log; waiting inside one start is cleaner.
- **Letting every container role migrate, with a lock** (point 15): two images of different versions racing to migrate
  one database; the admin migrating alone (point 6) stays.
- **Dropping work in flight at SIGTERM and relying on retries** (point 15): jobs are idempotent and would run again
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 5), but a visitor's request or an editor's
  save would still fail; finishing it is cheaper.
- **Only stopping the containers** to close an instance (point 16): visitors get a proxy's error page, and after a
  restore the instance serves before the erasures are redone.
- **Building maintenance on the feature switch** as one more feature (point 16): the kernel, team, audit and settings are
  never optional ([0004](0004-the-code-and-the-api.md) point 20.5), and maintenance must close them to everyone but
  admins.
- **Turning maintenance on automatically for every migration** (point 16): ordinary releases only add, the start-up gate
  covers them, and an automatic switch that fails to turn off closes an instance nobody chose to close.
- **Closing the content API's reads in maintenance** (point 16): every frontend that renders per request would go down
  for a state that rarely changes content; `SHADE_MAINTENANCE=true` closes everything when a change needs that.
- **`/health` answering 503 in maintenance** (point 16): proxies stop routing to an unhealthy container, so visitors
  would get the proxy's page, and Compose's `depends_on` would hold `public` back.
- **A custom role holding `maintenance.manage`** (point 16): closing the instance shuts everyone else out, so only the
  admin role may, as with `backups.download` ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point
  10).
- **Signing in again to switch maintenance on** (point 16): it is undone in one click and audited, and a ticket would
  slow an admin down during an incident.
- **Usage limits in the database, set in the admin** (point 17): an admin of a client could raise their own plan. The
  environment is the operator's; the database is the client's.
- **A signed plan file or a licence server** (point 17): that is a licence key, which [0001](0001-what-shade-is.md)
  rules out, and it fails when the seller is gone.
- **Deleting the oldest to make room** (point 17): it loses client data without anyone deciding to.
- **Counting on every request with a full scan** (point 17): a `sum` over every collection's table on each write gets
  slower as the instance grows, the opposite of what a limit is for.
- **Refusing API requests over a monthly limit** (point 17): it takes a client's site down; point 17.5.
- **A 10% grace above a limit** (point 17): the warning at 80% is the grace.
- **Refusing visitors' form submissions and orders when the database is full** (point 17): losing a customer's order is
  worse; the alerts at 80% and 100% tell the operator.
- **Measuring disk per volume in SHADE** (point 17): the host knows its disks; SHADE would only guess.
- **Instances reading each other's databases** (point 18): fast, but it ties both sides to one schema version and skips
  every permission check. Links go through the API and webhooks.
- **Declining the split by function outright** (point 18): simpler, and no client needs it now. Kept, behind 18.4 to
  18.6, because a client who outgrows one database through one part of the business should have a path that does not
  start with a rewrite; nothing is built until one does.
- **One sign-in for the team across instances, with an instance as provider** (point 18.8).
- **Shared customer accounts always on, or never** (point 18): brands of one client differ: one wants a single account,
  the other wants its customers kept apart. Per link, chosen.

## Threat model
The deployment template's settings and its smoke test are in [0019](0019-errors-alerts-and-security-testing.md).
shade-programs' `test/docker.test.ts` runs only with `SHADE_PROGRAMS_DOCKER_TESTS=1`, and its echo test only with
`SHADE_PROGRAMS_ECHO_IMAGE`; `test/store.test.ts` skips the mode check on Windows.

| Threat | Defence | Proven by |
| --- | --- | --- |
| A container role serving routes of another container role (the public container role, exposed to visitors, serving the team's routes) | Each container role registers only its own route groups | `apps/api/test/sweep/access-sweep.ts`: "serves none of the admin role's routes on the public role (decision 0002)" |
| Two copies of a schedule running at once on several replicas | One worker takes each due time (SET NX), and the run holds a Redis lease ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)) | `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back"; `shade/kernel/coordination/contract.ts`: "marks a due time once across holders, until it expires" |
| A worker container serving HTTP routes | The worker container role serves the health checks only | `apps/api/test/sweep/access.test.ts`: "the worker container role serves only the health checks"; `pnpm deploy:smoke`: "worker: serves nothing but /health" |
| Background work silently not running (no worker), or running where it should not | No fallback: `admin` and `public` run no schedules; the worker's heartbeat, and a clear error in the admin without one (never on `all`), logged once an hour | `apps/api/test/sweep/access.test.ts`: "runs no schedules or queued jobs on the admin container role"; `apps/api/test/bootstrap/worker.test.ts`: "shows the admin a clear error when no worker heartbeat has come in for two minutes", "never shows the error on the all container role, which runs the background work itself", "records that background work is not running once an hour across the admin containers, never before two minutes"; `e2e/tests/health.spec.ts`: "shows every screen the error, in English and Dutch, while no worker container answers"; `test/scripts/deploy-template.test.ts`: "always has a worker: the same image and settings, the instance's database and Redis, no port, and time to end a run (decision 0002 point 3)"; `pnpm deploy:smoke`: "admin: says background work is not running while no worker heartbeat comes in" |
| A plugin's process running on the `admin` or `public` container role, beside the team's or visitors' requests | Only the worker container role (and `all`) starts the supervisor | `apps/api/test/bootstrap/processes.test.ts`: "never runs a process on the admin or public container role (decision 0002 point 3)" |
| The `public` container role (visitor traffic) reached with more than reading: a build or program token, the data API, MCP | It serves the content API to read tokens only (`readTokenOnly`), without the build's route, and mounts neither the data API nor MCP | `apps/api/test/sweep/access.test.ts`: "serves the content API on the public role to read tokens only, as the admin role serves it to them (decision 0002 point 3)"; `apps/api/test/bootstrap/app.test.ts`: "public role serves the content API, but not the build route, the data API or MCP (decision 0002 point 3)"; `pnpm deploy:smoke`: "public: serves the content API to a read token", "public: refuses the content API without a token or with a build token", "public: serves neither the data API nor MCP" |
| A singleton process running on two workers at once | A Redis lease per process; a lost renewal stops it at once; a new worker waits in standby | `shade/test/kernel/processes/supervisor.test.ts`: "runs a singleton process on one worker only", "stops a singleton at once when its lease is lost", "lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases" |
| A rollback breaking on a newer database | Releases only add tables and columns; a backup before migrations | shade-workspace: `pnpm migrations:check` (point 6), in the workspace's CI (old 0017's registry pipeline was never built) |
| A database migrated by a squashed history, half converted | Until 0.1.0 nothing is converted: the runner refuses a history without the baseline and says to reset (point 6); from 0.1.0, renames are hand-written migrations tested on data | `shade/test/kernel/db/migrate.test.ts`: "fails with a reset message when core's history lacks the baseline", "fails the same way for a plugin's history" |
| One client's data reaching another | One database, one Redis and one set of secrets per instance; nothing shared | By construction; no test |
| A program calling SHADE beyond what it declared (point 14) | A token per program (kind `program`), limited to its declared actions and never one that stays with admins, on the content and data APIs only (never MCP), audited as `program:<name>`; it stops with its approving admin's account and goes when the program is revoked | `shade/test/features/programs/server/programs.test.ts`: "checks a declaration: its shape, its ports and the actions it uses, each problem by itself", "gives an approved program a token, shown once, that does exactly what it declared, as program:<name>", "ends the token when the admin who approved it is deactivated, as every token of theirs", "revokes a program with its token: its next call is refused, and it may wait for approval again"; `e2e/tests/programs.spec.ts`: "approves a program after signing in again with a passkey, starts it with its token through the host, and revokes it (decision 0002 point 14)" |
| A program's token leaking (point 14) | Only its hash is kept in SHADE; a new one at every start replaces the last; on the host it is in the 0600 state file, never logged, never answered by a route, never on a `docker` command line (`--env NAME` without its value); audit entries hold its prefix only | `shade/test/features/programs/server/host.test.ts`: "gives the program a new token at every start, through the host; the old one goes once the host has it (step H6)"; shade-programs `test/programs.test.ts`: "keeps SHADE's token for restarts and never shows it, and a new start brings a new one", "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network"; shade-programs `test/store.test.ts`: "is kept in a JSON file and read back"; shade-programs `test/docker.test.ts`: "gives the echo program its SHADE token and address, never on a command line". Not tested: that SHADE keeps only the hash, the state folder's mode 0700, and that the host never logs the token |
| A program reaching the Docker socket or the machine (point 14) | The host alone holds the socket; a program's container drops every capability, has `no-new-privileges`, a read-only root, its limits, no mount, no published port, never privileged (checked flag by flag before every `docker run`); an untrusted one runs under gVisor | shade-programs `test/programs.test.ts`: "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network", "runs an untrusted program under gVisor, and refuses it when Docker has no runsc"; shade-programs `test/confinement.test.ts`: "never lets a program have privileges, the socket, mounts, published ports or another network"; shade-programs `test/docker.test.ts`: "pulls, scans and runs a program confined, and restarts it when it stops". Not tested: that the host alone holds the socket (how it is deployed) |
| A program reaching other programs (point 14) | A network of its own per program, internal (no way out); only the host joins it | shade-programs `test/programs.test.ts`: "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network", "refuses a network of its name that is not internal", "joins the host's own container to the program's network as the egress, when it runs in one"; shade-programs `test/confinement.test.ts`: "never lets a program have privileges, the socket, mounts, published ports or another network"; shade-programs `test/docker.test.ts`: "pulls, scans and runs a program confined, and restarts it when it stops" |
| A program reaching the host's API (point 14) | The host joins each program's network for the egress, so its API port is reachable there: every `/v1` route needs `SHADE_PROGRAMS_TOKEN`, compared in constant time, which no program is given | shade-programs `test/app.test.ts`: "answers its instance only, with the shared token"; shade-programs `test/programs.test.ts`: "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network" (the container's environment). Not tested: the comparison in constant time |
| A program reaching SHADE other than through its token (point 14) | Only the API origin the operator set (`SHADE_API_URL` on the host) is let through the egress besides the declared hosts; the API still checks the token on every request | shade-programs `test/egress.test.ts`: "opens a tunnel to exactly the API's host and port, private and not 443", "forwards plain HTTP to exactly a plain http API origin, without the proxy's headers", "still needs the program's token, and refuses plain HTTP to any other origin", "takes no plain HTTP when the API is https: only the tunnel"; `shade/test/features/programs/server/programs.test.ts`: "revokes a program with its token: its next call is refused, and it may wait for approval again" |
| A program leaking data to an outside host (point 14) | Declared hosts only, over port 443 through `CONNECT`, every resolved address public, the tunnel pinned to the address checked (no DNS rebinding), redirects checked hop by hop; each decision in its log | shade-programs `test/egress.test.ts`: "opens a tunnel to a declared host over 443, to the address it checked", "refuses a host the declaration does not name, another port and an address", "refuses a declared host whose DNS answers a private, loopback or metadata address", "refuses plain HTTP through it", "takes only a running program's own token"; shade-programs `test/networks.test.ts`: "knows every address that is not the public internet, in IPv4 and IPv6, mapped forms included"; shade-programs `test/oversight.test.ts`: "copies new lines only, both streams in order, with the host's own lines among them". Not tested: redirects checked hop by hop |
| SHADE reaching a program by a plain address (point 14) | Never: calls go through the host, only to a running approved program, on a declared port, at its container's address on its own network; a path only (never `/.well-known/shade/`), a short list of headers, size and time limits | `shade/test/features/programs/server/host.test.ts`: "calls an approved, running program through the host and answers a Response", "calls only approved programs", "lets a plugin call only the programs its programs capability names"; shade-programs `test/calls.test.ts`: "goes to the running program's declared port on its own network, and answers what it said", "returns a redirect as it is, never following it", "refuses another port, a program without one, a body on GET, and anything but a plain path", "fails a program that cannot be reached, answers too much or not in time, and logs it", "calls a running program with the token only, and takes a revoked one off the host" |
| A program keeping personal data out of reach (point 14) | It declares it and answers find and erase; a lookup or erase that cannot reach it fails with the reason; the erase asks programs before SHADE deletes its own, outside any transaction | `shade/test/features/programs/server/host.test.ts`: "refuses a declaration that keeps personal data without a port to answer on", "finds and erases what a program keeps by address, with the rest of the person's data", "asks a program that keeps data by account with the ids of the person's accounts, read before the account goes", "fails the lookup rather than leaving a program's data out unseen", "erases the programs first, outside a transaction: one that fails stops the erase before SHADE deletes anything", "erases what a program keeps for a deleted account through a job, once the host can be reached"; shade-programs `test/calls.test.ts`: "asks the fixed paths with the person, and checks the answers", "names the person the way the program keeps them, and only for a program that keeps personal data", "refuses an answer that is not the convention's" |
| An image other than the approved one (point 14) | Pinned by digest, the pulled digest checked, scanned by Trivy (high or critical with a fix refuses it) | `shade/test/features/programs/server/programs.test.ts`: "checks a declaration: its shape, its ports and the actions it uses, each problem by itself"; shade-programs `test/declaration.test.ts`: "refuses an image by tag, private hosts, unknown keys, odd limits and a port twice, saying where"; shade-programs `test/programs.test.ts`: "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network", "refuses an image whose digest is not the approved one", "refuses the start when the scan finds a high or critical vulnerability with a fix, with the findings", "refuses the start when the scan does not finish" |
| A compromised host (point 14) | It holds no SHADE secret beyond each running program's current token and its own `SHADE_PROGRAMS_TOKEN`; revoking a program deletes its token at once, and a new `SHADE_PROGRAMS_TOKEN` cuts the host off | `shade/test/features/programs/server/programs.test.ts`: "revokes a program with its token: its next call is refused, and it may wait for approval again". Not tested: that the host holds no other SHADE secret, and that a new `SHADE_PROGRAMS_TOKEN` cuts it off |
| The readiness answer telling an outsider about the database or Redis (point 15) | Check names and up/down only; no addresses, versions or error text | `apps/api/test/bootstrap/readiness.test.ts`: "is not ready when %s, naming only that check" |
| A flood of probes loading the database (point 15) | Outside answers kept for 2 seconds; liveness checks nothing outside the process | `apps/api/test/bootstrap/readiness.test.ts`: "keeps the outside answers for two seconds, but reads stopping fresh"; `apps/api/test/routes/web.test.ts`: "turns /health down at once when the container stops, while /health/live still answers" |
| A shutdown that never ends, holding a schedule lease (point 15) | One deadline, then exit 1; leases given back at run end, or expiring by their TTL (`SCHEDULE_LEASE_TTL_MS`) when Redis doesn't answer | `apps/api/test/bootstrap/shutdown.test.ts`: "exits 1 at the deadline, saying what was still running", "does nothing on a second signal" |
| A shutdown cutting requests in flight (point 15) | Readiness down at once, no new connections, requests in flight finish before the runtime closes | `apps/api/test/bootstrap/shutdown.test.ts`: "turns readiness down and refuses new connections at once, lets the request in flight finish, then closes the runtime and exits 0"; to be built: the deploy smoke run stopping an API container under load |
| A container serving on a database without its migrations (writes to columns that aren't there) (point 15) | Not ready until every migration of the image is applied; exits after the wait | `apps/api/test/bootstrap/migrations.test.ts`: "names the migrations of the image the database has not applied, and is fine with a newer database"; `apps/api/test/bootstrap/start.test.ts`: "says not ready while it waits, and is ready once the admin has migrated", "gives up with what to do after the deadline" |
| A visitor or a token writes during a data conversion or after a restore (point 16) | One gate before every route but the always-open ones; tokens and MCP refused | `apps/api/test/http/middleware/maintenance.test.ts`: "answers visitors 503 with Retry-After: 120 and the admin's message, readable by the site, until an admin switches it off", "refuses every token, the data API and MCP, and leaves the user API and the team's sessions to their own gates", "keeps the content API's reads and the admin's files, and refuses their writes" |
| A stolen admin session closes the instance (point 16) | `maintenance.manage` for the admin role only; audited; the banner shows who and since when | `shade/test/features/settings/server/maintenance.test.ts`: "is the admin role's only: never an editor's, never part of a custom role", "switches on with a message, audited and announced, and this container follows at once; off drops the message"; `e2e/tests/maintenance.spec.ts` |
| Admins locked out by the switch (point 16) | Admins pass the gate; the console command switches it off without the admin | `apps/api/test/http/middleware/maintenance.test.ts`: "lets admins work and sign in, shows every other team member the refusal, and refuses tokens, the data API and MCP"; `apps/api/test/console/maintenance.test.ts`: "switches on with a message and off, and says what it did" |
| A lost message leaves a container serving (point 16) | Re-read every 5 seconds, and at once after Redis comes back | `shade/test/kernel/coordination/follow.test.ts`: "re-reads at once after a reconnect, for the messages it may have missed"; the 5-second re-read (`UNTRUSTED_SWITCH_REREAD_MS` in `apps/api/src/bootstrap/follow.ts`) has no test of its own |
| The message used to inject markup on a frontend (point 16) | Plain text, 200 characters, returned as JSON and shown as text | `shade/test/features/settings/server/maintenance.test.ts`: "takes plain text only, at most 200 characters on one line, without markup" |
| The answer telling an outsider why it is down (point 16) | Only the code, the key and the admin's message; no reason, version or error | `shade/test/kernel/maintenance.test.ts`: "refuses with the code, the key and only the admin's message, never the message of the environment's mode" |
| A restore over a running instance (point 16) | Refused while a worker heartbeat is fresh, or Redis cannot be asked without `--worker-stopped`; a database that is not empty still needs `--replace` | `apps/api/test/console/restore.test.ts`: "with --replace refuses while a worker wrote its heartbeat in the last two minutes, before it asks or empties anything", "refuses a database that is not empty, and with --replace asks for the instance's name before it empties anything" |
| Erased personal data served again after a restore (point 16) | The restore leaves maintenance on until an admin switches it off | `apps/api/test/console/restore.test.ts`: "restores into an empty database, the media into the volume, and says the migrations and rows match"; `shade/test/features/settings/server/maintenance.test.ts`: "is switched by the console and a restore as the system only, and every container reads it again" |
| An admin raises their own limit (point 17) | Limits only in the environment; no route writes them | `apps/api/test/config.test.ts`: "reads each limit from the environment only, empty or missing for none"; `apps/api/test/sweep/access-table.ts`: `GET /api/settings/usage`, the only route |
| One instance fills the shared disk with media (point 17) | `SHADE_LIMIT_STORAGE_MB`, checked in the upload's transaction under a lock | `shade/test/features/media/server/media.test.ts`: "refuses an upload past the storage limit and keeps what is there; deleting makes room (decision 0002 point 17)" |
| Parallel uploads pass the limit together (point 17) | One advisory lock per limit, as private files | `shade/test/features/limits/server/limits.test.ts`: "counts team members exactly: a new or reactivated one past the limit is refused, nothing is removed" (the same lock and live count as storage) |
| A plugin floods email from the instance's address (point 17) | `SHADE_LIMIT_EMAILS_PER_DAY`; over it, logged as `limited`, not sent | `shade/test/features/email/server/email.test.ts`: "logs mail over the day's limit as limited and sends it not, but always sends SHADE's own account and security mail (decision 0002 point 17)" |
| The limit blocks a password reset or an alert (point 17) | SHADE's own account and security emails are exempt | The same test |
| A plugin's kv fills the database (point 17) | Kv quotas per plugin; the database size limit | `shade/test/features/kv/server/kv.test.ts`: "keeps to its quota" |
| A full database loses a visitor's order (point 17) | Visitors' writes go on at the database limit; only the team's are refused | `shade/test/features/limits/server/limits.test.ts`: "holds the database limit against the team only, never a visitor, a plugin or the system" |
| A lowered limit deletes data (point 17) | Nothing is ever deleted; only new things are refused | `shade/test/features/limits/server/limits.test.ts`: "counts team members exactly: a new or reactivated one past the limit is refused, nothing is removed"; `shade/test/features/accounts/server/users.test.ts`: "refuses a sign-up past the users limit with its key, and keeps every account (decision 0002 point 17)" |
| Limits used to lock a client in (point 17) | No keys, no call home; empty means none; the client leaves with an instance without limits | No test: the code holds no plan |
| A link added to an instance of another client, or of an attacker (point 18) | Adding a link needs an admin on both sides, signing in again, and a token made by the other side; audited and emailed to every admin | To be built |
| A link's token used for more than the link needs (point 18) | Each side's token holds only the link's actions; sealed with the vault; listed with its last use | To be built |
| A forged event across a link (point 18) | Events are SHADE's signed webhooks; the receiver checks the signature and the link | To be built |
| The same event applied twice, or late, after a retry or a restore (point 18) | The receiver keeps the ids of applied events; events applied in order of their time | To be built |
| A user token from one instance accepted by another (point 18) | The provider's tokens name their audience; each instance accepts only its own, and only on links with shared users on | To be built |
| A user's roles carried from one instance to another (point 18) | The provider says who someone is; roles and abilities stay per instance | To be built |
| A privacy erase that misses a linked instance (point 18) | The request runs on every link and stays open for one that cannot be reached; the report names it | To be built |
| A dangling reference shows deleted content (point 18) | References are checked on a schedule and listed; frontends treat an unreadable reference as missing | To be built |

## Consequences
- The deployment template has a Redis service and a worker service (`deploy/compose.yml`, held by
  `test/scripts/deploy-template.test.ts` and started by `pnpm deploy:smoke`). `config.ts` has the Redis address
  (`REDIS_URL`, required) and the `worker` value of `SHADE_API_ROLE`. An instance split by container role needs a
  worker container: without one, schedules and processes do not run and the admin says so.
- The docs' deployment and self-hosting pages describe plain Docker Compose first and Coolify as one other way; so does shade's `AGENTS.md`.
- An instance with more than one container stores files in S3.
- A client who leaves takes the image version, a database dump, their media and their plugin packages, and runs them
  with the template (old 0001, point 7). Takeover does not depend on our registry either: a developer can build the same
  images from source and run them without any server of RG Digital's (old 0017).
- Release cadence and how clients hear about updates (release notes in the admin) are still to be decided.
- SHADE's OpenAPI document is the contract for services in other languages (point 14), so its stability matters more.
- An update or a restart no longer cuts requests in flight, and a container that lost Redis or the database stops
  getting traffic where the proxy probes readiness (point 15). (to be built) The deploy smoke run
  (`scripts/deploy-smoke.mjs`) also stops an API container under load and checks that no request failed.
- Restores and data conversions get a clear "back soon" for visitors and a working admin for the person fixing it
  (point 16). Plugins' schedules lose the runs due while it is on; a plugin that must not miss one checks what it
  missed itself.
- An operator can host several clients on one server and sell plans, with a number per env var (point 17). A client
  sees what they use and why something was refused, and can make room by deleting. Counts from the snapshot can run a
  few minutes behind; storage, team members and users are exact.
- Several instances of one client (point 18): the first shape is supported today and the docs can say so. The second
  needs links: a screen, a table of links with sealed tokens, link-scoped tokens and the webhook subscription across a
  link. The third needs links, the reference format and its check, shared users per link (OpenID Connect provider and
  client, through Better Auth), privacy across links, and events that tolerate being sent twice. A generic OpenID
  Connect sign-in for the team with the client's own provider is its own record, for clients on Microsoft 365 or
  Google Workspace.

## Revisit when
- Instances must share servers beyond what point 17's limits handle (more clients than servers can carry), which old
  0005 rejected.
- An orchestrator other than Compose or Coolify is asked for (add an adapter).
- Profiling shows the API process, not the database, limits a real client (then old 0001's language choice, see
  [0004](0004-the-code-and-the-api.md)).
- A client's content API load needs read replicas: add them with read-your-writes care.
- An instance is live: renames and data conversions need a rollback script or two releases (point 6).
- A host that runs SHADE probes liveness and readiness itself (Kubernetes, Nomad): then the probes' timings in the docs
  (point 15).
- A request regularly runs longer than the stop deadline (a large import): then it becomes a queued job (point 15).
- A client outgrows one instance: measure first (the load test on the staging instance), then choose the shape
  (point 18).
- A client has several brands that want shared customer accounts (point 18).
- Read replicas or partitioning stop being enough for one workload (point 18).

## History
- 20 October 2026: written, consolidating the old records named in the Status line.
- 21 October 2026: accepted; names revised; paths and names follow naming pull requests 2 and 3.
- 22 October 2026: the deployment template's Redis service and `config.ts`'s required `REDIS_URL` (point 11).
- 22 October 2026: the worker container role built, with its heartbeat and the admin's error (point 3).
- 22 October 2026: paths and cited test titles follow the team and users rename (naming pull requests 6 and 7).
- 22 October 2026: the visitor API became the user API, `/api/v1/user/*` (point 3).
- 23 October 2026: the worker container role runs plugins' processes, in worker threads (points 3, 4 and 11).
- 23 October 2026: every container role's keep-alive timeout of 125 seconds (point 3).
- 4 November 2026: a host for client code accepted (point 14; was 0024); services, their approval and a token per
  service built in SHADE (step H2).
- 4 November 2026: the `ServiceHost` port and its `host` adapter, starting and stopping, sanctioned calls and personal
  data built (step H5; point 14).
- 4 November 2026: a new token at every start, the egress exception for SHADE's API, logs and metrics on the Services
  screen, and the erase asking services first, built (step H6; point 14).
- 7 November 2026: the accessibility check in a worker thread became one of trusted plugins' thread tasks (point 4).
- 8 November 2026: `shade-host` renamed `shade-services` (`@shadestack/services`), with its settings:
  `SHADE_SERVICES_URL`, `SHADE_SERVICES_TOKEN` and the host's own `SHADE_SERVICES_*` (point 14).
- 11 November 2026: readiness and graceful shutdown accepted and built (point 15; was 0034, proposed 9 November 2026).
- 11 November 2026: maintenance mode accepted and built (point 16; was 0041); the readiness answer gained
  `checks.maintenance`.
- 11 November 2026: usage limits per instance accepted and built (point 17; was 0045); 0019 point 7 gained the
  `limits` rule.
- 11 November 2026: one client, several instances accepted, to be built when a client asks (point 18; was 0048).
- 12 November 2026: `restore --replace` refuses when Redis cannot be asked about the worker, unless `--worker-stopped`
  (point 16.5).
- 12 November 2026: usage limits after core review R5: a stale snapshot is not trusted, the users limit is counted
  again under its lock, an alert level is raised once a day (points 17.6 and 17.7).
- 13 November 2026: 0024, 0034, 0041, 0045 and 0048 folded in (points 14 to 18); statuses and paths checked against the
  code.
- 14 November 2026: background data tasks, the copy step of expand and contract, accepted and built (point 6.1; KA11).
- 15 November 2026: side containers dropped (point 9): a plugin that needs a container names the client service it
  requires, approved and run on point 14's path ([0049](0049-what-belongs-in-core.md) point 9.4).
- 15 November 2026: background data tasks are data migrations, "background tasks" in the admin; the manifest part
  is `dataMigrations`, with `dataTasks` deprecated; stored names stay (point 6.1; [0049](0049-what-belongs-in-core.md)
  point 9.2).
- 15 November 2026: client services are programs (point 14): `features/programs`, the capability `programs`, the token
  kind `program`, actions `programs.*`, `SHADE_PROGRAMS_URL` and `SHADE_PROGRAMS_TOKEN`; stored names moved by migration
  0061. The host's repository becomes `shade-programs` when Dimitri renames it ([0049](0049-what-belongs-in-core.md)).
- 15 November 2026: point 17.6 names the "who uses this?" registries by their new name, `features/references`
  ([0049](0049-what-belongs-in-core.md), batch S3).
- 15 November 2026: the `public` container role also serves the content API and its search, to read tokens only;
  the data API and MCP stay on `admin` (point 3; [0049](0049-what-belongs-in-core.md), batch Q2).
- 15 November 2026: the small profile: one `all` container, Postgres and Redis, no rehearsal database, supported
  and tested, with what it gives up (point 3; [0049](0049-what-belongs-in-core.md), batch Q3).
- 15 November 2026: `kernel/upgrades`, part 1: one `pendingMigrations` over core and every plugin, readiness waits for
  the plugins' migrations too, the backup through the kernel's port before the plugins' migrations as well as core's,
  and the `upgrade_history` table (points 6 and 15.2; [0049](0049-what-belongs-in-core.md) point 9.2, batch B1).
- 15 November 2026: `kernel/upgrades`, part 2: data migrations' types, registry and version rule in the kernel, a
  plugin's `contractAfter` mark enforced at install and at start, the pure `upgradePlan` and the upgrade order written
  once, named as data migrations in the kernel (`DataMigration`, `registerDataMigration`…); the runner and stored
  names keep "data task" (point 6.1; [0049](0049-what-belongs-in-core.md) point 9.2, batch B2).
- 16 November 2026: the host's repository and image renamed `shade-services` → `shade-programs`, its address
  `http://shade-programs:8090` (point 14).
- 17 November 2026: point 6 amended (batch K0, Dimitri): until 0.1.0, schema changes are plain generated migrations,
  old names are renamed in place without aliases or kept stored names, and nothing is tested on data; core's and the
  plugins' histories squashed into one baseline each, again just before 0.1.0; a database with an earlier history is
  refused, not converted. The data migrations' runner and stored names say data migration (`data_migrations`,
  `data-migrations.run`; point 6.1).
- 17 November 2026: the Context names the stream's limit by its current name, `REALTIME_STREAM_MS` in `apps/api/src/http/realtime.ts`
  (batch K2, mess review 7b).
- 17 November 2026: the manifest part `dataTasks` (the earlier name of `dataMigrations`) is removed from the code, the SDK's contract and the docs, batch K2 (mess review rank 2).
- 18 November 2026: principles review (Dimitri): point 1 says one instance is one business, with no Postgres or Redis server shared between instances, and replaces "anywhere Docker runs" with the image or the flake, frontends anywhere and the instance never on a third-party edge; who hosts it is an operating choice. The title follows; the file name keeps its words.
- 19 November 2026: positioning ([0057](0057-an-open-project-for-the-business.md)): Coolify is one way to run an instance, no longer "how RG Digital hosts its clients" (Context, point 2, points 5 and 15, Consequences).
- 24 November 2026: point 6 amended (batch UP1): the update preview from a release file, the upgrade history on Settings with the backup before each upgrade, and a plugin's changelog on its update's consent screen; the preflight is built.
- 24 November 2026: point 6 amended (batch UP2): server packages staged for a later SHADE and switched in at its start, up to five installed under one restart, and switching to a plugin's kept version under the rule (a) to (c); sandbox packages are later work.
- 24 November 2026: point 5 amended (batch UP3): the rebuild after an update is built (any SHADE or plugin version change), and the opt-in update notice from the operator's feed is added.
- 24 November 2026: positioning update ([0057](0057-an-open-project-for-the-business.md) point 2.1): point 1's hosts are the business itself, a developer, an agency or a host; RG Digital is not named.
