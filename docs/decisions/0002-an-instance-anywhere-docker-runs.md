# 0002 — An instance: one image, Postgres and Redis, anywhere Docker runs

**Status: Proposed** (20 October 2026). Consolidates what an instance is and how it runs and is updated:
old records 0005 (one server per client, the small-server budget), old 0017 (one image for every client), old 0043
(points 5 and 7), old 0044 (point 7), old 0002, old 0010 and old 0033 (the container roles), old 0001 and old 0010
(measured memory), old 0040 (section 1, on privileges), old 0058 (point 11) and old 0059 (point 7) on migrations, and
old 0065 (point 7, worker threads).

## Context
Each client always had an instance of their own: their own server, database, uploads, secrets and backups (old 0005).
Every client runs the same image at some version, pulled from a registry and updated in waves (old 0017). Plugins are
installed per instance and updated on their own (old 0044).

The old records tied all of this to Coolify: "each client runs on their own server (Coolify)" (old 0005), "each client's
Coolify app is a Docker Image app" (old 0017), "RG Digital hosts and manages the instances" (old 0043 point 5), and a
small-server budget with Coolify's own memory in it. Coolify is how RG Digital hosts its clients today. It is not
something SHADE needs. A client who leaves (old 0001, point 7), or a developer who takes over, may run the image with
plain Docker Compose or anything else that runs containers.

What changed against the old records (Dimitri's direction, 20 October 2026):
- **Host-neutral.** Nothing in core assumes Coolify. RG Digital hosting its clients on Coolify is an operating choice,
  described as one.
- **Redis is part of every instance**, beside Postgres. What goes where is in
  [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md).
- **A worker role** joins the container roles, for jobs, cron schedules, supervised services and other background work.
- **Side containers** a plugin needs (a headless browser, another runtime) are declared and run through an orchestrator
  adapter, after an operator approves them.
- The registry is GitHub Container Registry, no longer a private registry on RG Digital's server (old 0046 is replaced;
  [0020](0020-releases-licence-and-names.md)).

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
   - **`admin`**: editors (session cookie), the admin's built files, the read API (`/api/v1/content`) for site builds
     and previews, MCP, uploads. One origin for the admin and the API ([0004](0004-the-code-and-the-api.md)).
   - **`public`**: the visitor routes only (`/api/v1/visitor/*`: forms, checkout, visitor accounts, payment webhooks,
     plugins' visitor and public routes), plus `/health`, `/.well-known/security.txt` and `/api/v1/openapi.json`.
     Several copies if needed; a traffic spike on visitor routes never slows editors down. Whatever proxy sits in front
     of an instance, for any frontend, routes `/api/v1/visitor/*` to it by path (the site's Caddyfiles do;
     [0017](0017-frontends-and-the-rendering-core.md)). Dynamic visitor features go to this role, never to `admin`. The
     site's error endpoint (`/api/v1/visitor/errors`) is the one core route the public role gained for its own sake
     (old 0054; [0019](0019-errors-alerts-and-security-testing.md)).
   - **`worker`** (to be built): jobs (core's and plugins'), cron schedules, supervised services and other background
     work ([0010](0010-services-shade-gives-plugins.md)). It serves no routes besides `/health`. Today jobs run on the
     `admin` role (and on `all`); when the worker role exists, an instance split by role runs its jobs there and the
     `admin` role stops running them. Several worker copies may run: one-at-a-time work holds a Redis lease
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
   - **`all`**: everything, for development and small sites.

   An "API only" instance (no admin screens) is the same image without the admin's files: no separate build or image
   (old 0032, old 0033).
4. **The worker role is not worker threads.** The accessibility check runs in a worker thread (`node:worker_threads`)
   inside the API process that publishes, with a 30-second budget and at most two at once
   ([0016](0016-accessibility-blocks-only-wcag-failures.md)); supervised services will run in worker threads too.
   "Worker" alone means the container role; a thread is always called a worker thread.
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
   - only the `admin` role (or `all`) migrates on start (`MIGRATE_ON_START`).

   One exception was accepted while nothing was live: old 0058's node tree conversion and old 0059's move of the
   website's tables to the plugin (core's `0008_site_tables_to_a_plugin`, the plugin's `0000_website`) ship no way back
   besides the backup (old 0058 point 11, old 0059 point 7). Once instances are live, a release that converts stored
   data in place or moves tables between owners needs its own answer in its record: a rollback script, or two releases.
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
   A plugin never starts a container itself, and the approval is audited.
10. **SHADE's own site has its own images**, in the shade-site repository
    ([0017](0017-frontends-and-the-rendering-core.md)). Its runner image builds the client's site on start and on every
    `POST :8081/rebuild` (the deploy webhook, with a token) into a new folder, switches the `current` link in one step,
    and serves it with Caddy; builds queue one at a time and the newest two are kept (old 0017, *Implemented*).
11. **The small-server budget** (1–2 vCPU, 2 GB RAM), host-neutral:

    | Process | Approx. memory |
    | --- | --- |
    | The host's own tools (on Coolify: its app, proxy, Postgres and Redis) | from a few MB (plain Docker) to 0.5–1 GB (Coolify) |
    | Postgres for the instance | 100–250 MB |
    | Redis for the instance | to be measured; capped with `maxmemory` |
    | API `admin` and `public`, or one `all` | ~85 MB each (old 0001); 77–81 MB measured for the bundle (old 0010); cap with `NODE_OPTIONS=--max-old-space-size` |
    | API `worker` | to be measured; at least as an `admin` process, plus each supervised service's memory limit |
    | Each untrusted plugin's workerd process | heap capped at `SANDBOX_MEMORY_MB` (128 by default) ([0007](0007-trusted-and-untrusted-plugins.md)) |
    | Site `static` (Caddy) | ~20 MB |
    | Site build on publish | 300–800 MB for a minute; can run in CI instead |

    Old 0001 measured the bundled API at ~85 MB RSS after 1,500 requests (a Go equivalent: ~20–30 MB). Old 0010
    measured the standalone bundle's working set at 77 MB idle and 81 MB under load (private memory 39 and 76 MB; the
    one-app Nuxt build measured 47 and 88 MB private). A small instance runs `all`, Postgres and Redis.
12. **Isolation stays inside the container.** Real cgroups, or a container per untrusted plugin, need privileges a
    hosted container lacks (old 0040 section 1). Untrusted plugins get heap caps and a watchdog instead
    ([0007](0007-trusted-and-untrusted-plugins.md)). A side container (point 9) is the operator's choice, never the
    plugin's.

## Rejected alternatives
- **Many client instances sharing one server, database or process** (old 0005, old 0001 *Revisit*). Clean ownership and
  handover need one instance per client; no cross-client access bugs by construction; backups, restores and deletion per
  client.
- **One Coolify app built per client from GitHub** (old 0017 context). It tied updates to GitHub and built the same code
  once per client.
- **Client repositories or branches.** Every client runs the same tested image.
- **A Coolify-only setup in core.** A client who leaves, or a developer who takes over, must be able to run the image
  anywhere Docker runs.
- **Side containers started by a plugin without operator approval.** Starting containers needs the host's Docker socket
  or API, which would give a plugin control of the server.
- **A private registry and build runner on RG Digital's server** (old 0046): see
  [0020](0020-releases-licence-and-names.md).

## Threat model
The deployment template's settings and its smoke test are in [0019](0019-errors-alerts-and-security-testing.md).

| Threat | Defence | Proven by |
| --- | --- | --- |
| A role serving routes of another role (the public role, exposed to visitors, serving editors' routes) | Each role registers only its own route groups | `apps/api/src/routes/access.test.ts`: "serves none of the admin role's routes on the public role (decision 0002)" |
| Two copies of a job running at once on several replicas | Today a Postgres advisory lock per job (`pg_try_advisory_xact_lock`); with the worker role, a Redis lease ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)) | `shade/platform/plugins/loader.test.ts`: "skips a run when another process holds the job lock, and reports errors"; the lease: to be built |
| A worker container serving HTTP routes | The worker role serves `/health` only | To be built |
| A side container started without an operator's approval | The adapter starts nothing without an approval recorded for that instance; the default adapter refuses | To be built |
| A rollback breaking on a newer database | Releases only add tables and columns; a backup before migrations | CI's migration run against a full instance: to be built (old 0017's registry pipeline was never built) |
| One client's data reaching another | One database, one Redis and one set of secrets per instance; nothing shared | By construction; no test |

## Consequences
- The deployment template gains a Redis service, and later a worker service. `config.ts` gains the Redis address (to be
  built) and the `worker` value of `SHADE_API_ROLE` (today `admin`, `public`, `all`).
- The docs' deployment and self-hosting pages describe plain Docker Compose first and Coolify as RG Digital's way, not
  the only one. CLAUDE.md's "one Docker deployment on Coolify" changes with them.
- A client who leaves takes the image version, a database dump, their media and their plugin packages, and runs them
  with the template (old 0001, point 7). Takeover does not depend on our registry either: a developer can build the same
  images from source and run them without any server of RG Digital's (old 0017).
- Release cadence and how clients hear about updates (release notes in the admin) are still to be decided.

## Revisit when
- Instances must share servers (more clients than servers can carry), which old 0005 rejected.
- An orchestrator other than Compose or Coolify is asked for (add an adapter).
- Profiling shows the API process, not the database, limits a real client (then old 0001's language choice, see
  [0004](0004-the-code-and-the-api.md)).
