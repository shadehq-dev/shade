# The API (`apps/api`)

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The API is its own Hono app (decision 0003). This page holds the API's shape (decision 0003 points 10 to 16 say why
it is built this way; each feature's own routes are in that feature's `README.md`) and how its container roles,
health answers, start and shutdown are built (decision 0004 points 3, 4, 5 and 13). The deployment template beside it
is in [`deploy/README.md`](../../deploy/README.md); maintenance mode in
[`shade/modules/settings/settings/README.md`](../../shade/modules/settings/settings/README.md); usage limits in
[`shade/modules/operations/limits/README.md`](../../shade/modules/operations/limits/README.md).

## Layout (decision 0003 point 10)

```
apps/api/src/
  routes/api.ts        the team's API (session): one list of every URL → controller
  routes/content.ts    the content API for frontends' builds and previews (read token)
  routes/data.ts       data tokens' API
  routes/account.ts    the account API: accounts, payment webhooks, plugins' public and account routes
  routes/mcp.ts        MCP (mcp token)
  routes/web.ts        the admin's files, uploads, icons, security.txt, the OpenAPI document
  http/controllers/    thin handlers: parse input, call a service, return
  http/middleware/     session, tokens, same-origin, rate limits, idempotency, webhook signatures, module switches
  bootstrap/           runtime, plugins, content model; assembles the routes per container role
  console/             commands (create-admin, plugin-keys, sign-plugin, maintenance, restore…)
  redis/, threads/     the drivers behind the kernel's ports that need an outside client or a worker thread
  sandbox/             untrusted plugins in workerd
  config.ts            the environment, checked with Zod; each variable's description is its schema's (`envVariables`, `env --json`)
  server.ts            start: migrations, schedules, listen, graceful shutdown
```

`@hono/node-server` on Node; Node's own type stripping for the dev server, esbuild for the bundle, run without
`node_modules` apart from native packages (`sharp`) installed in the image.

## Route groups (decision 0003 point 11)

Middleware belongs to route groups, as in Laravel's `Route::middleware(...)->group(...)`: a route is protected by the
group it is in, never by an exception list (`except: [...]`). Public routes get rate limits, idempotency keys and
webhook signature checks as middleware (`http/middleware/`).

## The environment and the addresses (decision 0003 point 12)

- `config.ts` is the only place that reads the environment. `create-admin` reads `DATABASE_URL` through it
  (`readDatabaseUrl`). The sandbox passes the system's own variables (PATH and the like) to workerd; that is not
  configuration.
- Before `config.ts` parses it, `env-file.ts` fills what is unset (an empty value is unset) from `SHADE_ENV_FILE`, the
  repository's `.env` in development, and the instance's secrets in `SHADE_SECRETS_DIR` (decision 0004 point 17):
  `instance-secrets.ts` reads each secret its container role loads (`SHADE_API_ROLE`: the backup key only in `admin`,
  `worker` and `all`; the database owner's password only in `admin` and `all`, the backup role's only in `worker` and
  `all`) from its folder (`app`, `owner`, `backup`, `backup-role`, `database`), or generates it there when there is none (written
  aside, synced and linked in, so containers starting at once read the same one), and gives `DATABASE_URL`,
  `DATABASE_OWNER_URL`, `DATABASE_BACKUP_URL`, `REDIS_URL` and `SHADE_BACKUP_REHEARSAL_DATABASE_URL` their generated
  password when they hold none. A container role empties the database roles' addresses it may not hold (decision 0007
  point 9: `withoutDatabaseRolesOthersHold`), and `SHADE_ENV_FILE` may list several files, comma-separated, so a server
  gives the owner's address to the admin alone (`deploy/server/compose.yml`). The doctor only reads them,
  and says which were generated and which set; `env --check` says the same of a file. The owner confirms a kept copy of
  `APP_SECRET` and `SHADE_BACKUP_KEY` with `POST /api/backups/kept-copy` (admins in person, audited, tied to a hash of
  both: `keptSecretsFingerprint`); the System status (`backups.keptCopy`) and the doctor's `kept-copy` check say whether
  it is confirmed. `generate-secrets` makes them all before Postgres and Redis start (`deploy/README.md`).
- `backup-target.ts`: where backups go and the bucket's keys, in `backup/backup-target.json` of `SHADE_SECRETS_DIR`
  (JSON of `SHADE_BACKUP_URL` and `SHADE_BACKUP_S3_*`, nothing else), written whole by `console/backup-target.ts`
  (`show`, `set`, `clear`; the secret access key asked without echo or read from stdin, the target checked with
  `readConfig` and by listing the bucket, the change audited as the console with the address only before anything is
  saved, refused without the audit log but for `--no-audit`, a save that then fails recorded as failed) and read by
  `env-file.ts` in `admin`, `worker` and `all`, where a variable set in the environment wins over its line. The public
  role drops every `SHADE_BACKUP_*` (`env-file.ts`, and `readConfig` with `withoutBackupSettings`): it takes no backups
  and holds none of their settings, whatever its host gives it. The doctor's `backup-target` check and the Backups card
  say where the target comes from, never a key.
- `SHADE_API_URL`: where the API answers (payment webhooks, the content API, files, `security.txt`).
- `SHADE_ADMIN_URL`: where the team opens the admin, and where the links in the team's emails go (resetting a
  password, confirming an address: they open admin screens); defaults to `SHADE_API_URL`. Both without a path. On the
  service context: `ctx.apiUrl` and `ctx.adminUrl`.
- A frontend's own `SHADE_API_URL` names the same thing as that frontend reaches it (often an address inside the host's
  network); `SHADE_ACCOUNT_URL` (where visitors' browsers reach the account API) and `ACCOUNT_API_URL` (where the site's
  Caddy forwards them) stay the frontend's settings.
- Deployments set `SHADE_API_URL` (and `SHADE_ADMIN_URL` when the admin has its own subdomain, routed to the same
  containers); `.env.example`, `deploy/compose.yml` and the deployment guide say so.

## Serving the admin (decision 0003 point 13)

The admin (`apps/admin`, `nuxt generate`) is served by the API with the admin's security headers. With an admin address
of its own, the same containers serve the admin and the team's API there, and an admin screen opened at the API's
address is led there (308, path and query kept; `http/controllers/admin.ts`). In development the admin's dev server
forwards `/api` and `/uploads` to the API, and `pnpm dev` starts both. Route tests live in `apps/api/test`; the browser
tests run against the API serving the admin, as in production.

## Versions and the contract snapshot (decision 0003 point 15)

- **Paths**: the content API at `/api/v1/content/…` (with full-text search at `GET /api/v1/content/search`) and the
  account API at `/api/v1/account/…` (SHADE's own sign-in routes there, `session`, `sign-in` …, are in the document).
  The old unversioned paths answer 404, without aliases. The admin API (`/api/…`) is no contract.
- **The snapshot**: `api-contract.json`, at the root of the repository, is what clients of v1 rely on, taken from the
  OpenAPI document of core's routes (`/api/v1/content`, `/api/v1/account` and `/api/v1/data`): per operation its auth,
  parameters, request body and described answer, as JSON Schema without summaries, descriptions or tags, keys sorted so
  a diff reads well (`http/api-contract.ts`). Modules' routes and the admin API are not in it.
- **What breaks**: a route or method removed; a required request field or parameter added, or an optional one made
  required; a request field removed or its type narrowed (another type, a tighter limit, a pattern or format added,
  fewer values); a response field removed, made optional or its type changed; an enum value removed; auth tightened,
  or a security scheme removed or changed. A breaking change fails with a message saying it comes as `/api/v2`; an
  additive change fails too, until `pnpm api:contract` (`console/api-contract.ts`) writes the snapshot. A change no
  rule names is recorded as additive.
- **Before the first release**: `pnpm api:contract --breaking "<release note>"` keeps the note under SHADE's version
  in the snapshot, and it goes into the changelog. From the first release (a version with a date in the SDK contract's
  `releases`) the script refuses `--breaking`, and `pnpm release:packages` checks that the snapshot matches the routes
  and compares it with the release tag's (`v<version>`), stopping on any breaking change.

## The OpenAPI document (decision 0003 point 16)

- Served at `/api/v1/openapi.json` by every container role, without a token. Each described route carries
  `doc({ summary, query, body })` with the Zod schemas its controller parses with, turned into JSON Schema by Zod
  (`z.toJSONSchema`). A `RouteGroup` records its described routes when given the `document` option (`http/router.ts`),
  and `http/openapi.ts` builds the document. The public and account routes of enabled trusted modules are in it;
  untrusted modules' routes stay out. Responses are described in words until their types become Zod schemas.
- **With a token** the content API takes (on the `public` container role a read token only), the document also gives
  the answers of the collection reads (`/api/v1/content/collections/{slug}` and `/{slug}/{idOrSlug}`): the published
  entry of each collection with a public API that token may read, from the schema its data is checked with
  (`publishedDataSchema`: only `publicApi.fields`; a relation an id or, with `depth`, the related entry, null when not
  published), told apart by `collection`, answered `private, no-store`; an invalid token is 401.
- **A frontend's types** are written from it by `shade-types`, the command of `@shadestack/client` (`--url`, `--token`
  or `SHADE_API_URL` and `SHADE_TOKEN`), as `ShadeCollections` for `createShadeClient<ShadeCollections>(…)`.

## Errors (decision 0003 point 19)

`http/errors.ts` maps a `ShadeError` to HTTP and sends `{ code, message, key?, params? }` (`ApiErrorBody`); each
VALIDATION issue may carry the same (the kernel's side: `shade/kernel/README.md`, "Error messages by key").

## Container roles (decision 0004 point 3)

- **Chosen by `SHADE_API_ROLE`** (`admin`, `public`, `worker`, `all`), read in `src/config.ts`; each role mounts only its
  own route groups (`src/bootstrap/app.ts`, `src/routes/`).
- **`admin`**: the team (session cookie), the admin's built files, the content API (`/api/v1/content`) for frontends'
  builds and previews, the data API (`/api/v1/data`), MCP and uploads.
- **`public`**: the user API (`/api/v1/user/*`: the forms intake, checkout, user accounts, payment webhooks, modules'
  user and public routes), the health checks, `/.well-known/security.txt`, `/api/v1/openapi.json`, and the content API
  with its search for read tokens only (`readTokenOnly`). It answers media as addresses and reads no session. A build
  token, a program's token and the build's `/api/v1/content/module-sites` stay on `admin`, as the data API (writes) and
  MCP do. The site's Caddyfiles route `/api/v1/user/*` to it by path (decision 0016). The site's error endpoint
  (`/api/v1/user/errors`, decision 0018) is the one core route this role gained for its own sake.
  A proxy that strips the account prefix on its way here (Coolify's "strip prefixes", with or without an
  `X-Forwarded-Prefix` header) is tolerated: this role alone puts `/api/v1/account` back before routing
  (`src/bootstrap/account-prefix.ts`), leaving the health checks, `security.txt` and `/api/` paths as they are.
- **`worker`**: serves `/health` and `/health/live` only. `src/bootstrap/worker.ts` starts the kernel's `Scheduler`
  (each due time on one worker, holding a Redis lease), the `ProcessSupervisor` (only here and on `all`; a singleton
  process on a lease, a `per-instance` one on every worker) and the queues (`startQueues`), and writes the heartbeat: a
  Redis key with a time to live. The `admin` role watches for it (`watchForWorker`): with none for two minutes the admin
  shows "Background work is not running" on every screen (never on `all`), and the error log gets an entry once an
  hour. The untrusted modules' sandbox and its 5-second re-read run in every role (`src/sandbox/`,
  `src/bootstrap/untrusted.ts`).
- **`all`**: everything in one process, for development and the small profile (`deploy/compose.small.yml`).
- **Keep-alive** (`src/bootstrap/listen.ts`): every role listens with a keep-alive timeout of 125 seconds and a headers
  timeout one second more, set by `KEEP_ALIVE_TIMEOUT_MS` (5 to 280 seconds; Node's default is 5), above the idle
  timeout of the proxies in front (Coolify's Traefik 90 seconds, the site's Caddy 2 minutes, nginx and AWS's load
  balancer about 60).

## Worker threads (decision 0004 point 4)

- The thread factory `src/threads/thread-factory.ts`. Processes: `src/threads/process-thread.ts` (`process-thread.mjs`
  beside the built server), one per process with its heap limit, at most `SHADE_PROCESSES_MEMORY_MB` together (192 by
  default). Trusted modules' thread tasks: `src/threads/task-thread.ts` (`task-thread.mjs`) and `task-threads.ts`.

## The image (decision 0004 point 5)

- `apps/api/Dockerfile`: the API's bundle, the admin's built static files, core's and the official modules'
  migrations; a Debian slim base pinned to a digest; `USER node`; a `HEALTHCHECK` on `/health` every 30 seconds after a
  15-second start period. The site's Dockerfile pins its bases to digests the same way.
- Pushed to GitHub Container Registry with a version tag (`1.4.0`) and a channel tag (`stable`) (decision 0005). An
  instance pulls with `docker compose pull` and `up`, or on Coolify through the app's deploy webhook or its API.

## Health (decision 0004 point 13.1)

- `GET /health/live` answers `{ ok: true, role }` and checks nothing outside the process.
- `GET /health` is the readiness answer: `{ ok, role, checks: { redis, database, started, migrations, running,
  maintenance } }`, each `up` or `down` (`maintenance` `on` or `off`), 200 only when every check is up, else 503.
  `database` is Postgres answering `select 1` within a second; `started` is start-up done (the modules and the content
  model); `running` is not stopping. The Redis and Postgres answers are kept for 2 seconds once start-up is done
  (`src/bootstrap/readiness.ts`); the rest are read fresh from the container's lifecycle (`src/bootstrap/lifecycle.ts`).
- The server listens before start-up and, until it is done, answers only the two health checks, and 503
  `api.errors.starting` with `Retry-After: 5` to everything else.
- The admin asks whether a worker's heartbeat came in with `GET /api/health/worker`.

## Waiting for migrations (decision 0004 point 13.2)

- Only `admin` or `all` with `MIGRATE_ON_START` migrates. Every other container waits in start-up
  (`waitForMigrations`, `src/bootstrap/migrations.ts`), on the kernel's `pendingMigrations`
  (`shade/kernel/upgrades/README.md`): not ready, checking every 5 seconds, for at most `SHADE_MIGRATION_WAIT_MS`
  (5 minutes by default), then it stops with an error naming the first missing migration. It waits for core's first,
  then, once it has read its modules, for theirs and for the staged packages (`waitForStagedPackages`).

## Listening when ready (decision 0004 points 13.3 and 13.4)

By default the server listens on `PORT` before start-up is done and answers 503 `starting` (with `X-Shade-Unready`)
until it is ready: right for development, Coolify and any proxy that waits for the health check. With
`SHADE_HEALTH_PORT` set (the own-server template sets 4001) `/health` and `/health/live` answer on that port from the
start, and `PORT` opens only once start-up is done (`src/server.ts`; in maintenance mode at once). A proxy that finds
containers by name, as the template's Caddy does, is then refused by a container that is starting or migrating and
tries another. A stop during start-up has no listener to close (`shutdown.ts` allows it). The image's health check
asks `SHADE_HEALTH_PORT` when it is set, `4000` otherwise.

## Graceful shutdown (decision 0004 point 13.3)

`src/bootstrap/shutdown.ts`, on SIGTERM, SIGINT and a restart the admin asked for (`src/bootstrap/restart.ts`), within
`SHADE_DRAIN_DELAY_MS` (3 seconds in production, 0 in development and tests) and then `SHADE_STOP_GRACE_MS` (in
production 120 seconds on `admin` and `all`, which take uploads, and 30 on `public` and `worker`; 30 everywhere else, so
Ctrl-C in development is quick), together under the container's stop grace:

1. readiness turns 503 at once, and the background work starts to stop. SHADE's own not-ready answers (`starting`,
   `stopping`) carry `X-Shade-Unready` with that word, so a proxy may retry them on another container; other 503s
   (maintenance) don't;
2. for the drain delay the server carries on: regular requests are served and new connections accepted, so a proxy that
   has not noticed yet doesn't find a connection cut under a request. Every answer carries `Connection: close` and idle
   connections are left alone, so a proxy's pooled connections go as they are used and none is cut when the listener
   closes (`createHttpServer`'s `draining`, `src/bootstrap/listen.ts`);
3. the server then stops accepting connections and closes idle keep-alive ones, at once and again every 250 ms. A
   proxy that finds containers by name gets a refused connection from here and sends the request to another container.
   The deadline counts from here;
4. open live streams (Server-Sent Events, up to 5 minutes each, `REALTIME_STREAM_MS` in `src/http/realtime.ts`) end
   with a `reconnect` event (`retry` drawn between 500 and 2500 ms, `endRealtimeStreams`). Streams asked for during
   the drain are still taken; one asked for once the listener has closed (a reconnect on a kept connection) is refused
   with a 503 marked `stopping`, the visitors' and the admin's presence stream alike (`lifecycle.closed`), and one that
   was still opening when the listener closed ends at once (`streamLifetime`'s `closed`). The clients open a stream the
   browser gave up on again, after about 500 ms and then twice as long up to 10 s with jitter (the visitors' client
   gives up after 20 failures in a row);
5. meanwhile, from step 1: the heartbeat, the scheduler (runs in progress get the deadline less 5 seconds, counted from
   the signal, then are aborted and rolled back), the queue consumer (it stops claiming; a job not done by the deadline
   less 5 seconds has its signal aborted and is given back to its queue at once, the try not counted,
   `QueueConsumer.stop` and the queue port's `release`, rather than waiting out its claim, `QUEUE_VISIBILITY_MS`, 60
   seconds) and the processes (each its stop timeout, at most 30 seconds); leases are given back as each ends
   (`shade/kernel/coordination/leases.ts`);
6. the runtime closes (followers, sandbox, a pending rebuild fired, Redis, the database) and the process exits 0. At
   the deadline it logs what was still running (`requests in flight`, `background work`), closes the remaining
   connections and exits 1.

## Tests

- `apps/api/test/sweep/access.test.ts` (with `access-2.test.ts` to `access-4.test.ts`, the sweep in `access-sweep.ts`,
  the table in `access-table.ts`): every route as the table says, for every actor, and every route of the OpenAPI
  document among the routes it checks.
- `apps/api/test/http/api-contract.test.ts`, in the normal suite: builds today's document and fails while it differs
  from the snapshot.
- `apps/api/test/http/openapi.versioned.test.ts`: the v1 routes described from their schemas; the old paths are 404.
  `openapi.collections.test.ts`: the collection reads' answers given to a token.
- `apps/api/test/http/errors.test.ts`: an error's key and values beside its message.
- `apps/api/test/bootstrap/app.test.ts` (each role's routes), `apps/api/test/sweep/access.test.ts` and
  `access-sweep.ts` (what each role serves), `apps/api/test/bootstrap/worker.test.ts` (the heartbeat and the admin's
  error), `apps/api/test/bootstrap/processes.test.ts` (processes on the worker only).
- `apps/api/test/bootstrap/listen.test.ts` (keep-alive), `readiness.test.ts`, `apps/api/test/routes/web.test.ts`,
  `migrations.test.ts`, `start.test.ts`, `shutdown.test.ts` and `restart.test.ts`.
- `test/scripts/deploy-template.test.ts` and `pnpm deploy:smoke` (see `deploy/README.md`).
- `apps/api/test/instance-secrets.test.ts` (generated once and reused, a set value wins, containers starting at once,
  leftovers, the files' modes, what each container role loads, the kept copy's hash),
  `apps/api/test/console/generate-secrets.test.ts`, and the doctor's and `env`'s tests.
- `apps/api/test/backup-target.test.ts` (the file written whole and read back, the environment winning by variable,
  nothing but the target in it, the public role reading none) and `apps/api/test/console/backup-target.test.ts`.
