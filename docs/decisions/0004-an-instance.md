# 0004 — An instance: one business, one image, Postgres and Redis, and how it runs

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except update waves and the release script (points 5 and 8), read replicas (point 12), the liveness check of a stuck event loop (point 13.1), thread tasks given the shutdown's deadline (point 13.3), the deploy smoke run stopping a container under load (point 13.4), and several instances of one client (point 16, when a client asks). How it is built: `apps/api/README.md` (container roles, health, start and shutdown), `deploy/README.md` (the template and the small-server budget), `shade/kernel/upgrades/README.md`, `shade/kernel/db/migrations/README.md`, `shade/modules/operations/upgrades/README.md`, `shade/modules/packages/packages/README.md`, `shade/modules/operations/data-migrations/README.md`, `shade/modules/settings/settings/README.md` (maintenance mode) and `shade/modules/operations/limits/README.md`. Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): points 1, 3, 4, 10 and 12 and the programs row of its threat model; the body changes with the batch that builds each. Changes: [history](history/0004.md).

## Context
Each client always had an instance of their own: their own server, database, uploads, secrets and backups. Every client
runs the same image at some version, pulled from a registry, and installs its plugins per instance. The earlier records
tied this to Coolify; Coolify is one way to run an instance, not something SHADE needs. A client who leaves
([0001](0001-what-shade-is.md) point 7), or a developer who takes over, may run the image with plain Docker Compose or
anything else that runs containers. Redis is part of every instance beside Postgres
([0007](0007-postgres-and-redis.md)), and background work has a container role of its own.

Some client work is not a plugin: code in another language, long-running services with their own ports (a headless
browser, a search engine), or work a developer wants to deploy without learning the plugin format. It runs as a client
service ([0006](0006-programs-and-shade-desk.md) point 2), a public project of its own like a host such as Coolify, tied
into the API of the instance it runs beside, so a company can own all of its software with no outside service to depend
on. SHADE's OpenAPI document is the contract for those services, so its stability matters more.

## What it decides
1. **An instance is one business: SHADE's one image, plus Postgres, plus Redis.** It runs from the image or, natively,
   from the flake ([0005](0005-releases-docs-and-the-native-flake.md)). Frontends run anywhere, but the instance never
   runs on a third-party edge, since it holds the database, the secrets and the personal data. No instance holds two
   businesses or shares a Postgres or Redis (Valkey) server with another; businesses' data is never combined in one
   database or process. Who hosts it (the business, a developer, an agency or a host) is an operating choice (point 2).
2. **Nothing in core assumes a host.** No code, setting or check in core names Coolify or another orchestrator; the
   deployment template is plain Docker Compose ([0018](0018-errors-alerts-and-security-testing.md)); where the host
   matters it is behind an adapter (0006 points 1 and 2). The docs describe plain Docker Compose first and Coolify, one
   app per instance, as one way among others.
3. **Container roles of the one image**, chosen at start:
   - **`admin`**: the team, the admin's files, the content API for builds and previews, the data API, MCP and uploads,
     with the admin and the API on one address by default ([0003](0003-the-code-and-the-api.md)).
   - **`public`**: the user API (forms, checkout, accounts, payment webhooks, plugins' user and public routes), the
     health checks, and the content API for read tokens only, so a server-rendered frontend never loads the admin's
     container; it opens no file and reads no session. Several copies if needed: a spike on visitor routes never slows
     the team. A proxy in front routes the user API to it by path; dynamic features for visitors go here, never to
     `admin`.
   - **`worker`**: schedules, queued jobs, processes and other background work
     ([0013](0013-capabilities-shade-gives-plugins.md)); it serves only the health checks. **No fallback**: a split
     instance runs background work on its workers only, and the template always has one. Without a worker heartbeat for
     two minutes the admin says "Background work is not running" on every screen and logs it once an hour. Several
     workers may run: each schedule's due time and each singleton process runs on one, holding a Redis lease, while a
     per-worker process runs on each. Thread tasks and the untrusted plugins' sandbox stay in every container role, the
     worker's too, since a schedule's hooks reach untrusted plugins there.
   - **`all`**: everything in one process: development, and the supported **small profile** (one `all` container,
     Postgres and Redis), tested and hardened like the template. It gives up separate scaling (visitor traffic shares
     the team's process), updates without a gap and the weekly restore rehearsal ([0007](0007-postgres-and-redis.md)
     point 9.7: backups still run and are checked, restored by hand). It runs the background work itself, so it never
     shows the worker's error. Moving to the split template keeps the same data.

   An "API only" instance is the same image without the admin's files. The API keeps idle connections open longer than
   any proxy in front (125 seconds by default), so the proxy always closes first and no request lands on a closing
   connection; an operator keeps their proxy's idle timeout below it.
4. **The worker container role is not worker threads.** Trusted plugins' thread tasks run in worker threads inside the
   process that asks, whatever its role, each with its budget and at most two at once
   ([0013](0013-capabilities-shade-gives-plugins.md) point 21). Processes run one thread each, with a heap limit, on the
   worker. "Worker" alone means the container role; a thread is always a worker thread.
5. **Every client runs the same image at some version**, or natively the same release from the flake
   ([0005](0005-releases-docs-and-the-native-flake.md) points 4 to 11), with the same code, migrations, commands, roles
   and environment variables. A client is the release version, their database, Redis, environment and plugins: no client
   branches, repositories or config files. Takeover depends on no registry or server of ours: the image builds from
   source.
   - **What the image holds:** the API's bundle, the admin's static files and core's and the official plugins'
     migrations; no Nuxt server. It runs as a non-root user from a base pinned to a digest, its health check on the
     readiness answer (point 13.1).
   - **Build once:** a release builds the image once and pushes it to GitHub Container Registry with a version tag and a
     channel tag ([0005](0005-releases-docs-and-the-native-flake.md)).
   - **Instances pull** their tag, however the host triggers it, and moving registries changes one setting; containers
     are replaced one at a time where the host offers it (point 13.5).
   - **Waves** (to be built): the demo instance, then a few clients, then everyone, with health checks between; a failed
     check stops the wave and keeps the previous version. An instance in maintenance is not counted as updated (point
     14.9).
   - **Pinning:** a client can stay on a fixed version and move up later.
   - **A site rebuilds after an update**, so new rendering code reaches static pages: a start whose SHADE or any
     plugin's version changed asks for one rebuild (what frontends read can come from any plugin); the first start and a
     start that only migrated ask for none, and maintenance holds it as it holds a publish's.
   - **The update notice** ([0001](0001-what-shade-is.md) point 10's one exception): opt-in, from a feed the operator
     chose, it names the newest release with its notes on Settings; it never downloads or installs anything.
6. **Database changes across every client:**
   - a backup is taken before migrations run, one per start, and the last few are kept;
   - releases only add tables and columns; removals come a release later, so the previous image still runs on the new
     database and rolling back is safe. A check enforces it on every pull request, from the first migration after the 0.1.0
     tag: over the migrations added since the last release tag, in core and in each plugin the workspace holds next to it
     (a plugin's own repository does not run it yet), it flags a dropped or renamed table or column, a changed type,
     `NOT NULL` without a default, a dropped constraint or unique index, and a constraint or unique index on an existing
     column the previous release's writes would break; a released migration that is edited, deleted or renamed is flagged
     too. A contract step that is meant names the release that stopped using the thing in a comment the check
     reads. Before the first tag it passes and says why. A release that cannot wait (an in-place conversion) is marked
     "needs maintenance" in its release file: `shade update` refuses it unless the operator passes the maintenance flag,
     and then switches maintenance on before the admin starts, updates in place and switches it off once every role is
     healthy (point 14); on Coolify the release notes tell the operator to do the same by hand;
   - every migration runs in the workspace's check against a full instance with every official plugin and realistic
     content, and core's run from an empty database before every database test;
   - only the `admin` container role (or `all`) migrates on start; the others wait for it (point 13.2);
   - which migrations are pending is asked once, over core and every plugin;
   - every upgrade is written down (versions, migrations, container, backup, time); no person starts one: an operator
     deploys the image;
   - an update is previewed before it is taken, from the release's file (its migrations and operator steps): the steps
     in between, the migrations, the plugins that will not run after it and the tasks not done. The upload is untrusted
     data, previewing runs nothing, and the admin's preview is audited; a plugin update's consent shows its changelog;
   - plugin updates are for server packages only; sandbox packages are later work:
     - **Staged.** A signed package that only fits a later SHADE is staged with its consent beside the installed
       version, and switched in on the migrating container after core's migrations; one that no longer checks out is
       dropped and reported, and the installed version keeps running.
     - **Several at once.** Up to five server packages in one transaction under one restart, each with its own consent;
       one that fails installs none.
     - **The kept version.** Installing or switching keeps the version it replaces; an admin may switch back to it, and
       forward again, after a restart, only when (a) it still checks out and what it requires is installed, (b) no
       applied migration of the plugin is missing from it, and (c) none of the plugin's data migrations ran since. Its
       capability states return when they fit exactly, otherwise its consent is asked; each switch is audited.

   **Until 0.1.0** (17 November 2026) no instance is live, so there is no data to protect: a schema change is a plain
   generated migration, an old name is renamed in place with no alias, kept name or conversion of rows, nothing is
   tested on data, and the history is squashed again just before 0.1.0; a database migrated by an earlier history is
   refused with a message to reset it, never converted. Migration numbers cited from before 17 November 2026 name the
   earlier history, in git. **From 0.1.0 on**, a release that converts data in place, renames, or moves tables between
   owners is a hand-written migration tested on data, with its own answer in its record (a rollback script, or two
   releases); its release notes say so and the operator switches maintenance on first (point 14.6).
   6.1 **Data migrations, the "copy" of expand and contract** ([0002](0002-what-belongs-in-core.md) point 9.2;
   "background tasks" in the admin). A release that changes how data is stored adds the new (expand), copies in the
   background while both images work, switches reads, and removes the old a release later (contract), with no
   maintenance mode:
   - **A task** has an id, a whole-number version and one batch per call with a cursor. Core registers its own in code;
     a trusted plugin declares them in its manifest, and an untrusted plugin with tasks is refused. No capability
     needed.
   - **Stored** one row per task in Postgres, with its state, cursor and progress; a done task keeps its row, so the
     same version never runs twice.
   - **Queued at start** on the worker for every task the database has not seen or holds at a lower version, which
     starts again; an older image beside a newer one leaves a higher stored version alone.
   - **A batch per job**, in one transaction with the task's row locked, so its writes and cursor are kept together; a
     dead worker loses only that batch. A locked row or an older image's version hands the job back without counting the
     try, as often as a rolling update takes; batches pause a second between them, so real work never waits.
   - **Stopping** (point 13.3) rolls the batch back and gives the job back uncounted; it goes on from the same cursor.
   - **Failing**: retried with backoff (4 more tries), then `failed` with its error. A plugin's task waits while the
     plugin is off; uninstalling forgets its rows.
   - **On Settings** (admins only): state, progress and error, with Pause, Resume and Retry, each audited. A failed task
     counts against the required feature's health ([0003](0003-the-code-and-the-api.md) point 20.6) until retried.
   - **Before the contract step.** A plugin's contracting version names the data migrations that must be done first,
     signed into its package; installing it is refused until they are, and the API leaves it out at start as a backstop.
     A first install has nothing to wait for. Core has no mark yet: a contracting release's notes say which tasks must
     be done, checked on Settings first. Core ships no task yet; the first expanding release brings the first.
   - **The plan and the order.** The upgrade plan is pure (migrations to run, plugins that no longer fit, tasks open,
     marks that block), and the order of an upgrade is written once and run by the migrating container.
7. **Installed plugins update on their own**, without a new image, in the same waves as SHADE's updates. Installs,
   updates and removals take effect after a restart the admin asks for: every process stops gracefully (point 13.3) and
   the host's restart policy starts it again.
8. **Automation grows with the number of instances**: a handful need the `stable` tag and a pull, which is where SHADE
   is today; tens (to be built), a release script deploying in waves through the orchestrator adapter; many (to be
   built), a page listing every instance's version, health and pinned state. Release cadence is still to be decided.
9. **SHADE's own site has its own images**, in its own repository ([0016](0016-frontends-and-the-rendering-core.md)):
   the runner builds the site on start and on every call of its build hook (with a token) into a new folder, switches to
   it in one step and serves it with Caddy; builds queue one at a time and the newest two are kept.
10. **A small server is 1–2 vCPU and 2 GB RAM**, host-neutral: Postgres, Redis, the three API containers (about 85 MB
    each) or one `all`, the sandbox, the site and its build fit, with each container capped. The budget per process is
    in `deploy/README.md`.
11. **Isolation stays inside the container.** Real cgroups, or a container per untrusted plugin, need privileges a
    hosted container lacks; untrusted plugins get heap caps and a watchdog instead
    ([0011](0011-trusted-and-untrusted-plugins.md)). A client service (0006 point 2) is the admin's choice, never the
    plugin's.
12. **Scaling.** One instance may run several `admin`, `public` and `worker` containers behind a load balancer, with one
    Postgres primary (managed failover where offered), one Redis, and S3 for files:
    - every container is stateless; what they share goes through Postgres and Redis, and one-at-a-time work holds a
      lease;
    - **S3 is required once an instance runs more than one container**: a local volume is seen by one only
      ([0008](0008-content.md));
    - with two or more `public` containers, a host that replaces one at a time updates without a gap (point 13.5);
    - (when a client asks) read replicas for the content API, reading one's own writes (a build reads what it
      published);
    - still one client per instance: a bigger client gets more containers, never a share of another's (point 16).
13. **Readiness and graceful shutdown**, the same on every container role. Before this, the health answer said only that
    the process listened, and a stop cut requests and live streams in flight.
    - **13.1 Two health answers.** Liveness checks nothing outside the process, so a database or Redis outage never
      restarts a container; (to be built) it also says when the event loop is stuck. Readiness, the one the image, the
      template and proxies call, is ready only when Redis, the database, start-up, the migrations and a running
      container all are; maintenance never makes it unready (point 14.9). It names checks only, never an address or an
      error, and keeps outside answers for 2 seconds. There is no files check: it would write to storage on every probe.
      Until start-up is done the server answers only the health checks.
    - **13.2 Migrations are checked, not assumed.** Every container that does not migrate itself waits in start-up, not
      ready, for core's migrations and then its plugins', up to 5 minutes, then stops naming the first one missing. An
      older image on a newer database is ready: releases only add (point 6).
    - **13.3 Graceful shutdown**, on a stop signal or a restart the admin asked for, after a drain delay (3 seconds in
      production, `SHADE_DRAIN_DELAY_MS`) and within one deadline counted from its end (30 seconds; 120 on `admin` and
      `all` in production, which take uploads; `SHADE_STOP_GRACE_MS`):
      1. readiness turns unready at once, so a proxy stops sending requests, and background work starts to stop;
      2. for the drain delay the server still serves every request and keeps its connections, so a proxy that has not
         yet seen readiness change never finds a connection cut under a request; every answer carries
         `Connection: close` and idle connections are left alone, so the proxy's pooled connections go as they are used.
         SHADE's own `starting` and `stopping` 503s carry `X-Shade-Unready`, so a proxy that can retry on a response may
         retry them elsewhere; other 503s (maintenance) don't;
      3. no new connections (a proxy that finds containers by name gets a refused connection and tries another); idle
         ones close, and requests in flight run until done or the deadline;
      4. open live streams end with a reconnect, so pages reconnect to another container at once; a stream asked for
         once the listener has closed is refused with a marked 503;
      5. background work, from step 1: schedule runs and queued jobs get the deadline less five seconds, counted from
         the signal, then are aborted, rolled back and given back uncounted; processes get their stop timeout;
         leases are given back as each ends;
      6. (to be built) thread tasks in flight get the deadline, then their thread ends; today they end with the process;
      7. the runtime closes and the process exits 0; at the deadline it logs what still ran and exits 1. A second signal
         does nothing; a signal during start-up ends the wait cleanly.
    - **13.4 The deploy template follows**: a stop grace over the drain delay plus the deadline (130 seconds on
      `admin` and `all`, 40 on `public` and `worker`), the image's health check on readiness, and `public` and
      `worker` waiting for the admin's health. **Listen when ready, on two ports**: Caddy cannot retry a request on a
      response (checked on 2.11.9: only on a connection error, and a 503 reaches the visitor), so the own-server
      template (`SHADE_HEALTH_PORT=4001` on `admin`, `public` and `all`) answers `/health` and `/health/live` on a
      port of its own from the start, which the image's health check asks and nothing routes or publishes, and opens
      the API's port, 4000, only once start-up is done. A container that is starting or migrating refuses the
      connection, which Caddy retries on another container for any method, because nothing was sent. Where the
      variable is unset (Coolify, development, tests) the one port listens at once and answers 503 `starting` as
      before. The template's Caddy finds every container of a role through Docker's DNS once a second, runs no active
      check, leaves a container that refused a connection out for a second, holds a request up to 15 seconds for a
      container, retries a reset on `GET`, `HEAD` and `OPTIONS`, keeps a browser on one admin with a cookie, keeps
      streams for 5 minutes past a reload and answers "Starting, back in a moment." when no container does (a 502 without
      `Retry-After` for a method that is not safe to send again). The deploy update-check's `--scenario two-public` stops
      each of two `public` containers under load and starts a new one beside the other, and checks that no request failed;
      it does not stop a container while the only other one is still starting. An upload that outlasts the admin's deadline fails, and the admin says
      so and asks the person to try again.
    - **13.5 Rolling updates where the host offers them**: with two or more `public` containers, the admin first, then
      the others. On a server of one's own, `shade update` starts a second container of each role on the new image beside
      the old one and stops the old one once the new one is healthy (the admin first, then `public` and `worker`); the
      small profile does the same for its one container when the memory holds two, and recreates it in place when it
      does not. Postgres, Valkey and Caddy cannot be updated without a gap there: the update names them first and
      restarts them last. Where the host does not roll (Coolify's compose resources), an update is a restart of seconds
      that points 13.1 to 13.3 keep clean; the docs say how to get rolling updates. No host-specific code.
14. **Maintenance mode**: closing an instance on purpose, for a data conversion, a large import or the check after a
    restore, so visitors get a clear "back soon" instead of a proxy's error page and admins can still work. It reuses
    the module switch's gates ([0003](0003-the-code-and-the-api.md) point 20.5).
    - **14.1 One state, two ways in.** The switch, with an optional plain-text message (one line, 200 characters), is
      one row, audited and announced; every container follows it and re-reads it every 5 seconds. An environment
      variable closes a container that cannot use its database (a restore, a broken database): it starts nothing and
      refuses everything but the always-open routes and the admin's files, admins included.
    - **14.2 What each sees while it is on.** Static pages stay up; forms, checkout and islands get a refusal naming
      maintenance with the admin's message, so a page shows its own text. The user API answers 503 with a retry time,
      nothing logged, and a payment provider retries its webhook; live streams reconnect and new ones are refused;
      signed-in users stay signed in. The content API keeps its reads and refuses writes; rebuilds wait until it ends.
      Team members allowed in work under a banner; the rest of the team sees "back soon"; tokens, the data API and MCP
      are refused. Always open: the health checks, `security.txt`, the OpenAPI document and the admin's own files and
      uploads.
    - **14.3 Who gets in.** Only the admin role: never a custom role, a plugin, a token or MCP; no user.
    - **14.4 On and off**, in Settings or with a console command, which is the way back when the admin cannot be
      reached. The environment variable wins over the row until the container restarts without it. Switching it on asks
      for no new sign-in: it is undone in one click and audited.
    - **14.5 Restore leaves it on.** A replacing restore refuses while a worker heartbeat is fresh, or while Redis
      cannot be asked unless the operator says every worker is stopped; a fresh heartbeat refuses whatever they say.
      After it, the restored database is in maintenance, so an admin redoes the erasures and checks before switching it
      off.
    - **14.6 Migrations do not switch it**: the start-up gate covers them (point 13.1); a release that converts data in
      place says so and the operator switches it on first.
    - **14.7 Across containers.** `admin` and `public` gate requests and let those in flight finish. The worker keeps
      its heartbeat and health, so its error does not fire, and pauses the rest (14.8).
    - **14.8 Background work.** The queue claims nothing and jobs wait; schedules skip their due times (plugins' runs
      are lost, so a plugin that must not miss one checks what it missed; core's backup catches up); processes stop and
      start again after. Thread tasks run only in requests, which are refused.
    - **14.9 Health.** Readiness stays ready, marked as in maintenance, so a proxy keeps routing visitors to SHADE's own
      503; the environment variable's mode leaves out the database and Redis. Update waves (point 5) read the mark.
15. **Usage limits per instance**, so an operator who hosts several instances on one server can protect them from each
    other and sell plans. Before this, nothing limited what an instance stores or sends in total.
    - **15.1 Limits are the operator's, in the environment**, a whole number or empty for none, never stored: storage,
      database size, entries, active team members (tokens do not count), users, emails per day (in the site's time
      zone), queued jobs, and API requests per month (counted only, 15.5). No screen, setting or token raises one.
    - **15.2 They are not licence keys.** Nothing is signed, calls home or names a plan or seller; whoever runs the
      server changes them, and a client who leaves ([0001](0001-what-shade-is.md) point 7) runs without any.
    - **15.3 Kv keeps its quotas.** Plugins' kv quotas and private files' size stay per plugin
      ([0013](0013-capabilities-shade-gives-plugins.md) points 14 and 17); kv counts toward the database size, private
      files toward storage too.
    - **15.4 At the limit, new things are refused; nothing is ever deleted.** The refusal names the limit and says to
      ask whoever runs the server ([0003](0003-the-code-and-the-api.md) point 19). Storage refuses new uploads and
      growth; the database size refuses only the team's creations, never visitors, plugins or the system, so no order is
      lost; entries, team members and users refuse one more, a sign-up with a key the site can show; emails over the day
      are logged and not sent, except SHADE's own account, security and alert mail and mail with a link; a plugin's new
      job is refused, core's never, and jobs already waiting run. Reading, editing, publishing and deleting always work,
      and deleting makes room. A limit lowered below what is there refuses only what is new; no grace above 100%.
    - **15.5 API requests are counted, never refused**: refusing would take a client's site down for a number. They are
      counted per hour in Redis, kept 62 days, and warn only; the rate limits stop floods.
    - **15.6 Counted cheaply**, never a full scan on a request: each part that owns a count registers it with the limits
      part. Storage, team members, users and entries are kept as counters (the kernel's `counters` table, one row per
      owner and kind — entries per collection, a plugin's files' bytes and kv keys, the Usage limits), written in the
      write's own transaction with one upsert and read under a lock per limit in the check, so concurrent writers
      cannot pass a limit together; a counter that cannot be read fails closed. A schedule reconciles the counters
      with a count once a day and reports a drift; the `core:counters` data migration fills them once. The rest come
      from a snapshot every 5 minutes, which may let a few minutes' worth past and is counted live once stale. (Amended
      by RS5h, 16 December 2026.)
    - **15.7 Warn at 80%.** At 80% and 100% the admin shows a banner to those who may read settings, and an alert is
      raised once per limit and level a day ([0018](0018-errors-alerts-and-security-testing.md) point 7).
    - **15.8 The operator sees it too**, in the metrics ([0018](0018-errors-alerts-and-security-testing.md) point 11.4),
      without being an admin of any instance.
    - **15.9 A Usage card on Settings**: each limit used, its maximum or "No limit", and when it was counted. "Set by
      whoever runs your server." No button.
    - **15.10 Left to Docker, the host and the bucket**: CPU, memory, processes (the template's limits), disk quotas, a
      bucket's quota and services' limits (0006 point 2.2). SHADE does not measure what the host limits better.
16. **One client, several instances** (when a client asks). Nothing is built until a client asks; it is written down so
    the first client who outgrows one instance meets a plan, not a redesign. One Postgres primary, never sharded, is the
    one limit that does not move, and no small or medium business is near it; raw event data is the likely exception.
    - **16.1 One instance first**: grow up before out: more containers (point 12), partitioning append-only tables (a
      record of its own, when the load test shows the need), then read replicas.
    - **16.2 Three shapes.** **Separate instances** (per brand, country or site), each standing alone, are supported
      today; content moves by export and import ([0007](0007-postgres-and-redis.md) point 11) or a sync over the content
      API with a read token. **One workload apart** (a plugin's events on an instance of its own Postgres), the way to
      scale out, needs only links (16.3): a screen, sealed link tokens and webhook subscriptions across a link. **Split
      by function** (a shop, a site and appointments used as one system) is allowed only once 16.4 to 16.6 are built
      (references and their check, shared users per link, privacy across links), and only through links, with events
      that tolerate being sent twice; 16.7 says how. Several instances stay one client's; one never holds several.
    - **16.3 Linked instances.** A new, small concept, the base of the last two shapes. An admin on each side adds the
      other on a **Linked instances** screen with its address and a token that side made: two tokens, one each way, each
      with only the link's actions (a content read, a webhook subscription, the privacy calls of 16.6), sealed with the
      vault. Each side lists its links, their last use and what each may do; adding, changing and removing one is
      audited, emailed to every admin and needs signing in again ([0010](0010-permissions.md)), so a link is as strong
      as a plugin approval. Events cross as SHADE's signed webhooks, reads as API calls with the link's token; nothing
      reads another's database. A link names the SHADE version range both support, and the screen warns when one side
      leaves it. Both sides must be the same client's: SHADE cannot check that, so the operator does, and the docs say
      so.
    - **16.4 References across instances** use one format, `shade://<instance address>/<collection or kind>/<id>`, a
      plain value with no foreign key; a reference field may point at a linked instance. Each side checks them on a
      schedule and lists the dangling ones, as the media "who uses this?" check does, never deleting anything itself.
      The address changes only when an instance moves, and the docs say how to update references then.
    - **16.5 Signing in across instances, per link and only when chosen.** Users: off by default; a client who wants one
      customer account across two instances turns it on for that link, and one instance becomes the OpenID Connect
      provider the other trusts for users only; separate accounts per brand leave it off. Roles stay per instance: the
      provider only says who someone is. The team stays per instance (16.8); a client's own identity provider (Microsoft
      Entra ID, Google Workspace) may later sign the team in on every instance through a generic OpenID Connect sign-in,
      a record of its own. SHADE instances never act as the team's provider for each other.
    - **16.6 Privacy across instances.** A find, export or erase ([0017](0017-privacy-and-the-european-market.md)) on an
      instance with links offers to run on every linked instance; each runs it itself with its own checks, the instance
      that started it shows one report, and one that cannot be reached is named and keeps the request open.
    - **16.7 Split by function, if it is ever used**: the frontend reads each instance's content API, and customers sign
      in at the provider instance (16.5). Entries point at each other with 16.4's references. Work that touches two
      instances is an event, never a shared transaction: each receiver handles the same event twice without harm (it
      keeps the ids it applied) and applies late events in order of their time. Each instance is backed up and restored
      alone, then asks its links to resend the events since the backup, so each keeps what it sent as long as backups
      are kept ([0007](0007-postgres-and-redis.md) point 9), which the queue ([0007](0007-postgres-and-redis.md) point
      8) does not do today: built with this shape. Each team signs in to its own instance; a person in two teams has two
      team accounts (16.5).
    - **16.8 Why the team does not share a sign-in between instances**: one stolen password, session or second factor
      would open every instance; the provider instance must never fall, or nobody signs in anywhere (or an attacker
      everywhere), and each instance would keep an emergency admin as a second way in; every instance must check a
      token's issuer and audience; the provider may say who someone is, never what they may do, so roles and `can()`
      stay local; signing in again (plugin approval, backup downloads, exports; [0010](0010-permissions.md)) would have
      to ask the provider for a fresh second factor; and a client who leaves must take or replace the provider. The one
      gain, one place to switch off a leaving team member, comes from the client's own identity provider (16.5).
17. **Secrets generated on the first start.** Setting an instance up asks for no secret: on its first start SHADE
    generates each one that is not set (an empty value is unset) and keeps it in the instance's own volumes, one file
    per secret. They are `APP_SECRET`, the backup key and the passwords between SHADE's own containers (its Postgres,
    the rehearsal's Postgres, Redis). Each container holds only the ones it reads: one volume for every API container
    (`APP_SECRET` and the passwords of SHADE's database role and Redis), one for the admin and the worker (the backup key
    and the rehearsal's password), and one for Postgres alone (its superuser's password), so the public container never
    holds the backup key or a database superuser's password. The backup target and the bucket's keys live in the admin's
    and the worker's volume too, set once in the admin container with a console command (the admin mounts that volume
    writable for it, every other container read-only), and the public role reads no backup setting at all, so it holds
    none of them even on a host that gives every container every variable. A value set in the environment always wins, so an operator
    who keeps secrets elsewhere goes on doing so; removing it later brings back the generated one, which the data sealed
    or encrypted meanwhile does not open. Every container reads the same files: a secret is created whole or not at all
    and only once, so containers starting together never hold different ones. The doctor and `env --check` say which
    secrets were generated and which set, never a value. The volumes go when the server goes, and a backup restored on a
    new instance opens neither its files without the backup key nor its sealed values (providers' keys, two-factor
    secrets: [0007](0007-postgres-and-redis.md) point 12) without the `APP_SECRET` they were sealed with. So the owner
    keeps a copy of both apart from the server and confirms it once: an admin signed in themselves (never a token, a
    plugin or MCP) confirms it through the admin API (`POST /api/backups/kept-copy`), audited. The confirmation is tied to a
    hash of the two values, never the values, so it stops counting once either changes. Until then it is not confirmed,
    and the doctor's `kept-copy` check and the System status say so; the screen that asks is part of onboarding, later
    work. How it is built: `deploy/README.md` and `apps/api/README.md`.
18. **The owner's account on the first visit.** Setting an instance up asks for no console step either: once it has
    started, the owner opens the admin's address and creates the first admin there, with the one-time code the admin
    container printed in its log. The guard and its limits are [0009](0009-signing-in.md) point 2's. `create-admin`
    stays for scripts, Desk and an instance behind a proxy that hides the admin's address; the guides lead with the
    first visit. With point 17, an instance is set up by starting it and opening the admin.

## Rejected alternatives
- **Many clients sharing one server's database or process**: ownership, handover, backups and deletion per client need
  one instance per client, and no cross-client bug is possible by construction. Instances may share hardware (point 15).
- **Multi-tenant instances**: every query would need the tenant, one bug would show one client's data to another, and
  backups, exports and deletion per client would be partial.
- **Sharding one client's database**: it breaks transactions and references, including privacy's find and erase, for a
  size no small or medium business reaches.
- **One Coolify app built per client from GitHub**: it tied updates to GitHub and built the same code once per client.
- **Client repositories or branches**: every client runs the same tested image.
- **A Coolify-only setup in core**: a client who leaves, or a developer who takes over, must run the image anywhere.
- **Background work falling back to `admin`** when no worker runs: two places for the same work, and it hides a missing
  worker; the template's worker is enough, and the admin says when it is missing.
- **Side containers started by a plugin without operator approval**: the Docker socket or API would give a plugin the
  server.
- **Side containers beside client services** (0006 point 1; [0002](0002-what-belongs-in-core.md) point 9.4): two ways to
  run a container next to SHADE; a plugin names the service it needs instead.
- **A private registry and build runner on RG Digital's server**: see
  [0005](0005-releases-docs-and-the-native-flake.md).
- **Plugins in other languages inside SHADE's process or sandbox** (0006 point 2): one runtime for every language is out
  of reach, and the sandbox's guarantees are `workerd`'s.
- **Client services only through Coolify's adapter** (0006 point 2): no consent, audit or scoped token per service for
  SHADE's admins. Since Coolify can scope tokens to projects and resources, the adapter stays possible.
- **One health answer for everything, also used for restarts** (point 13): a database outage would restart every
  container over and over. Liveness restarts; readiness only stops traffic.
- **Keeping health at 200 whatever happens** (point 13): a container that lost Redis keeps getting traffic.
- **A separate readiness path** (point 13): the existing health path is what Docker and Coolify call.
- **Retrying start-up in a loop to wait for migrations** (point 13): every try reloads the plugins and fills the error
  log.
- **Every container role migrating, with a lock** (point 13): two image versions racing on one database.
- **Dropping work in flight at a stop and relying on retries** (point 13): jobs would rerun
  ([0007](0007-postgres-and-redis.md) point 5), but a visitor's request or an editor's save would fail.
- **Only stopping the containers** to close an instance (point 14): visitors get a proxy's page, and after a restore it
  serves before the erasures are redone.
- **Maintenance as one more module on the switch** (point 14): the kernel, team, audit and settings have no switch
  ([0003](0003-the-code-and-the-api.md) point 20.5), and maintenance must close them to all but admins.
- **Maintenance on automatically for every migration** (point 14): ordinary releases only add, and a switch that fails
  to turn off closes an instance nobody chose to close.
- **Closing the content API's reads in maintenance** (point 14): every per-request frontend would go down; the
  environment's mode closes everything when needed.
- **Unready health in maintenance** (point 14): proxies would show their own page, and Compose would hold `public` back.
- **A custom role switching maintenance** (point 14): it shuts everyone else out, so only the admin role may, as with
  backup downloads ([0007](0007-postgres-and-redis.md) point 10).
- **Signing in again to switch maintenance on** (point 14): it is undone in one click and audited; a prompt slows an
  incident.
- **Usage limits in the database, set in the admin** (point 15): a client's admin could raise their own plan.
- **A signed plan file or a licence server** (point 15): a licence key, which [0001](0001-what-shade-is.md) rules out,
  and it fails when the seller is gone.
- **Deleting the oldest to make room** (point 15): it loses data nobody decided to lose.
- **Counting with a full scan on every write** (point 15): it gets slower as the instance grows.
- **Refusing API requests over a monthly limit** (point 15): it takes a client's site down (point 15.5).
- **A 10% grace above a limit** (point 15): the warning at 80% is the grace.
- **Refusing visitors' submissions and orders when the database is full** (point 15): losing an order is worse.
- **Measuring disk per volume in SHADE** (point 15): the host knows its disks; SHADE would guess.
- **Instances reading each other's databases** (point 16): it ties both to one schema and skips every permission check.
- **Declining the split by function outright** (point 16): kept behind 16.4 to 16.6, so a client who outgrows one
  database has a path that does not start with a rewrite.
- **One sign-in for the team across instances, with an instance as provider** (point 16.8).
- **Shared customer accounts always on, or never** (point 16): one brand wants a single account, another its customers
  apart; per link, chosen.

## Threat model
The deployment template's settings and its smoke test are in [0018](0018-errors-alerts-and-security-testing.md).
shade-programs' `test/docker.test.ts` runs only with `SHADE_PROGRAMS_DOCKER_TESTS=1`, and its echo test only with
`SHADE_PROGRAMS_ECHO_IMAGE`; `test/store.test.ts` skips the mode check on Windows.

| Threat | Defence | Proven by |
| --- | --- | --- |
| A container role serving routes of another container role (the public container role, exposed to visitors, serving the team's routes) | Each container role registers only its own route groups | `apps/api/test/sweep/access-sweep.ts`: "serves none of the admin role's routes on the public role (decision 0004)" |
| Two copies of a schedule running at once on several replicas | One worker takes each due time (SET NX), and the run holds a Redis lease ([0007](0007-postgres-and-redis.md)) | `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back"; `shade/kernel/coordination/contract.ts`: "marks a due time once across holders, until it expires" |
| A worker container serving HTTP routes | The worker container role serves the health checks only | `apps/api/test/sweep/access.test.ts`: "the worker container role serves only the health checks"; `pnpm deploy:smoke`: "worker: serves nothing but /health" |
| Background work silently not running (no worker), or running where it should not | No fallback: `admin` and `public` run no schedules; the worker's heartbeat, and a clear error in the admin without one (never on `all`), logged once an hour | `apps/api/test/sweep/access.test.ts`: "runs no schedules or queued jobs on the admin container role"; `apps/api/test/bootstrap/worker.test.ts`: "shows the admin a clear error when no worker heartbeat has come in for two minutes", "never shows the error on the all container role, which runs the background work itself", "records that background work is not running once an hour across the admin containers, never before two minutes"; `e2e/tests/health.spec.ts`: "shows every screen the error, in English and Dutch, while no worker container answers"; `test/scripts/deploy-template.test.ts`: "always has a worker: the same image and settings, the instance's database and Redis, no port, and time to end a run (point 3)"; `pnpm deploy:smoke`: "admin: says background work is not running while no worker heartbeat comes in" |
| A plugin's process running on the `admin` or `public` container role, beside the team's or visitors' requests | Only the worker container role (and `all`) starts the supervisor | `apps/api/test/bootstrap/processes.test.ts`: "never runs a process on the admin or public container role (point 3)" |
| The `public` container role (visitor traffic) reached with more than reading: a build or program token, the data API, MCP | It serves the content API to read tokens only (`readTokenOnly`), without the build's route, and mounts neither the data API nor MCP | `apps/api/test/sweep/access.test.ts`: "serves the content API on the public role to read tokens only, as the admin role serves it to them (point 3)"; `apps/api/test/bootstrap/app.test.ts`: "public role serves the content API, but not the build route, the data API or MCP (point 3)"; `pnpm deploy:smoke`: "public: serves the content API to a read token", "public: refuses the content API without a token or with a build token", "public: serves neither the data API nor MCP" |
| A singleton process running on two workers at once | A Redis lease per process; a lost renewal stops it at once; a new worker waits in standby | `shade/test/kernel/processes/supervisor.test.ts`: "runs a singleton process on one worker only", "stops a singleton at once when its lease is lost", "lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases" |
| A rollback breaking on a newer database | Releases only add tables and columns; a backup before migrations | shade-workspace: `pnpm migrations:check` (point 6), in the workspace's CI (old 0017's registry pipeline was never built) |
| A database migrated by a squashed history, half converted | Until 0.1.0 nothing is converted: the runner refuses a history without the baseline and says to reset (point 6); from 0.1.0, renames are hand-written migrations tested on data | `shade/test/kernel/db/migrate.test.ts`: "fails with a reset message when core's history lacks the baseline", "fails the same way for a plugin's history" |
| One client's data reaching another | One database, one Redis and one set of secrets per instance; nothing shared | By construction; no test |
| A program calling SHADE beyond what it declared (0006 point 2) | A token per program (kind `program`), limited to its declared actions and never one that stays with admins, on the content and data APIs only (never MCP), audited as `program:<name>`; it stops with its approving admin's account and goes when the program is revoked | `shade/test/features/programs/server/programs.test.ts`: "checks a declaration: its shape, its ports and the actions it uses, each problem by itself", "gives an approved program a token, shown once, that does exactly what it declared, as program:<name>", "ends the token when the admin who approved it is deactivated, as every token of theirs", "revokes a program with its token: its next call is refused, and it may wait for approval again"; `e2e/tests/programs.spec.ts`: "approves a program after signing in again with a passkey, starts it with its token through the host, and revokes it (decision 0006 point 2)" |
| A program's token leaking (0006 point 2) | Only its hash is kept in SHADE; a new one at every start replaces the last; on the host it is in the 0600 state file, never logged, never answered by a route, never on a `docker` command line (`--env NAME` without its value); audit entries hold its prefix only | `shade/test/features/programs/server/host.test.ts`: "gives the program a new token at every start, through the host; the old one goes once the host has it (step H6)"; shade-programs `test/programs.test.ts`: "keeps SHADE's token for restarts and never shows it, and a new start brings a new one", "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network"; shade-programs `test/store.test.ts`: "is kept in a JSON file and read back"; shade-programs `test/docker.test.ts`: "gives the echo program its SHADE token and address, never on a command line". Not tested: that SHADE keeps only the hash, the state folder's mode 0700, and that the host never logs the token |
| A program reaching the Docker socket or the machine (0006 point 2) | The host alone holds the socket; a program's container runs as a non-root user, drops every capability, has `no-new-privileges`, a read-only root, its limits, no mount, no published port, never privileged (checked flag by flag before every `docker run`); no program runs under gVisor | shade-programs `test/programs.test.ts`: "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network"; shade-programs `test/confinement.test.ts`: "never lets a program have privileges, the socket, mounts, published ports or another network", "runs every program as a non-root user"; shade-programs `test/docker.test.ts`: "pulls, scans and runs a program confined, and restarts it when it stops". Not tested: that the host alone holds the socket (how it is deployed) |
| A program reaching other programs (0006 point 2) | A network of its own per program, internal (no way out); only the host joins it | shade-programs `test/programs.test.ts`: "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network", "refuses a network of its name that is not internal", "joins the host's own container to the program's network as the egress, when it runs in one"; shade-programs `test/confinement.test.ts`: "never lets a program have privileges, the socket, mounts, published ports or another network"; shade-programs `test/docker.test.ts`: "pulls, scans and runs a program confined, and restarts it when it stops" |
| A program reaching the host's API (0006 point 2) | The host joins each program's network for the egress, so its API port is reachable there: every `/v1` route needs `SHADE_PROGRAMS_TOKEN`, compared in constant time, which no program is given | shade-programs `test/app.test.ts`: "answers its instance only, with the shared token"; shade-programs `test/programs.test.ts`: "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network" (the container's environment). Not tested: the comparison in constant time |
| A program reaching SHADE other than through its token (0006 point 2) | Only the API origin the operator set (`SHADE_API_URL` on the host) is let through the egress besides the declared hosts; the API still checks the token on every request | shade-programs `test/egress.test.ts`: "opens a tunnel to exactly the API's host and port, private and not 443", "forwards plain HTTP to exactly a plain http API origin, without the proxy's headers", "still needs the program's token, and refuses plain HTTP to any other origin", "takes no plain HTTP when the API is https: only the tunnel"; `shade/test/features/programs/server/programs.test.ts`: "revokes a program with its token: its next call is refused, and it may wait for approval again" |
| A program leaking data to an outside host (0006 point 2) | Declared hosts only, over port 443 through `CONNECT`, every resolved address public, the tunnel pinned to the address checked (no DNS rebinding), redirects checked hop by hop; each decision in its log | shade-programs `test/egress.test.ts`: "opens a tunnel to a declared host over 443, to the address it checked", "refuses a host the declaration does not name, another port and an address", "refuses a declared host whose DNS answers a private, loopback or metadata address", "refuses plain HTTP through it", "takes only a running program's own token"; shade-programs `test/networks.test.ts`: "knows every address that is not the public internet, in IPv4 and IPv6, mapped forms included"; shade-programs `test/oversight.test.ts`: "copies new lines only, both streams in order, with the host's own lines among them". Not tested: redirects checked hop by hop |
| SHADE reaching a program by a plain address (0006 point 2) | Never: calls go through the host, only to a running approved program, on a declared port, at its container's address on its own network; a path only (never `/.well-known/shade/`), a short list of headers, size and time limits | `shade/test/features/programs/server/host.test.ts`: "calls an approved, running program through the host and answers a Response", "calls only approved programs", "lets a plugin call only the programs its programs capability names"; shade-programs `test/calls.test.ts`: "goes to the running program's declared port on its own network, and answers what it said", "returns a redirect as it is, never following it", "refuses another port, a program without one, a body on GET, and anything but a plain path", "fails a program that cannot be reached, answers too much or not in time, and logs it", "calls a running program with the token only, and takes a revoked one off the host" |
| A program keeping personal data out of reach (0006 point 2) | It declares it and answers find and erase; a lookup or erase that cannot reach it fails with the reason; the erase asks programs before SHADE deletes its own, outside any transaction | `shade/test/features/programs/server/host.test.ts`: "refuses a declaration that keeps personal data without a port to answer on", "finds and erases what a program keeps by address, with the rest of the person's data", "asks a program that keeps data by account with the ids of the person's accounts, read before the account goes", "fails the lookup rather than leaving a program's data out unseen", "erases the programs first, outside a transaction: one that fails stops the erase before SHADE deletes anything", "erases what a program keeps for a deleted account through a job, once the host can be reached"; shade-programs `test/calls.test.ts`: "asks the fixed paths with the person, and checks the answers", "names the person the way the program keeps them, and only for a program that keeps personal data", "refuses an answer that is not the convention's" |
| An image other than the approved one (0006 point 2) | Pinned by digest, the pulled digest checked, scanned by Trivy (high or critical with a fix refuses it) | `shade/test/features/programs/server/programs.test.ts`: "checks a declaration: its shape, its ports and the actions it uses, each problem by itself"; shade-programs `test/declaration.test.ts`: "refuses an image by tag, private hosts, unknown keys, odd limits and a port twice, saying where"; shade-programs `test/programs.test.ts`: "pulls the pinned image, checks its digest, scans it, then runs it confined on its own network", "refuses an image whose digest is not the approved one", "refuses the start when the scan finds a high or critical vulnerability with a fix, with the findings", "refuses the start when the scan does not finish" |
| A compromised host (0006 point 2) | It holds no SHADE secret beyond each running program's current token and its own `SHADE_PROGRAMS_TOKEN`; revoking a program deletes its token at once, and a new `SHADE_PROGRAMS_TOKEN` cuts the host off | `shade/test/features/programs/server/programs.test.ts`: "revokes a program with its token: its next call is refused, and it may wait for approval again". Not tested: that the host holds no other SHADE secret, and that a new `SHADE_PROGRAMS_TOKEN` cuts it off |
| The readiness answer telling an outsider about the database or Redis (point 13) | Check names and up/down only; no addresses, versions or error text | `apps/api/test/bootstrap/readiness.test.ts`: "is not ready when %s, naming only that check" |
| A flood of probes loading the database (point 13) | Outside answers kept for 2 seconds; liveness checks nothing outside the process | `apps/api/test/bootstrap/readiness.test.ts`: "keeps the outside answers for two seconds, but reads stopping fresh"; `apps/api/test/routes/web.test.ts`: "turns /health down at once when the container stops, while /health/live still answers" |
| A shutdown that never ends, holding a schedule lease (point 13) | One deadline, then exit 1; leases given back at run end, or expiring by their TTL (`SCHEDULE_LEASE_TTL_MS`) when Redis doesn't answer | `apps/api/test/bootstrap/shutdown.test.ts`: "exits 1 at the deadline, saying what was still running", "does nothing on a second signal" |
| A shutdown cutting requests in flight (point 13) | Readiness down at once, no new connections, requests in flight finish before the runtime closes | `apps/api/test/bootstrap/shutdown.test.ts`: "turns readiness down and refuses new connections at once, lets the request in flight finish, then closes the runtime and exits 0"; `pnpm deploy:update-check --scenario two-public` stops each of two public containers under load (not one while the only other is still starting) |
| A container serving on a database without its migrations (writes to columns that aren't there) (point 13) | Not ready until every migration of the image is applied; exits after the wait | `apps/api/test/bootstrap/migrations.test.ts`: "names the migrations of the image the database has not applied, and is fine with a newer database"; `apps/api/test/bootstrap/start.test.ts`: "says not ready while it waits, and is ready once the admin has migrated", "gives up with what to do after the deadline" |
| A visitor or a token writes during a data conversion or after a restore (point 14) | One gate before every route but the always-open ones; tokens and MCP refused | `apps/api/test/http/middleware/maintenance.test.ts`: "answers visitors 503 with Retry-After: 120 and the admin's message, readable by the site, until an admin switches it off", "refuses every token, the data API and MCP, and leaves the user API and the team's sessions to their own gates", "keeps the content API's reads and the admin's files, and refuses their writes" |
| A stolen admin session closes the instance (point 14) | `maintenance.manage` for the admin role only; audited; the banner shows who and since when | `shade/test/modules/operations/status/server/maintenance.test.ts`: "is the admin role's only: never an editor's, never part of a custom role", "switches on with a message, audited and announced, and this container follows at once; off drops the message"; `e2e/tests/maintenance.spec.ts` |
| Admins locked out by the switch (point 14) | Admins pass the gate; the console command switches it off without the admin | `apps/api/test/http/middleware/maintenance.test.ts`: "lets admins work and sign in, shows every other team member the refusal, and refuses tokens, the data API and MCP"; `apps/api/test/console/maintenance.test.ts`: "switches on with a message and off, and says what it did" |
| A lost message leaves a container serving (point 14) | Re-read every 5 seconds, and at once after Redis comes back | `shade/test/kernel/coordination/follow.test.ts`: "re-reads at once after a reconnect, for the messages it may have missed"; the 5-second re-read (`UNTRUSTED_SWITCH_REREAD_MS` in `apps/api/src/bootstrap/follow.ts`) has no test of its own |
| The message used to inject markup on a frontend (point 14) | Plain text, 200 characters, returned as JSON and shown as text | `shade/test/modules/operations/status/server/maintenance.test.ts`: "takes plain text only, at most 200 characters on one line, without markup" |
| The answer telling an outsider why it is down (point 14) | Only the code, the key and the admin's message; no reason, version or error | `shade/test/kernel/maintenance.test.ts`: "refuses with the code, the key and only the admin's message, never the message of the environment's mode" |
| A restore over a running instance (point 14) | Refused while a worker heartbeat is fresh, or Redis cannot be asked without `--worker-stopped`; a database that is not empty still needs `--replace` | `apps/api/test/console/restore.test.ts`: "with --replace refuses while a worker wrote its heartbeat in the last two minutes, before it asks or empties anything", "refuses a database that is not empty, and with --replace asks for the instance's name before it empties anything" |
| Erased personal data served again after a restore (point 14) | The restore leaves maintenance on until an admin switches it off | `apps/api/test/console/restore.test.ts`: "restores into an empty database, the media into the volume, and says the migrations and rows match"; `shade/test/modules/operations/status/server/maintenance.test.ts`: "is switched by the console and a restore as the system only, and every container reads it again" |
| An admin raises their own limit (point 15) | Limits only in the environment; no route writes them | `apps/api/test/config.test.ts`: "reads each limit from the environment only, empty or missing for none"; `apps/api/test/sweep/access-table.ts`: `GET /api/settings/usage`, the only route |
| One instance fills the shared disk with media (point 15) | `SHADE_LIMIT_STORAGE_MB`, checked in the upload's transaction under a lock | `shade/test/modules/media/media/server/media.test.ts`: "refuses an upload past the storage limit and keeps what is there; deleting makes room (point 15)" |
| Parallel uploads pass the limit together (point 15) | One advisory lock per limit, as private files | `shade/test/modules/operations/limits/server/limits.test.ts`: "counts team members exactly: a new or reactivated one past the limit is refused, nothing is removed" (the same lock and live count as storage) |
| A plugin floods email from the instance's address (point 15) | `SHADE_LIMIT_EMAILS_PER_DAY`; over it, logged as `limited`, not sent | `shade/test/modules/email/email/server/email.test.ts`: "logs mail over the day's limit as limited and sends it not, but always sends SHADE's own account and security mail (point 15)" |
| The limit blocks a password reset or an alert (point 15) | SHADE's own account and security emails are exempt | The same test |
| A plugin's kv fills the database (point 15) | Kv quotas per plugin; the database size limit | `shade/test/modules/kv/kv/server/kv.test.ts`: "keeps to its quota" |
| A full database loses a visitor's order (point 15) | Visitors' writes go on at the database limit; only the team's are refused | `shade/test/modules/operations/limits/server/limits.test.ts`: "holds the database limit against the team only, never a visitor, a plugin or the system" |
| A lowered limit deletes data (point 15) | Nothing is ever deleted; only new things are refused | `shade/test/modules/operations/limits/server/limits.test.ts`: "counts team members exactly: a new or reactivated one past the limit is refused, nothing is removed"; `shade/test/modules/accounts/accounts/server/users.test.ts`: "refuses a sign-up past the users limit with its key, and keeps every account (point 15)" |
| Containers starting at once generating different secrets (point 17) | A secret's file is written aside and linked in under its name, which only one link can take; the others read it | `apps/api/test/instance-secrets.test.ts`: "are the same for containers that start at once" |
| A generated secret read by someone other than the instance (point 17) | The folder is the image user's, mode 750; each file 400, Redis's password 440 for the group Redis joins; the API's containers mount it read-only, but for the admin's backup volume, where the backup target is written whole (0400); no value is printed | `apps/api/test/instance-secrets.test.ts`: "are readable by their owner only, and Redis's password by the group Redis shares"; `test/scripts/deploy-template.test.ts`: "generates the secrets on the first start, before anything else, and asks the operator for none" |
| A broken-into public container reaching the backups or the database as its superuser (point 17) | Three volumes by reader: the superuser's password in Postgres's alone, the backup key, the backup target and the bucket's keys in the admin's and the worker's (and the rehearsal Postgres's, read as root at its start only, for its own password); the public role loads none of them and drops every backup variable its host gives it | `apps/api/test/backup-target.test.ts`: "is never read by the public role, which drops every backup setting the host gives it", "starts with a backup target and no backup key, and takes no backups; the other roles still refuse that"; `apps/api/test/instance-secrets.test.ts`: "keep the database's superuser password out of every API container, and the backup key out of the public one"; `test/scripts/deploy-template.test.ts`: "mounts each secrets volume only where it is read" |
| A generated value replacing one the operator set (point 17) | A set value always wins; nothing is generated for it | `apps/api/test/instance-secrets.test.ts`: "take what is set instead, an empty value counting as unset, and write nothing for it" |
| Backups lost with the server that held their key or `APP_SECRET` (point 17) | The owner confirms a kept copy of both, admins in person, audited, tied to their hash; not confirmed until then, and the doctor and the status say so | `shade/test/modules/backups/backups/server/kept-secrets.test.ts`: "is not confirmed until the owner confirms it, is audited, and stops counting once the secrets change", "is confirmed by an admin signed in themselves only"; `apps/api/test/console/doctor.test.ts`: "warns until the owner confirmed a kept copy of APP_SECRET and the backup key, as they are now" |
| A fresh instance taken over before its owner signs up (point 18) | The first visit needs the code from the admin container's log; the rest is [0009](0009-signing-in.md) point 2's | `apps/api/test/http/controllers/auth.owner-setup.test.ts` and `shade/test/modules/team/team/server/owner-setup.test.ts` (as 0009's threat model lists) |
| Limits used to lock a client in (point 15) | No keys, no call home; empty means none; the client leaves with an instance without limits | No test: the code holds no plan |
| A link added to an instance of another client, or of an attacker (point 16) | Adding a link needs an admin on both sides, signing in again, and a token made by the other side; audited and emailed to every admin | To be built |
| A link's token used for more than the link needs (point 16) | Each side's token holds only the link's actions; sealed with the vault; listed with its last use | To be built |
| A forged event across a link (point 16) | Events are SHADE's signed webhooks; the receiver checks the signature and the link | To be built |
| The same event applied twice, or late, after a retry or a restore (point 16) | The receiver keeps the ids of applied events; events applied in order of their time | To be built |
| A user token from one instance accepted by another (point 16) | The provider's tokens name their audience; each instance accepts only its own, and only on links with shared users on | To be built |
| A user's roles carried from one instance to another (point 16) | The provider says who someone is; roles and abilities stay per instance | To be built |
| A privacy erase that misses a linked instance (point 16) | The request runs on every link and stays open for one that cannot be reached; the report names it | To be built |
| A dangling reference shows deleted content (point 16) | References are checked on a schedule and listed; frontends treat an unreadable reference as missing | To be built |

## Revisit when
- Instances must share servers beyond what point 15's limits handle (more clients than servers can carry).
- An orchestrator other than Compose or Coolify is asked for (add an adapter).
- Profiling shows the API process, not the database, limits a real client (then the language choice, see
  [0003](0003-the-code-and-the-api.md)).
- A client's content API load needs read replicas: add them with read-your-writes care.
- An instance is live: renames and data conversions need a rollback script or two releases (point 6).
- A host that runs SHADE probes liveness and readiness itself (Kubernetes, Nomad): then the probes' timings in the docs
  (point 13).
- A request regularly runs longer than the stop deadline (a large import): then it becomes a queued job (point 13).
- A client outgrows one instance: measure first (the load test on the staging instance), then choose the shape
  (point 16).
- A client has several brands that want shared customer accounts (point 16).
- Read replicas or partitioning stop being enough for one workload (point 16).
