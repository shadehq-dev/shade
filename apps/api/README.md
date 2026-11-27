# The API (`apps/api`)

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The API is its own Hono app (decision 0003). This page holds how its container roles, health answers, start and
shutdown are built (decision 0004 points 3, 4, 5 and 13). The deployment template beside it is in
[`deploy/README.md`](../../deploy/README.md); maintenance mode in
[`shade/features/settings/README.md`](../../shade/features/settings/README.md); usage limits in
[`shade/features/limits/README.md`](../../shade/features/limits/README.md).

## Container roles (decision 0004 point 3)

- **Chosen by `SHADE_API_ROLE`** (`admin`, `public`, `worker`, `all`), read in `src/config.ts`; each role mounts only its
  own route groups (`src/bootstrap/app.ts`, `src/routes/`).
- **`admin`**: the team (session cookie), the admin's built files, the content API (`/api/v1/content`) for frontends'
  builds and previews, the data API (`/api/v1/data`), MCP and uploads.
- **`public`**: the user API (`/api/v1/user/*`: the forms intake, checkout, user accounts, payment webhooks, plugins'
  user and public routes), the health checks, `/.well-known/security.txt`, `/api/v1/openapi.json`, and the content API
  with its search for read tokens only (`readTokenOnly`). It answers media as addresses and reads no session. A build
  token, a program's token and the build's `/api/v1/content/plugin-sites` stay on `admin`, as the data API (writes) and
  MCP do. The site's Caddyfiles route `/api/v1/user/*` to it by path (decision 0016). The site's error endpoint
  (`/api/v1/user/errors`, decision 0018) is the one core route this role gained for its own sake.
- **`worker`**: serves `/health` and `/health/live` only. `src/bootstrap/worker.ts` starts the kernel's `Scheduler`
  (each due time on one worker, holding a Redis lease), the `ProcessSupervisor` (only here and on `all`; a singleton
  process on a lease, a `per-instance` one on every worker) and the queues (`startQueues`), and writes the heartbeat: a
  Redis key with a time to live. The `admin` role watches for it (`watchForWorker`): with none for two minutes the admin
  shows "Background work is not running" on every screen (never on `all`), and the error log gets an entry once an
  hour. The untrusted plugins' sandbox and its 5-second re-read run in every role (`src/sandbox/`,
  `src/bootstrap/untrusted.ts`).
- **`all`**: everything in one process, for development and the small profile (`deploy/compose.small.yml`).
- **Keep-alive** (`src/bootstrap/listen.ts`): every role listens with a keep-alive timeout of 125 seconds and a headers
  timeout one second more, set by `KEEP_ALIVE_TIMEOUT_MS` (5 to 280 seconds; Node's default is 5), above the idle
  timeout of the proxies in front (Coolify's Traefik 90 seconds, the site's Caddy 2 minutes, nginx and AWS's load
  balancer about 60).

## Worker threads (decision 0004 point 4)

- The thread factory `src/threads/thread-factory.ts`. Processes: `src/threads/process-thread.ts` (`process-thread.mjs`
  beside the built server), one per process with its heap limit, at most `SHADE_PROCESSES_MEMORY_MB` together (192 by
  default). Trusted plugins' thread tasks: `src/threads/task-thread.ts` (`task-thread.mjs`) and `task-threads.ts`.

## The image (decision 0004 point 5)

- `apps/api/Dockerfile`: the API's bundle, the admin's built static files, core's and the official plugins'
  migrations; a Debian slim base pinned to a digest; `USER node`; a `HEALTHCHECK` on `/health` every 30 seconds after a
  15-second start period. The site's Dockerfile pins its bases to digests the same way.
- Pushed to GitHub Container Registry with a version tag (`1.4.0`) and a channel tag (`stable`) (decision 0005). An
  instance pulls with `docker compose pull` and `up`, or on Coolify through the app's deploy webhook or its API.

## Health (decision 0004 point 13.1)

- `GET /health/live` answers `{ ok: true, role }` and checks nothing outside the process.
- `GET /health` is the readiness answer: `{ ok, role, checks: { redis, database, started, migrations, running,
  maintenance } }`, each `up` or `down` (`maintenance` `on` or `off`), 200 only when every check is up, else 503.
  `database` is Postgres answering `select 1` within a second; `started` is start-up done (the plugins and the content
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
  then, once it has read its plugins, for theirs and for the staged packages (`waitForStagedPackages`).

## Graceful shutdown (decision 0004 point 13.3)

`src/bootstrap/shutdown.ts`, on SIGTERM, SIGINT and a restart the admin asked for (`src/bootstrap/restart.ts`), within
`SHADE_STOP_GRACE_MS` (30 seconds by default, under the container's stop grace):

1. readiness turns 503 at once;
2. the server stops accepting connections and closes idle keep-alive ones, at once and again every 250 ms;
3. open live streams (Server-Sent Events, up to 5 minutes each, `REALTIME_STREAM_MS` in `src/http/realtime.ts`) end
   with a `reconnect` event (`retry: 500`, `endRealtimeStreams`);
4. in parallel: the heartbeat, the scheduler (runs in progress get the deadline less 5 seconds, then are aborted and
   rolled back), the queue consumer (it stops claiming; a job not done by the deadline less 5 seconds has its signal
   aborted and is given back to its queue at once, the try not counted, `QueueConsumer.stop` and the queue port's
   `release`, rather than waiting out its claim, `QUEUE_VISIBILITY_MS`, 60 seconds) and the processes (each its stop
   timeout, at most 30 seconds); leases are given back as each ends (`shade/kernel/coordination/leases.ts`);
5. the runtime closes (followers, sandbox, a pending rebuild fired, Redis, the database) and the process exits 0. At
   the deadline it logs what was still running (`requests in flight`, `background work`), closes the remaining
   connections and exits 1.

## Tests

- `apps/api/test/bootstrap/app.test.ts` (each role's routes), `apps/api/test/sweep/access.test.ts` and
  `access-sweep.ts` (what each role serves), `apps/api/test/bootstrap/worker.test.ts` (the heartbeat and the admin's
  error), `apps/api/test/bootstrap/processes.test.ts` (processes on the worker only).
- `apps/api/test/bootstrap/listen.test.ts` (keep-alive), `readiness.test.ts`, `apps/api/test/routes/web.test.ts`,
  `migrations.test.ts`, `start.test.ts`, `shutdown.test.ts` and `restart.test.ts`.
- `test/scripts/deploy-template.test.ts` and `pnpm deploy:smoke` (see `deploy/README.md`).
