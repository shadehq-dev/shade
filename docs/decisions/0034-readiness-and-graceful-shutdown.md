# 0034 — Readiness and graceful shutdown

**Status: Proposed** (9 November 2026). Builds on [0002](0002-an-instance-anywhere-docker-runs.md) (point 3, the
container roles; point 5, updates in waves with health checks; point 6, only the admin role migrates; point 13,
scaling) and [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) (point 5, leases and work in flight). Once accepted, it amends
[0002](0002-an-instance-anywhere-docker-runs.md) (points 3, 5 and 13, and the deploy template) in the pull request
that builds it. Nothing is built yet.

## Context
**Health.** Every container role answers `GET /health` (`healthRoute`, `apps/api/src/routes/web.ts`): the admin and
public roles say `{ ok: true, role, redis }`, the worker also whether Postgres answers `select 1` within a second.
It answers 200 even when Redis or the database is down, so whoever reads the status code learns only that the process
listens. The image's health check calls it every 30 seconds after a 15-second start period
(`HEALTHCHECK` in `apps/api/Dockerfile`). The admin also asks whether a worker's heartbeat came in
(`GET /api/health/worker`, `apps/api/src/http/controllers/health.ts`).

**Start.** Before listening, the API checks the database and Redis, applies core's migrations on the admin role
(`MIGRATE_ON_START`), loads the plugins (with their own migrations) and the content model
(`apps/api/src/bootstrap/start.ts`). The public and worker roles never migrate; in the deploy template they wait for
the admin container's health check (`depends_on: admin: condition: service_healthy`, `deploy/compose.yml`). Outside
that template nothing checks that the database holds the migrations the image expects.

**Stop.** On SIGTERM or SIGINT (`apps/api/src/server.ts`) the process calls `server.close()` without waiting for it,
then stops its role's work and closes the runtime:
- the worker's work stops well (`startRoleWork`, `apps/api/src/bootstrap/worker.ts`): no new schedule run starts and
  runs in progress get 30 seconds before they are aborted and rolled back (`SCHEDULER_STOP_WAIT_MS`,
  `shade/kernel/schedules/scheduler.ts`); processes get their stop timeout, at most 30 seconds, and give up their
  leases (`stopAll`, `shade/kernel/processes/supervisor.ts`); the queue consumer stops claiming and waits for its jobs,
  each within its timeout (`shade/kernel/queue/consumer.ts`). The template gives the worker 40 seconds
  (`stop_grace_period: 40s`);
- the runtime closes (`close()`, `apps/api/src/bootstrap/runtime.ts`): the followers, the sandbox, a pending rebuild is
  fired, then Redis and the database pool; then `process.exit(0)`.

On the admin and public roles, requests in flight are not waited for: the database pool closes under them and the
process exits. Open live streams (Server-Sent Events, up to 5 minutes each, `LIVE_STREAM_MS` in
`apps/api/src/http/live.ts`) and keep-alive connections are cut by the exit. These two roles have Docker's default
10 seconds before a SIGKILL. Thread tasks in flight end with the process.

## Decision
1. **Two health answers.**
   - **`GET /health/live`**: the process answers and its event loop isn't stuck. No outside checks; cheap.
   - **`GET /health/ready`**: 200 only when this container can do its role's work: the database answers within a
     second, Redis answers, the database holds every core and plugin migration this image has (point 2), the plugins
     and the content model loaded, the files driver answers (a write and delete under a health prefix, on roles that
     touch files), and the container is not stopping. Otherwise 503. Its body names the checks by name and status
     only (`{ ready: false, checks: { redis: 'down' } }`), never an address or an error's text. Results are kept for
     2 seconds so a stream of probes costs one round of checks.
   - **`/health`** stays, as the readiness answer, so the image's `HEALTHCHECK`, Coolify and Docker's `depends_on` get
     the stricter check without new settings.
2. **Migrations are checked, not assumed.** A public or worker container that starts on a database missing some of
   the image's migrations waits (not ready, checking every 5 seconds, for at most `SHADE_MIGRATION_WAIT_MS`, 5 minutes
   by default) for the admin to apply them, then exits with a clear message if they never come. An older image on a
   newer database is ready: releases only add ([0002](0002-an-instance-anywhere-docker-runs.md) point 6).
3. **Graceful shutdown on every role**, within one deadline, `SHADE_STOP_GRACE_MS` (30 seconds by default, under the
   container's stop grace):
   1. readiness turns 503 at once, so a proxy that probes stops sending new requests;
   2. the server stops accepting connections and closes idle keep-alive ones (`closeIdleConnections`); requests in
      flight run on until they finish or the deadline comes; then the rest are closed;
   3. open live streams end with a final "reconnect" event, so pages open a new stream on another container at once
      (their next stream would come within 5 minutes anyway);
   4. the worker's work stops as today (leases given back as each run or process ends,
      `shade/kernel/coordination/leases.ts`), inside the same deadline; a queued job not done by the deadline is given
      back to its queue at once (the try not counted) instead of coming back after its claim runs out (`QUEUE_VISIBILITY_MS`, 60 seconds,
      `shade/kernel/queue/consumer.ts`);
   5. thread tasks in flight get the deadline, then their thread is terminated and the caller gets `UNAVAILABLE`;
   6. last, the runtime closes as today (rebuild flush, Redis, the database) and the process exits 0. Past the deadline
      it logs what was still running and exits 1. A second SIGTERM still doesn't start a second shutdown.
4. **The deploy template follows.** Every API container gets `stop_grace_period: 40s` (admin and public too); the
   image's health check reads readiness (point 1); public and worker keep waiting on the admin's health in the template,
   and point 2 covers hosts that start them differently.
5. **Rolling updates where the host offers them.** With two or more `public` containers
   ([0002](0002-an-instance-anywhere-docker-runs.md) point 13) a host that replaces one container at a time, waiting
   for readiness, updates without a gap: the admin first (it migrates), then the others. Docker Compose recreates each
   service's containers on `up`, and Coolify, as far as its documentation goes, does not roll a Docker Compose
   resource; there an update is a short restart (seconds), which points 1 to 3 keep clean: no request is cut, a page
   reconnects its live stream. The docs (*Run SHADE*) say so, and how to get rolling updates (separate resources per
   role, or more than one `public` behind the proxy).

## Rejected alternatives
- **One health answer that checks everything, also used for restarts**: a database outage would make every container
  restart over and over while the database is the problem. Liveness restarts; readiness only stops traffic.
- **Keeping `/health` at 200 whatever happens**: a container that has lost Redis keeps getting traffic it can't serve.
- **Waiting for migrations by retrying start-up in a loop** (exit and let the restart policy try again): works, but
  every try reloads the plugins and fills the error log; waiting inside one start is cleaner.
- **Letting every role migrate, with a lock**: two images of different versions racing to migrate one database;
  the admin migrating alone ([0002](0002-an-instance-anywhere-docker-runs.md) point 6) stays.
- **Dropping work in flight at SIGTERM and relying on retries**: jobs are idempotent and would run again
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 5), but a visitor's request or an editor's
  save would still fail; finishing it is cheaper.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| The readiness answer telling an outsider about the database or Redis | Check names and up/down only; no addresses, versions or error text | to be built |
| A flood of probes loading the database | Results kept for 2 seconds; liveness checks nothing outside the process | to be built |
| A shutdown that never ends, holding a schedule lease | One deadline, then exit 1; leases given back at run end, or expiring by their TTL (`SCHEDULE_LEASE_TTL_MS`) when Redis doesn't answer | to be built |
| A container serving on a database without its migrations (writes to columns that aren't there) | Not ready until every migration of the image is applied; exits after the wait | to be built |

## Consequences
- An update or a restart no longer cuts requests in flight, and a container that lost Redis or the database stops
  getting traffic where the proxy probes readiness.
- The deploy template and its test (`test/scripts/deploy-template.test.ts`) change; the deploy smoke run
  (`scripts/deploy-smoke.mjs`) also stops an API container under load and checks that no request failed.
- About two days of work with tests.

## Open questions for Dimitri
- Keep `/health` as the readiness answer (one check for Docker and Coolify), or make `/health` liveness and point the
  image's `HEALTHCHECK` at `/health/ready`?
- Default deadlines: 30 seconds to stop, 5 minutes to wait for migrations. Right for small servers?
- For RG Digital's instances on Coolify: accept a few seconds' restart on update, or deploy each container role as its
  own Coolify resource to get rolling updates?

## Revisit when
- A host that runs SHADE probes liveness and readiness itself (Kubernetes, Nomad): then the probes' timings in the
  docs.
- A request regularly runs longer than the stop deadline (a large import): then it becomes a queued job.
