# 0002 — An instance: one image, Postgres and Redis, anywhere Docker runs

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates what an instance is and how it runs
and is updated: old records 0005 (one server per client, the small-server budget), old 0017 (one image for every
client), old 0043 (points 5 and 7), old 0044 (point 7), old 0002, old 0010 and old 0033 (the container roles), old 0001
and old 0010 (measured memory), old 0040 (section 1, on privileges), old 0058 (point 11) and old 0059 (point 7) on
migrations, and old 0065 (point 7, worker threads).

*Amended* on 21 October 2026: paths and names updated for naming pull requests 2 and 3 ([0004](0004-the-code-and-the-api.md) point 18).

*Amended* on 22 October 2026 (the Redis pull request, plugin platform design §7.1 item 4): the deployment template has
its Redis service and `config.ts` its required `REDIS_URL` (point 11's budget line, *Consequences*); the worker service
comes with the worker container role.

*Amended* on 22 October 2026 (the worker container role pull request, plugin platform design §7.1 item 6): point 3's
`worker` container role is built. It serves only `/health` (Redis and Postgres reachability) and runs core's and
plugins' schedules on the kernel's `Scheduler`, one run per due time across workers, each run holding a Redis lease; the
`admin` and `public` container roles run none, with no fallback. Each worker writes a heartbeat; with none for two
minutes the admin shows "Background work is not running" on every screen (never on `all`) and the error log gets an
entry once an hour. The deployment template has its worker service, and its smoke test checks the heartbeat and the
error. The untrusted plugins' sandbox runs in every container role, the worker's included (point 3). The *Threat model*
and *Consequences* say what proves each.

*Amended* on 22 October 2026 (the team and users rename, naming pull requests 6 and 7, [0004](0004-the-code-and-the-api.md) point 18): the paths and the cited test titles follow the code's new names.

*Amended* on 22 October 2026 (the user API pull request): the visitor API is now the user API (Dimitri, 22 October 2026, after the team and users rename): its paths are `/api/v1/user/*` (were `/api/v1/visitor/*`), so a proxy passes `/api/v1/user/*` to the `public` container role. "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities` kinds (`visitorRoutes`…).

*Amended* on 23 October 2026 (the supervisor and process capability pull request, plugin platform design §7.1 item 10): point 3's `worker` container role runs plugins' processes too, each in a
worker thread (point 4) through the kernel's `ProcessSupervisor`, a singleton holding a Redis lease; `admin` and
`public` run none. Point 11's worker line says what its processes add (`SHADE_PROCESSES_MEMORY_MB`, 192 MB by
default, of which SHADE's own server code takes about 30 MB per process thread). The *Threat model* gains rows on
processes running where they should not, and twice.

*Amended* on 23 October 2026 (the keep-alive pull request): point 3's proxy in front of an instance keeps idle
connections to the API open for a while (Coolify's Traefik 90 seconds, the site's Caddy 2 minutes, nginx and AWS's load
balancer about 60). The API must keep them open longer, so the proxy always closes first: otherwise the proxy can send a
request on a connection the API is closing, and it fails (ECONNRESET, a 502). Node's default was 5 seconds. Every
container role now listens with a keep-alive timeout of 125 seconds and a headers timeout one second more
(`apps/api/src/bootstrap/listen.ts`), changed by `KEEP_ALIVE_TIMEOUT_MS` (5 to 280 seconds). An operator keeps their
proxy's idle timeout below it.

*Amended* on 4 November 2026 (the services pull request, shade-services plan step H2,
[0024](0024-a-host-for-client-code.md)): point 9's port runs the client's services too, beside plugins' side
containers. A service declares what it needs in its own `service.json` (image pinned by digest, limits, ports, the
hosts it calls, the actions it uses, the personal data it keeps); an admin approves it on the Services screen after
signing in again, audited, and it gets a token of its own. Nothing runs one yet: the adapter `host`, a fourth beside
`none`, `compose` and `coolify`, comes with step H3, and so does the `Orchestrator` port itself.

*Amended* on 4 November 2026 (shade-services plan step H5, [0024](0024-a-host-for-client-code.md)): point 9's adapter
`host` is built, for the client's services, behind a port of its own (`ServiceHost`, `ctx.serviceHost`) rather than the side
containers' `Orchestrator`, which stays to be built with them. It is chosen by its address and token,
`SHADE_SERVICES_URL` and `SHADE_SERVICES_TOKEN` (both or neither), not by `SHADE_ORCHESTRATOR`; it lives in
`apps/api/src/orchestrators/host.ts`, so core names no host. Approving a service registers it with the host; an admin
starts and stops it on the Services screen; revoking takes it off.

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 3): points 3 and 4's accessibility
check in a worker thread is now one of trusted plugins' thread tasks ([0010](0010-services-shade-gives-plugins.md)
point 26), run in the process that asks for one, whatever its container role.

## Context
Each client always had an instance of their own: their own server, database, uploads, secrets and backups (old 0005).
Every client runs the same image at some version, pulled from a registry and updated in waves (old 0017). Plugins are
installed per instance and updated on their own (old 0044).

The old records tied all of this to Coolify: "each client runs on their own server (Coolify)" (old 0005), "each client's
Coolify app is a Docker Image app" (old 0017), "RG Digital hosts and manages the instances" (old 0043 point 5), and a
small-server budget with Coolify's own memory in it. Coolify is how RG Digital hosts its clients today. It is not
something SHADE needs. A client who leaves (old 0001, point 7), or a developer who takes over, may run the image with
plain Docker Compose or anything else that runs containers.

What changed against the old records (Dimitri's direction, 20 and 21 October 2026):
- **Host-neutral.** Nothing in core assumes Coolify. RG Digital hosting its clients on Coolify is an operating choice,
  described as one.
- **Redis is part of every instance**, beside Postgres. What goes where is in
  [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md).
- **A worker container role** joins the container roles, for schedules, queued jobs, processes and other background
  work. It has no fallback on the `admin` role: the deployment template always has a worker, and `all` (once also
  described for small sites) is for development.
- **Side containers** a plugin needs (a headless browser, another runtime) are declared and run through an orchestrator
  adapter, after an operator approves them.
- **Scaling** is stated: several containers per role behind a load balancer are supported; multi-tenant instances and
  sharding one client's database are not (point 13).
- The registry is GitHub Container Registry, no longer a private registry on RG Digital's server (old 0046 is replaced;
  [0020](0020-releases-licence-and-names.md)).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): **schedules**
  (was "jobs" and "cron schedules"; a **job** is now only a queued job), **processes** (was "supervised services"), the
  **team** (was "editors"), **users** (was "visitor accounts"), the **content API** (was "read API"), the **build hook**
  (was the site's "deploy webhook"; **deploy** now means only shipping a new SHADE image), **container role** always in
  full. Where code still uses an old name it is renamed by the naming pull requests
  ([0004](0004-the-code-and-the-api.md) point 18).

## Decision
1. **An instance is SHADE's one image, plus Postgres, plus Redis**, anywhere Docker runs. One instance per client, with
   its own database, uploads, secrets and backups. Clients' data is never combined in one database or process
   (old 0005). Every instance has Redis; there is no instance without it
   ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
2. **Nothing in core assumes a host.** No code, setting or check in core names Coolify or another orchestrator. The
   deployment template (`deploy/compose.yml`, [0019](0019-errors-alerts-and-security-testing.md)) is plain Docker
   Compose. Where the host matters it is behind the orchestrator adapter (point 9). RG Digital hosts its clients on
   Coolify, one Coolify app per instance; that is how RG Digital operates, and the docs describe it as one way among
   others.
3. **Container roles of the one image**, chosen by `SHADE_API_ROLE` (old 0002, old 0010, old 0033 point 3):
   - **`admin`**: the team (session cookie), the admin's built files, the content API (`/api/v1/content`) for frontends'
     builds and previews, MCP, uploads. The admin and the API on one address by default
     ([0004](0004-the-code-and-the-api.md)).
   - **`public`**: the user API only (`/api/v1/user/*`: the forms intake, checkout, user accounts, payment
     webhooks, plugins' user and public routes), plus `/health`, `/.well-known/security.txt` and
     `/api/v1/openapi.json`. Several copies if needed; a traffic spike on visitor routes never slows the team down.
     Whatever proxy sits in front of an instance, for any frontend, routes `/api/v1/user/*` to it by path (the site's
     Caddyfiles do; [0017](0017-frontends-and-the-rendering-core.md)). Dynamic features for visitors and users go to
     this container role, never to `admin`. The site's error endpoint (`/api/v1/user/errors`) is the one core route
     the public container role gained for its own sake (old 0054; [0019](0019-errors-alerts-and-security-testing.md)).
   - **`worker`** (built: schedules, processes and core's queued jobs, `startQueues` in `apps/api/src/bootstrap/worker.ts`): schedules (core's and
     plugins'), queued jobs, processes and other background work ([0010](0010-services-shade-gives-plugins.md)). It
     serves no routes besides `/health`, which reports whether Redis and Postgres answer. There is **no fallback**: an
     instance split by role runs schedules, processes and queued jobs on its workers only, and the `admin` and
     `public` container roles never run them. Nothing is live, so no instance needed a way between. The deployment template always has a
     worker. Each worker writes a heartbeat (a Redis key with a time to live); with none for two minutes, the admin
     shows a clear error on every screen that background work is not running, and the error log gets an entry once an
     hour. **Processes never run outside the worker.** Several worker copies may run: each schedule's due time runs on
     one of them, holding a Redis lease ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)), and so does
     each singleton process, while a process of every worker (`per-instance`) runs on each. What must
     stay in each process stays there: trusted plugins' thread tasks (point 4), and the sandbox of untrusted
     plugins with its 5-second re-read, which runs in every container role, the worker's too, because a schedule's
     hooks (a scheduled publish) reach untrusted plugins there ([0007](0007-trusted-and-untrusted-plugins.md)).
   - **`all`**: everything in one process, for development.

   An "API only" instance (no admin screens) is the same image without the admin's files: no separate build or image
   (old 0032, old 0033).
4. **The worker container role is not worker threads.** Trusted plugins' thread tasks run in worker threads
   (`node:worker_threads`) inside the API process that asks for one, each with its budget and at most two at once
   ([0010](0010-services-shade-gives-plugins.md) point 26; the website's accessibility check on publish,
   [0016](0016-accessibility-blocks-only-wcag-failures.md)); processes run in worker threads too, on the worker
   container role, one thread per process with its heap limit (built: the thread factory
   `apps/api/src/threads/thread-factory.ts` and the entry `apps/api/src/threads/process-thread.ts`, `process-thread.mjs`
   beside the server; thread tasks' entry is `threads/task-thread.ts`, `task-thread.mjs`). "Worker" alone means the container role; a thread is always called a worker
   thread.
5. **Every client runs the same image at some version** (old 0017). A client is the image version, their database, their
   Redis, their environment variables and their installed plugins. No client branches, no client repositories, no
   per-client config file.
   - **What the image holds** (old 0033 point 6): the API's bundle, the admin's built static files, core's migrations
     and the official plugins' migrations. There is no Nuxt server in production. It runs as a non-root user (`USER
     node`) from a Debian slim base pinned to a digest (`apps/api/Dockerfile`; old 0071 context, old 0046). The site's
     Dockerfile pins its bases to digests the same way.
   - **Build once:** a release builds the image once and pushes it to GitHub Container Registry with a version tag
     (`1.4.0`) and a channel tag (`stable`) ([0020](0020-releases-licence-and-names.md)).
   - **Instances pull** the tag they are on. How a pull is triggered depends on the host: `docker compose pull` and
     `up`, or, on RG Digital's Coolify, the app's deploy webhook or Coolify's API. Moving registries changes one
     setting.
   - **Waves:** the demo instance first, then a few clients, then everyone, with health checks between waves. A failed
     health check stops the wave and keeps the previous version.
   - **Pinning:** a client can stay on a fixed version and move up later.
   - **A site rebuilds after an update**, so new rendering code reaches static pages.
6. **Database changes across every client** (old 0017):
   - a database backup is taken before migrations run; the last few are kept;
   - releases only add tables and columns; removals come a release later, so the previous image still runs on the new
     database and rolling back is safe;
   - CI runs every migration against a full instance with all official plugins on and realistic content;
   - only the `admin` container role (or `all`) migrates on start (`MIGRATE_ON_START`).

   One exception was accepted while nothing was live: old 0058's node tree conversion and old 0059's move of the
   website's tables to the plugin (core's `0008_site_tables_to_a_plugin`, the plugin's `0000_website`) ship no way back
   besides the backup (old 0058 point 11, old 0059 point 7). Under the same exception, the naming pull requests of
   21 October 2026 ([0004](0004-the-code-and-the-api.md) point 18) may rename tables, columns and enum values: each
   rename is a hand-written custom migration (not one drizzle-kit guesses), and the action names stored in custom roles
   are migrated with it, with a test that a role keeps exactly its actions under their new names. Once instances are
   live, a release that converts stored data in place, renames, or moves tables between owners needs its own answer in
   its record: a rollback script, or two releases.
7. **Installed plugins update on their own** (old 0044 point 7). A new plugin version is installed on the instances that
   use it without a new image, in the same waves as SHADE's updates. Installs, updates and removals take effect after a
   restart the admin asks for: every process that started before the request stops gracefully and the host's restart
   policy starts it again (`restart: unless-stopped` in the template). In development `pnpm dev` says what to do
   instead.
8. **Automation grows with the number of instances** (old 0017): a handful need the `stable` tag and a pull; tens, a
   release script deploying in waves through the orchestrator adapter; many, a page listing every instance's version,
   health and pinned state.
9. **Side containers** (to be built). A plugin that needs a container of its own (a headless browser, another runtime)
   declares it in its capabilities, with its image and limits ([0008](0008-one-capabilities-declaration.md)). Nothing
   starts until an operator approves it for that instance. Then an orchestrator adapter runs it. The adapter is chosen
   per instance:
   - **`none`** (the default): refuse, with a message that says which container the plugin needs and how to add it by
     hand;
   - **`compose`**: generate the service block for `compose.yml`, for the operator to add and start;
   - **`coolify`**: create and start the service through Coolify's API.
   A plugin never starts a container itself, and the approval is audited. The client's services join them under the
   same port ([0024](0024-a-host-for-client-code.md), amended 4 November 2026): approved on the Services screen, run
   by a fourth adapter, **`host`** (shade-services), to be built with the shade-services plan's step H3.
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
    one-app Nuxt build measured 47 and 88 MB private). Development runs `all`; a small instance runs `admin`, `public`
    and `worker` with Postgres and Redis.
12. **Isolation stays inside the container.** Real cgroups, or a container per untrusted plugin, need privileges a
    hosted container lacks (old 0040 section 1). Untrusted plugins get heap caps and a watchdog instead
    ([0007](0007-trusted-and-untrusted-plugins.md)). A side container (point 9) is the operator's choice, never the
    plugin's.
13. **Scaling.** One instance may run several `admin`, `public` and `worker` containers behind a load balancer, with one
    Postgres primary (with managed failover where the host offers it), one Redis, and S3 for files. This is supported:
    - every container is stateless; what processes share goes through Postgres and Redis
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); one-at-a-time work holds a lease;
    - **S3 is required for files once an instance runs more than one container**: a local volume is seen by one
      container only ([0005](0005-collections-fields-languages-and-media.md));
    - read replicas for the content API are possible later, with care for reading one's own writes (a publish followed
      by a build must read what it published); to be built when a client needs it;
    - still one client per instance: a bigger client gets more containers, never a share of another's.

## Rejected alternatives
- **Many client instances sharing one server, database or process** (old 0005, old 0001 *Revisit*). Clean ownership and
  handover need one instance per client; no cross-client access bugs by construction; backups, restores and deletion per
  client.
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
- **A private registry and build runner on RG Digital's server** (old 0046): see
  [0020](0020-releases-licence-and-names.md).

## Threat model
The deployment template's settings and its smoke test are in [0019](0019-errors-alerts-and-security-testing.md).

| Threat | Defence | Proven by |
| --- | --- | --- |
| A container role serving routes of another container role (the public container role, exposed to visitors, serving the team's routes) | Each container role registers only its own route groups | `apps/api/src/routes/access.test.ts`: "serves none of the admin role's routes on the public role (decision 0002)" |
| Two copies of a schedule running at once on several replicas | One worker takes each due time (SET NX), and the run holds a Redis lease ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); the Postgres advisory lock is gone | `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back"; `shade/kernel/coordination/contract.ts`: "marks a due time once across holders, until it expires" |
| A worker container serving HTTP routes | The worker container role serves `/health` only | `apps/api/src/routes/access.test.ts`: "the worker container role serves only /health"; `pnpm deploy:smoke`: "worker: serves nothing but /health" |
| Background work silently not running (no worker), or running where it should not | No fallback: `admin` and `public` run no schedules; the worker's heartbeat, and a clear error in the admin without one (never on `all`), logged once an hour | `apps/api/src/routes/access.test.ts`: "runs no schedules or queued jobs on the admin container role"; `apps/api/test/bootstrap/worker.test.ts`: "shows the admin a clear error when no worker heartbeat has come in for two minutes", "never shows the error on the all container role, which runs the background work itself", "records that background work is not running once an hour across the admin containers, never before two minutes"; `e2e/tests/health.spec.ts`: "shows every screen the error, in English and Dutch, while no worker container answers"; `test/scripts/deploy-template.test.ts`: "always has a worker: the same image and settings, the instance's database and Redis, no port, and time to end a run (decision 0002 point 3)"; `pnpm deploy:smoke`: "admin: says background work is not running while no worker heartbeat comes in" |
| A plugin's process running on the `admin` or `public` container role, beside the team's or visitors' requests | Only the worker container role (and `all`) starts the supervisor | `apps/api/test/bootstrap/processes.test.ts`: "never runs a process on the admin or public container role (decision 0002 point 3)" |
| A singleton process running on two workers at once | A Redis lease per process; a lost renewal stops it at once; a new worker waits in standby | `shade/test/kernel/processes/supervisor.test.ts`: "runs a singleton process on one worker only", "stops a singleton at once when its lease is lost", "lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases" |
| A side container started without an operator's approval | The adapter starts nothing without an approval recorded for that instance; the default adapter refuses | To be built |
| A rollback breaking on a newer database | Releases only add tables and columns; a backup before migrations | CI's migration run against a full instance: to be built (old 0017's registry pipeline was never built) |
| A rename losing a custom role's actions | Renames are hand-written migrations; stored action names migrated with a test | To be built (with the naming pull requests) |
| One client's data reaching another | One database, one Redis and one set of secrets per instance; nothing shared | By construction; no test |

## Consequences
- The deployment template gains a Redis service and a worker service (built: `deploy/compose.yml`, held by
  `test/scripts/deploy-template.test.ts` and started by `pnpm deploy:smoke`). `config.ts` gains the Redis address (built:
  `REDIS_URL`, required) and the `worker` value of `SHADE_API_ROLE` (built). An instance split by container role needs a
  worker container: without one, schedules and processes do not run and the admin says so.
- The docs' deployment and self-hosting pages describe plain Docker Compose first and Coolify as RG Digital's way, not
  the only one. CLAUDE.md's "one Docker deployment on Coolify" changes with them.
- An instance with more than one container stores files in S3.
- A client who leaves takes the image version, a database dump, their media and their plugin packages, and runs them
  with the template (old 0001, point 7). Takeover does not depend on our registry either: a developer can build the same
  images from source and run them without any server of RG Digital's (old 0017).
- Release cadence and how clients hear about updates (release notes in the admin) are still to be decided.

## Revisit when
- Instances must share servers (more clients than servers can carry), which old 0005 rejected.
- An orchestrator other than Compose or Coolify is asked for (add an adapter).
- Profiling shows the API process, not the database, limits a real client (then old 0001's language choice, see
  [0004](0004-the-code-and-the-api.md)).
- A client's content API load needs read replicas: add them with read-your-writes care.
- An instance is live: renames and data conversions need a rollback script or two releases (point 6).
