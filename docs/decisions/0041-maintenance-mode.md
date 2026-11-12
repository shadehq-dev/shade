# 0041 — Maintenance mode

**Status: Accepted** (11 November 2026; proposed the same day). Built (11 November 2026). Builds on [0034](0034-readiness-and-graceful-shutdown.md) (readiness, the
start-up gate and graceful shutdown), [0035](0035-backups-with-a-tested-restore.md) (the restore command, point 6),
[0002](0002-an-instance-anywhere-docker-runs.md) (points 3, 5 and 6: container roles, updates, migrations),
[0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) (point 3, messages between containers) and
[0032](0032-features-as-locked-boxes.md) (point 5, the feature switch). It amends 0035 (point 6) and 0034 (point 1, the
readiness answer) in the pull request that builds it.

## Context
An instance has no "back soon" state. What exists today:

- **Start-up.** The server listens before start-up is done; until `lifecycle.starting` ends it answers only `/health`
  and `/health/live`, and 503 `api.errors.starting` with `Retry-After: 5` to everything else
  (`apps/api/src/bootstrap/app.ts`, `bootstrap/lifecycle.ts`, set in `apps/api/src/server.ts`). This covers the admin
  container while it takes the backup before migrations and applies them (`apps/api/src/bootstrap/start.ts`), and a
  `public` or `worker` container waiting for them (`waitForMigrations`).
- **Ordinary updates need no more.** Releases only add, so the previous image runs on the new database (0002 point 6),
  and shutdown finishes requests in flight (0034, `bootstrap/shutdown.ts`). There is no console command for migrations:
  only the admin role migrates, on start.
- **Restore.** `console/restore.mjs restore <backup> --replace` empties the database and restores it "with the API
  stopped" (`apps/api/src/console/restore.ts`). That is an instruction in the docs; the command does not check it.
  While the API is stopped a proxy answers visitors with its own error page, and the instance comes back serving at
  once, before an admin has redone the erasures the command lists.
- **The feature switch** already turns something off across containers: stored in Postgres
  (`features/settings/server/features.ts`), announced on the `features` channel and re-read by every container
  (`apps/api/src/bootstrap/follow.ts`, `kernel/coordination/follow.ts`). Its gates are reused below: routes refuse
  (`assertFeatureOn`, `apps/api/src/http/middleware/features.ts`), a queue waits with its jobs in place
  (`kernel/queue/consumer.ts`), a schedule skips its due time (`kernel/schedules/scheduler.ts`). Processes have no such
  gate (`kernel/processes/supervisor.ts`).
- **Static frontends** are files served by Caddy (0017 point 6): they stay up whatever the API does. Server islands,
  on-demand routes, forms and checkout call the user API on the `public` role and fail while it is down.

What is missing: a way to close an instance on purpose, for a release that converts data in place (0002 point 6's
exception), a large import, or the check after a restore, while visitors get a clear answer and admins can still work.

## Decision
1. **One state, two ways in.**
   - **The switch** (`maintenance` on or off, with an optional message of at most 200 characters of plain text) is
     stored in Postgres, owned by `settings`, audited (`maintenance.on`, `maintenance.off`) and announced on a new
     `maintenance` channel. Every container follows it, and re-reads it every 5 seconds as the untrusted plugins'
     switch is (`UNTRUSTED_SWITCH_REREAD_MS`), so a lost message costs seconds, not a minute.
   - **`SHADE_MAINTENANCE=true`** in a container's environment, for when the database cannot be used (a restore, a
     broken database). The container skips start-up: no database, no Redis, no plugins. It answers the health checks
     and refuses everything else as in point 2. It is read only in `apps/api/src/config.ts`.
2. **What each sees while it is on.**
   - **Visitors on a static frontend**: the pages, which are files. A form, a checkout or an island gets the user API's
     answer below; the islands' runtime shows the message instead of a generic error.
   - **The user API** (`/api/v1/user/*`, plugins' public and user routes, payment webhooks): 503 `UNAVAILABLE`, key
     `api.errors.maintenance`, `Retry-After: 120`, and the admin's message. A payment provider retries its webhook.
     Open live streams end with a `reconnect` event (`endLiveStreams`, `apps/api/src/http/live.ts`) and new ones are
     refused. Signed-in users stay signed in.
   - **The content API** (`/api/v1/content`): reads keep answering, so a frontend that renders per request stays up
     and a build can still run. Rebuilds are held: no build hook is called while on, and one rebuild is asked when it
     turns off if any was asked meanwhile.
   - **The admin**: team members with the admin role sign in and work as usual, under a banner "Maintenance mode is
     on" with the switch. Every other team member gets a "back soon" screen with the message, at sign-in too. API
     tokens and MCP are refused like the user API.
   - **Always open**: `/health`, `/health/live`, `/.well-known/security.txt`, `/api/v1/openapi.json`.
3. **Who gets in.** Team members whose role has the new action `maintenance.manage`, which only the admin role has
   and no custom role can be given. Nobody else, and no user.
4. **On and off.** An admin switches it in the admin (Settings) or with the console command
   `node console/maintenance.mjs on|off [--message <text>]`, which writes the same row and announces it. The command
   is the way back when the admin cannot be reached. With `SHADE_MAINTENANCE=true` the environment wins: the container
   is in maintenance whatever the row says, until it is restarted without it.
5. **Restore leaves it on.** `restore --replace` refuses while a worker heartbeat younger than two minutes is in Redis
   (the API is not stopped). After a restore the command switches maintenance on in the restored database and says
   so, beside the erasures to redo. The instance then starts closed: an admin signs in, redoes the erasures, checks,
   and switches it off. The docs' restore steps: set `SHADE_MAINTENANCE=true` on `admin` and `public`, stop the
   worker, restore, remove the variable, start everything.
6. **Migrations do not switch it.** The start-up gate already covers them (Context). A release that converts data in
   place says so in its release notes, and the operator switches maintenance on before pulling it.
7. **Across containers.** `admin` and `public` gate requests in one middleware, next to the start-up gate in
   `bootstrap/app.ts`; requests in flight when it turns on finish. The worker keeps its heartbeat and `/health` (so the
   admin's "Background work is not running" error does not fire), and pauses the rest (point 8).
8. **Background work.** While on, the queue consumer claims nothing and jobs stay in their queue, as for a feature
   that is off; schedules skip their due times (plugins' runs are lost, not caught up; core's backup looks every 5
   minutes, so it catches up on its own); processes are stopped as at shutdown (`stopAll`, leases given back) and
   started again when it turns off. The outbox keeps filling the queues. Thread tasks run only inside requests, which
   are refused.
9. **Health.** `/health` keeps answering 200 when the container is otherwise ready, with
   `checks.maintenance: 'on'`, so a proxy that probes it keeps routing visitors to SHADE's own 503 instead of its
   error page. Update waves (0002 point 5) read that field and do not count an instance in maintenance as updated.

## Rejected alternatives
- **Only stopping the containers**, as today: visitors get a proxy's error page, and after a restore the instance
  serves before the erasures are redone.
- **Building it on the feature switch** as one more feature: the kernel, team, audit and settings are never optional
  (0032 point 5), and maintenance must close them to everyone but admins.
- **Turning it on automatically for every migration**: ordinary releases only add, the start-up gate covers them, and
  an automatic switch that fails to turn off closes an instance nobody chose to close.
- **Closing the content API too**: every frontend that renders per request would go down for a state that rarely
  changes content. Asked below.
- **`/health` answering 503 in maintenance**: proxies stop routing to an unhealthy container, so visitors would get
  the proxy's page, and Compose's `depends_on` would hold `public` back.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A visitor or a token writes during a data conversion or after a restore | One gate before every route but the always-open ones; tokens and MCP refused | `apps/api/test/http/middleware/maintenance.test.ts` |
| A stolen admin session closes the instance | `maintenance.manage` for the admin role only; audited; the banner shows who and since when | `shade/test/features/settings/server/maintenance.test.ts`, `e2e/tests/maintenance.spec.ts` |
| Admins locked out by the switch | Admins pass the gate; the console command switches it off without the admin | `apps/api/test/http/middleware/maintenance.test.ts`, `apps/api/test/console/maintenance.test.ts` |
| A lost message leaves a container serving | Re-read every 5 seconds, and at once after Redis comes back | `shade/test/kernel/coordination/follow.test.ts` (the follower); the 5-second re-read in `apps/api/src/bootstrap/follow.ts` |
| The message used to inject markup on a frontend | Plain text, 200 characters, returned as JSON and shown as text | `shade/test/features/settings/server/maintenance.test.ts` |
| The answer telling an outsider why it is down | Only the code, the key and the admin's message; no reason, version or error | `shade/test/kernel/maintenance.test.ts`, `apps/api/test/http/middleware/maintenance.test.ts` |
| A restore over a running instance | Refused while a worker heartbeat is fresh; a database that is not empty still needs `--replace` | `apps/api/test/console/restore.test.ts` (the existing refusal); the heartbeat check there too |
| Erased personal data served again after a restore | The restore leaves maintenance on until an admin switches it off | `apps/api/test/console/restore.test.ts` |

## Consequences
- Restores and data conversions get a clear "back soon" for visitors and a working admin for the person fixing it.
- Plugins' schedules lose the runs due while it is on; a plugin that must not miss one checks what it missed itself.
- One new setting row and migration, one channel, one action, one console command, one environment variable, admin
  texts in Dutch and English, and the restore docs rewritten.
- About two days of work with tests.

## Answered (11 November 2026)
Dimitri accepted every proposed answer on 11 November 2026.

1. **The content API while on**: keep reads open? [Yes: frontends that render per request stay up; a conversion that
   leaves content half done can be closed with the environment variable instead.]
2. **Who gets in**: the admin role only, or also a custom role given `maintenance.manage`? [Admin role only, as
   `backups.download` in [0040](0040-downloading-a-backup-from-the-admin.md).]
3. **After a restore**: start in maintenance, an admin switching it off? [Yes, so the erasures are redone first.]
4. **`/health` in maintenance**: 200 with `checks.maintenance: 'on'`? [Yes, so visitors see SHADE's message, not the
   proxy's.]
5. **Switching it on asks for signing in again** with the second factor, as approving a plugin does? [No: it is
   undone in one click and every change is audited.]

### Delayed or declined, and why
- Declined: a custom role holding `maintenance.manage`. Closing the instance shuts everyone else out, so only the admin role may.
- Declined: signing in again with the second factor to switch it on. It is undone in one click and audited, and a ticket would slow an admin down during an incident.
- Declined: closing the content API's reads. Frontends that render on request would go down with it; `SHADE_MAINTENANCE=true` closes everything when a change needs that.
- Not done: migrations switching it on. The start-up gate already answers 503 while they run.

## As built (11 November 2026)

Every point, in one pull request, with migration `0042_settings_maintenance`. Where the code is: `shade/features/settings/README.md`.

1. **The switch**: the table `maintenance` (one row, owned by settings) and `features/settings/server/maintenance.ts` (`setMaintenanceMode`,
   `switchMaintenanceAsSystem` for the console and the restore, `refreshMaintenance`). What each container keeps is `kernel/maintenance.ts`; every
   container follows the `maintenance` channel and re-reads every 5 seconds (`UNTRUSTED_SWITCH_REREAD_MS`). The message is plain text: one line, at
   most 200 characters, no control characters and no angle brackets (the admin's texts cannot hold a literal `<`, so the rule says "angle brackets").
   A new message while it is on is audited as `maintenance.on` too, with "Changed the maintenance message". `SHADE_MAINTENANCE` is read in
   `apps/api/src/config.ts` and handed to the kernel by `server.ts`, which then skips start-up and metrics.
2. **The gate** (`apps/api/src/http/middleware/maintenance.ts`): one app-wide middleware next to the start-up gate, plus two places that need what
   it cannot know yet: the user API's group refuses after CORS (`refuseVisitors`), so a page reads the 503 and its preflight is answered; the team's
   API refuses once the session is read (`allowTeamMember`, in `contextFromSession`). Signed out, `/api/auth/me` still says 401 and every sign-in
   route stays open, so an admin can sign in; a signed-in team member without `maintenance.manage` gets the refusal there, which the admin turns into
   the "back soon" screen (`/maintenance`). The admin's own files and the uploads (reads) stay served, so the admin can load and show that screen;
   the decision's always-open list did not name them. With `SHADE_MAINTENANCE=true` only the always-open routes and those files answer: admins are
   refused too, as there is no database. `http/errors.ts` sets `Retry-After: 120` and reports nothing to the error log.
   - **Frontends**: the islands' runtime gives the status `closed` (new in `CALL_ROUTE_STATUSES` and `SEND_FORM_STATUSES`) for the refusal, so a
     page shows its own "back soon" text; the admin's message is in the answer (`error.params.message`, and `ShadeApiError.key` with
     `isMaintenance` in the read client), not put in a page's state.
   - Open plugin sockets (0031) end with the live streams.
3. **Who**: `maintenance.manage` in `CORE_ACTIONS`; never assignable to a custom role, never a plugin's, an automation token's or MCP's.
4. **The console**: `apps/api/src/console/maintenance.ts`, bundled as `console/maintenance.mjs`; `system: maintenance` in the audit log. It needs
   `DATABASE_URL`, and `REDIS_URL` only to announce.
5. **Restore**: `--replace` asks Redis for the worker heartbeat first (`workerHeartbeatFresh`); a fresh one refuses, and so does a Redis that cannot be
   asked, unless the operator adds `--worker-stopped` (they stopped every worker by hand); a fresh heartbeat refuses whatever the flag says. Maintenance is switched on after the comparison with the manifest (which counts every table's rows), also when
   it finds a difference, as `system: restore`.
6. **Migrations**: unchanged.
7. and 8. **Background work**: the scheduler skips due times and the queue consumer claims nothing while it is on; processes are wanted by none
   (`wantedProcesses`), so the supervisor retires them (leases given back) and starts them again when it ends; the rebuild trigger keeps what is
   asked and fires once when this container leaves maintenance (per container, so a rebuild asked on the worker is asked there).
9. **Health**: `checks.maintenance` (0034 amended). The update waves of 0002 point 5 are not built yet; when they are, they read this field.

Tests: see the README; the admin's screens in `e2e/tests/maintenance.spec.ts`.

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
- 11 November 2026: built.
- 12 November 2026: `restore --replace` refuses when Redis cannot be asked about the worker, unless `--worker-stopped` (Dimitri's review of the As built choices).
