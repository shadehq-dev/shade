# 0019 — Errors, logs, alerts, outside services and security testing

**Status: Accepted** (21 October 2026). Built, except in security testing the weekly scans of a staging instance,
Semgrep, OSV-Scanner and hadolint, and the release gates as a pipeline (point 9), the internal sessions on staging
(point 10), and in logs and traces a `log` and `trace` call for untrusted plugins, the lint rule against `console.*`,
the deploy template's log, trace and metrics settings, sampling and spans from worker threads (point 11). Consolidates
how SHADE notices problems and tests its own security: old records 0054 (the error log and security alerts), old 0071
(security testing built in), old 0056 point 4 (browser reports of plugins' admin parts), old 0055 point 6 (plugin
refusals counted per plugin), old 0070 (the user-roles alert rule), old 0016 (the password hash queue answering 503
into the log), old 0069 (the advisory check as a release gate) and the platform plan's security rules for every step.
On 13 November 2026 it took in 0033 (point 11), 0046 (point 12) and 0047 (point 13), which were records of their own.

## Context
Errors used to be written to the console only; nothing was kept, grouped or reported. A client's software is SHADE, the
official plugins and a plugin of its own, and error tracking should stay SHADE's instead of each client's. A failed
sign-in and a permission refusal were not recorded one by one. Old 0054 built an error log and security alerts into
core.

Security is tested in SHADE's code: every record has a threat model whose rows name the tests that prove them,
architecture tests hold rules such as the layers and Better Auth's bounds, and the API has rate limits, origin checks,
webhook signatures and a strict Content-Security-Policy for the admin. The API's answers carry a policy that loads and
runs nothing, and SHADE sets the headers of every plugin route's answer itself: `Cache-Control` from the route
(`no-store` unless a public `GET` route declares a cache), `nosniff`, and for an SVG a policy that runs no script and
sandboxes it, whatever the plugin sent ([0010](0010-services-shade-gives-plugins.md) point 22). Old 0071 added what
nothing checked: access control as a whole, what SHADE is built from, a running instance, and the deployment's own
settings.

What changed against the old records:
- Old 0071 point 8 (an external penetration test before the first client and yearly) is replaced: there is no budget or
  legal entity yet, so there is no paid pentest. Internal security testing takes its place (point 10).
- Old 0071's deployment template was written as "a compose file Coolify can use". It is host-neutral: a compose file any
  Docker host runs, Coolify among them ([0002](0002-an-instance-anywhere-docker-runs.md)). The staging instance is any
  instance with made-up data.
- Old 0071's pipeline ran on RG Digital's runner (old 0046); releases now use GitHub's runners
  ([0020](0020-releases-licence-and-names.md)).
- Core's schedules (`errors.alerts`, `retention.purge`) run on the `worker` container role on a Redis lease, with no
  fallback to `admin`: the deployment template always has a worker, and with no worker heartbeat for two minutes the
  admin shows a clear error on every screen ("Background work is not running: no worker container answers"; never on
  `all`, which runs the work itself), and the error log gets it once an hour (source `api`, scope `background work`;
  `apps/api/src/bootstrap/worker.ts`; [0002](0002-an-instance-anywhere-docker-runs.md),
  [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
- Health per plugin is measured by SHADE from what it observes, not reported by the plugin, and has its alert rule
  (point 7; [0010](0010-services-shade-gives-plugins.md) point 23).
- `@shadecms/client` is `@shadestack/client` (old 0074).
- The words are the glossary's (shade-docs `content/1.start/3.glossary.md`): **team members** use the admin; a
  **user** is a visitor who signed in; **user roles**; **schedules** for timed work, "job" only a queued job;
  **processes**; **capabilities**; a **feature part** of the manifest; **container role** always in full. The error
  log's source for a schedule's run keeps the stored name `job`.

**Logs, traces and metrics (point 11).** Before point 11, a request had an id (`X-Request-Id`) that reached only the
console line of a 500 and the error log's sample; a queued job, a hook, a schedule run or a thread task started by the
request did not know it. Logs were Hono's plain request lines and `console.*` calls with a prefix, so a log collector
could not filter by role, plugin or request. Core had no metrics and no traces; its view of itself was `/health`, the
worker's heartbeat and each plugin's health. That is enough while one developer watches a few instances, not to answer
"why was this request slow", "is the queue falling behind" or "which plugin's hook made the publish take four seconds"
across many.

**The audit log's export (point 12).** The audit log (`audit_log`, `shade/features/audit`) is the record of who did
what on an instance. It could be read on the audit screen (`GET /api/audit`, `audit.read`, session only, 100 entries a
page, filtered by person, action, target, through and whole UTC days) but not taken out. Editors have no audit log, no
plugin may hold an `audit.` action and `audit.read` is forbidden to the MCP. Entries hold team members' names, a failed
sign-in's tried address (`meta.email`, typed by anyone) and IPs only as keyed hashes (`meta.ipHash`). Erasing a person
keeps their entries (registered as kept, with a reason); retention purges the log (`audit-log`, 730 days by default, at
least 180). Admins ask for a copy for their records, an auditor or a SIEM; that took a database query on the server.

**Outside services (point 13).** When an outside service is down, every call to it waited for its own timeout, and
nothing remembered that the last fifty calls failed. The calls out: `guardedFetch` (`shade/kernel/outbound.ts`, 10
seconds and 5 MB per call, every hop checked), under a trusted plugin's `pluginFetch`, an untrusted plugin's `fetch`
through the sandbox's egress, webhooks (queued, 5 retries from 1 minute) and build hooks (never retried); payments
(Mollie, 10 seconds, inside the checkout's request); email (Brevo, 15 seconds, or SMTP, 10 to connect and 20 on the
socket; a failed first send is queued, 4 retries from 1 minute; form deliveries the same); S3 for media and backups (30
seconds per attempt, 3 attempts); error forwarding (5 seconds, never waited for); the OTLP exporters (batched, never
blocking); and process connections (reopened with backoff, [0010](0010-services-shade-gives-plugins.md)
point 28.4). The queue backs off a failed job and counts every retry. The per-feature fault boundary
([0004](0004-the-code-and-the-api.md) point 20.6) answers "is this feature broken?", not "is Mollie down right now?",
and should not pause the shop because Mollie was down for three minutes.

## Decision
1. **Security rules for every step** (platform plan). A step that can't meet them waits:
   - deny by default: every capability a plugin has is declared in its manifest's `capabilities` and checked by core
     when it loads; anything not declared is refused ([0008](0008-one-capabilities-declaration.md));
   - consent covers it: a new capability appears on the install consent screen, and an update that asks for more asks
     again;
   - untrusted plugins get only what their declaration allows them ([0007](0007-trusted-and-untrusted-plugins.md));
   - the SDK is a contract, not a sandbox: a trusted plugin can do anything the process can, and the services make the
     honest path the easy one ([0009](0009-the-sdk-contract-and-where-plugins-appear.md));
   - every new route gets an input schema, a body limit, a rate limit, an audit entry where it changes something, CORS
     limited to the site's origin, and a line in the access table (point 9). Rate limits (default or declared) count in
     Redis on the counters port, shared by every container
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 3), with the same keys, 429 and
     `Retry-After`, and the `protection.rate-limited` audit the `rate-limited` rule reads. A limit fails closed: while
     Redis does not answer, a limited request gets 503, which the error log records at most once every few seconds.
     The sandbox bridge's call limit for untrusted plugins holds across containers the same way;
   - personal data is registered with privacy and retention ([0018](0018-privacy-and-the-european-market.md));
   - the architecture test stays at 0 layer lines and 0 cycles ([0004](0004-the-code-and-the-api.md));
   - every record and step has a threat model whose rows name real tests, checked to exist; "to be built" where the code
     doesn't exist yet.
2. **An error log in core** (`shade/features/errors`, a foundation part using audit, settings, the provider registry
   (`features/providers`), email, privacy and retention). Its `error_log` table holds one row per group of the same
   error:
   - grouped by a fingerprint: source and plugin, the error's name and its top five stack frames, normalised (no line
     numbers, hosts, folders or build hashes; the code's own frames before libraries' and Node's); an error without
     frames groups by its message with ids and numbers taken out;
   - first and last seen, a count, and a count per hour (`error_log_hours`) for the screen's last 14 days;
   - one sample, the latest: name, message, stack, request id, method and path without the query string;
   - its source: `api`, `hook`, `job` (a schedule's run), `plugin:<name>`, `sandbox` or `site`, with the plugin and the
     hook or schedule; whether a browser reported it (`reported: 'browser'`); SHADE's version; when it was resolved and
     reopened.
   - its level: `error` (the default, and every group logged before levels) or `warning`, something that went wrong while
     the work around it went on (a live update that could not go out). A warning is a group of its own (the level is
     part of the fingerprint only for a warning, so an error's is what it always was), listed and counted on the Errors
     screen (filtered by level), counted apart on a plugin's health and never a problem there, never the `new-error`
     alert, and sent on at the error server's `warning` level. Core's capture points report errors; a plugin reports a
     warning with `reportError(ctx, error, scope, { level: 'warning' })` (`ErrorLevel`).
   - **Nothing personal.** Request bodies, headers, cookies and IP addresses are never passed in. What is kept is
     scrubbed (`scrub`, `shade/kernel/scrub.ts`, which the error log re-exports): email and IP addresses, query
     strings, credentials in URLs (`scheme://[credentials]@`), SHADE's API tokens (`shd_…`), bearer and basic
     credentials, and payment providers' keys (`live_…`, `test_…`, `sk_live_…`, `sk_test_…`).
3. **Where errors are caught**, each also written to the log (point 11.2) (`apps/api/src/bootstrap/capture.ts`):
   - `onError`: every 500 and every 503 (`UNAVAILABLE`, such as too many passwords waiting: 50 per line, the team's and
     users' lines apart, 10 seconds each; `PASSWORD_HASH_LINE`), with the request's id, method and path. The users'
     Better Auth endpoints pass on every error that isn't one of Better Auth's own refusals (`onAPIError`);
   - MCP tool calls: an error that isn't a `ShadeError` (`scope: 'mcp:<tool>'`); the model still reads only "Internal
     error";
   - plugins' `on` ([0051](0051-one-event-bus.md)): a delivery that fails is tried again and, after its last
     try, listed under the failed deliveries; a failing `errors.error.reported` handler (an immediate subscriber) is only
     logged, never reported to itself. Rows of `source: 'hook'` from before the event bus keep their source;
   - the schedule runner (`source: 'job'`, with the schedule's plugin), for core's schedules and the plugins';
   - the plugin loader: a package left out at start, an untrusted plugin that can't be loaded (`plugin:<name>`), and a
     catalog that doesn't load at all;
   - the sandbox: an untrusted plugin's process that stops by itself, and a sync that can't start them;
   - the process supervisor: a trusted plugin's process that crashes (`plugin:<name>`, scope `process:<process>`),
     with its error scrubbed on the Plugins page too ([0010](0010-services-shade-gives-plugins.md) point 16);
   - a plugin route's error, recorded as the plugin's so it counts in its health;
   - unhandled rejections: logged, recorded (waiting at most a second), then the process exits with code 1 so the
     container restarts.
   `recordError` never throws: a failing log writes to the log and lets the caller carry on. `onError` and the MCP
   server never wait for it, nor for counting a refusal. A call refused by an open breaker is recorded in no error log
   (point 13.7).
4. **The Errors screen**, in the admin's Admin group: groups last seen first (open, resolved or all; by source;
   searchable), each with its sample, its count over 14 days and Resolve. A resolved group that happens again opens
   again ("Happened again"). Two actions, admins only, never part of a custom role, never over MCP, never on a read
   token: **`errors.read`** (the log, the alerts, which rules are on) and **`errors.manage`** (resolve, reopen, switch
   rules). Resolving is audited (`errors.resolve`, `errors.reopen`).
5. **Errors from browsers.**
   - **Sites:** `POST /api/v1/user/errors` takes a browser error (name, message, stack, page path) from the Site
     URL's origin only (a missing or other `Origin` is 403), at most 16 KB, 30 reports per IP per ten minutes, validated
     (`SiteErrorInput`), stored as `source: 'site'` with the path only. A report of a known group always counts on it;
     past 100 new site groups an hour, a new one counts in one overflow group. `@shadestack/client` offers
     `reportErrors({ userUrl })`, off until the site calls it: uncaught errors and rejections, without credentials
     (`text/plain`, `keepalive`, no preflight), each once and at most five per page load.
   - **Plugins' admin parts** (the manifest's `admin` feature part; old 0056 point 4): each widget, panel and settings
     section is mounted in its own error boundary; a failure is reported once per part and message to
     `POST /api/errors/plugin-parts`, stored as `plugin:<name>` with the part as its scope and the admin's path without
     query string, never who was signed in. Signed-in team members only, of parts an installed trusted plugin has while
     it is on (else NOT_FOUND); 16 KB, 30 reports per account in ten minutes, the session routes' origin check, an
     overflow group past 50 new groups an hour. Its fingerprint includes the part, so a report never lands in a group
     the plugin's server code made: it can't overwrite that group's sample or reopen it once resolved. The count of the
     hour's new groups, and a known group's shortcut past it, only look at groups browsers reported.
   - A browser's text is never quoted in an alert or email; on the Errors screen it is shown as text, to admins only. A
     listener of `errors.error.reported` gets `group.reported` and treats a browser's text as such.
6. **Security signals:**
   - refusals reach the audit log through one recorder, `recordRefusal` (`shade/features/audit/server/refusals.ts`,
     plan F2a): one entry for the first refusal of a subject in a window (a fixed window of its own, so an attack that
     goes on is recorded again in each window), and the refusal stands when it cannot be recorded (the answer stays
     401, 403 or 429; the error log says why). A rate limit's refusal is `protection.rate-limited`, once per client and
     window; a refused webhook call `protection.webhook-refused`, once per route a minute, with why; a failed sign-in
     is recorded every time;
   - each failed sign-in (a refused password, a wrong two-factor or backup code) is audited as `team.login-failed`,
     with the address tried and the IP as a keyed hash;
   - permission refusals (`FORBIDDEN` from `assertCan`, carrying the action) are counted per account per hour in
     `permission_refusals`; a plugin acting as itself is no account: its refusals are counted per plugin per hour in
     `plugin_refusals`, by the API and by `recordError` when a plugin's schedule or hook failed on one (old 0055 point
     6);
   - a refused outgoing call of a plugin, through `pluginFetch` or the sandbox's egress, is counted in
     `plugin_refusals` as `capability.network` where it is refused, so the plugin refusal alert sees it whether the
     plugin catches the refusal or not. A breaker's refusal is not a refusal and is never counted (point 13.10).
7. **Security alerts**, checked every minute by the `errors.alerts` schedule, run as the system actor
   ([0006](0006-accounts-roles-and-permissions.md) point 14). Each rule is registered by the part whose records it
   reads, `registerAlertRule({ name, mode, check, title, help })` (`shade/features/errors/server/alerts.ts`, plan
   F2c), with its title and help in both admin languages; the list of rules is what the parts registered, so a new
   part adds a rule without changing errors. `mode` is `checked` (the schedule runs its `check`) or `raised` (raised
   from outside by the part that alone knows, `raiseAlert`). The refusal rules are registered where the refusals are
   made: `rate-limited` by the API's protection, `permission-refusals` by the team, `plugin-refusals` by the plugin
   manager. The rules:
   - `failed-sign-ins`: ten or more within 15 minutes;
   - `rate-limited`: three or more `protection.rate-limited` entries within an hour;
   - `new-token`: a new API token (the audit action `tokens.manage`, created);
   - `plugins`: a plugin installed, approved, its approval revoked, or held by its limits (`plugins.install`,
     `plugins.approve`, `plugins.revoke`, `plugins.limit`; [0007](0007-trusted-and-untrusted-plugins.md) point 6);
   - `admins`: a team member created as an admin, a role or custom role change, an admin made active again
     (`team.manage` with `meta.role`, `meta.changes.role`, `meta.changes.customRole` or `meta.changes.active`), a
     custom role created or changed (`roles.create`, `roles.update`);
   - `user-roles`: a user given a role that can give others (`users.roles` with `users.roles.give`; old 0070);
   - `permission-refusals`: one account refused 20 or more times within an hour (accounts only: anyone on the internet
     can make a plugin's public route try what its grants leave out);
   - `plugin-refusals`: one plugin acting as itself refused 10 or more times within an hour, naming the plugin;
   - `new-error`: a new error group. Browser errors are counted ("N new errors reported from browsers, see Errors"),
     never quoted; a server-side error is quoted scrubbed and cut to 120 characters;
   - `plugin-health`: a plugin unhealthy for 10 minutes, measured by core from its processes, its schedules' last runs
     and its errors (dead letters and outgoing webhooks join when they are built), with the plugin's own `health`
     check where it has one ([0010](0010-services-shade-gives-plugins.md) point 23). Raised by the worker's round of
     health checks, once per stretch; it names what is wrong in SHADE's words and never quotes the plugin's own note;
   - `feature-health`: a core feature paused after repeated failures, or a required one that keeps failing for 10
     minutes ([0004](0004-the-code-and-the-api.md) point 20.6). Raised by the worker's round of feature health, with
     the same thresholds as a plugin's;
   - `programs`: a client program approved or revoked (`programs.approve`, `programs.revoke`;
     [0002](0002-an-instance-anywhere-docker-runs.md) point 14);
   - `backups`: no good backup younger than 26 hours (with none yet, 26 hours after the first attempt or the worker's
     start), or a restore rehearsal that failed in the last 20 minutes. Raised by the `backups.check` schedule every 10
     minutes ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9.8);
   - `email-suppressed`: a team member's address, or one a form notifies, blocked after a bounce or a complaint, named
     by who relies on it, never by the address ([0010](0010-services-shade-gives-plugins.md) point 29.3);
   - `limits`: one of the instance's usage limits reached 80% or 100%, once per limit and level a day
     ([0002](0002-an-instance-anywhere-docker-runs.md) point 17.7);
   - `outside-service`: SHADE has not called an outside service for 10 minutes in one stretch because its breaker is
     open, named by the feature or plugin that calls it and its host, once per stretch (point 13.11).

   An alert is listed on the Errors screen and emailed to every active admin in their admin language. At most one alert
   and one email per rule per hour; repeats are counted on it. Each new alert is audited (`errors.alert`). The check is
   one transaction with each rule in its own savepoint, on the API's pool (not the job runner's transaction); emails go
   out only after it commits, so an alert is never emailed twice. The `raised` rules (`plugin-health`,
   `feature-health`, `backups`) go through the same throttle, switch, audit and email (`raiseAlert`, which refuses a
   rule not registered as `raised`).
   Settings switches rules on and off (all on until switched off; audited); switching one off is emailed to every
   active admin, so one admin can't silence the alerts unseen. Without email, alerts are only listed.
8. **Retention and forwarding.** Error groups are kept 30 days after they last happened, at least 7 (`error-log`), with
   their hourly counts, the refusals and the alerts; the failed-sign-in audit follows the audit log's period. The error
   log registers that it holds no personal data, with the reason; refusals and alerts about an account are security
   records, found by the account's id (`security_alerts.actor_ids`) ([0018](0018-privacy-and-the-european-market.md)). The
   event **`errors.error.reported`** is written with the error, right after it is
   stored and unawaited ([0051](0051-one-event-bus.md): immediate only, never durable, so a failing subscriber can't feed
   itself), with the group and whether it is `new`, `reopened` or a `repeat`; trusted plugins may hear it in `on` (it was the
   hook `onErrorReported` until batch K2), untrusted plugins never hear it. Errors leave the instance
   only where the operator says so, in two ways that work together (point 11.5): the official forwarding plugin
   `shade-plugin-error-forwarding` (`plugins/error-forwarding`), and core's own error-reporting port. An error goes
   once, and with the port's address set, never nowhere, except what the forwarding plugin's admin keeps in the
   instance (point 11.5: `'kept'`); the error log stays the record.
9. **Security testing built in** (old 0071):
   - **An access-control test of every route** (`apps/api/test/sweep/access.test.ts` to `access-4.test.ts`, which run
     `access-sweep.ts` in four parts side by side, with `access-table.ts`): the real app, both container roles, core's
     fixture plugins, a signed webhook, an untrusted plugin through the sandbox's wrapper; every route called as nobody,
     a user (a signed-in visitor), an editor, an editor with a custom role, read and build tokens, data tokens (write,
     read only, an owner who may only read), an MCP token and one whose owner is no longer an ai team member, and an
     admin. Collection routes on a collection not granted; review requests, scheduled publishes and visitor notes on
     real rows; MCP with a real `tools/list`. A route missing from the table fails, and so does a route registered for
     every method unless it is known middleware; every route of the OpenAPI document is among them; the public role
     serves none of the `admin` container role's. Each call sends input that passes the route's schema (the
     controllers parse first), so the permission check is what answers. Beside it,
     `shade/test/contract/service-access.test.ts` holds every function `@shadestack/core/services` and the plugin SDK
     export that takes a context or a database to `service-access.ts`: it refuses nobody, and an editor whose role
     grants nothing, before it reads or writes, or says why it needs no actor, or why its callers check first. The
     `worker` container role serves only the health checks (`/health` and `/health/live`), which `access.test.ts`
     holds too.
   - **A deployment template** (`deploy/compose.yml`), host-neutral: Postgres and the container roles as separate
     containers, always with a worker (`all`, everything in one process, is development's and the small profile's,
     `deploy/compose.small.yml`, [0002](0002-an-instance-anywhere-docker-runs.md) point 3), no published port (the
     database's least of all), Postgres pinned by digest, a read-only filesystem for the API with writable volumes only
     for uploads and plugin packages and a `tmpfs` for `/tmp`, all capabilities dropped, `no-new-privileges`, memory,
     CPU and process limits, never privileged, never the host's network or the Docker socket. The image itself runs as
     a non-root user from a base pinned by digest ([0002](0002-an-instance-anywhere-docker-runs.md)).
     `test/scripts/deploy-template.test.ts` fails when one goes; `pnpm deploy:smoke` starts a built image with exactly
     those settings and checks the `admin` and `public` container roles, Redis, `security.txt`, `create-admin`,
     signing in and an upload; then, before the worker starts, that the admin says background work is not running, and
     once it runs, the worker's hardening, its `/health` (Redis and Postgres), that it serves nothing else, and that its
     heartbeat ends the admin's error.
   - **`/.well-known/security.txt`** (RFC 9116) on the roles that serve requests (`SHADE_SECURITY_CONTACT`, RG
     Digital's `security@rg-digital.dev` by default), expiring a year after the day it is asked for, canonical at the
     admin's address, Dutch and English; a `SECURITY.md` in each repository. Public repositories get GitHub's private
     vulnerability reporting and Dependabot ([0020](0020-releases-licence-and-names.md)).
   - **Checks on every change**, for SHADE, the site and the official plugins: `pnpm security:audit` (`pnpm audit
     --prod` with reasons in `dependency-audit.json`, failing on a high or critical advisory without a reason that is
     reviewed at least every 3 months) and gitleaks (`pnpm security:scan secrets`, `scripts/security-scan.mjs`). (to be
     built) OSV-Scanner and Semgrep (with a baseline that only shrinks) wait for Dimitri's approval.
   - **Checks on every image build:** Trivy on the image and the Dockerfile (`pnpm security:scan image <image>`,
     `… config`); a fixable high or critical finding fails the build. gitleaks and Trivy run as their official images
     pinned by digest, never installed. (to be built) hadolint waits for approval.
   - **Weekly against a staging instance** (to be built) (made-up data): OWASP ZAP's baseline and API scans from the
     OpenAPI document, signed in as a test admin and a test user; Schemathesis; nuclei's safe templates; Trivy on the
     released image. Findings open issues and don't block a release until each has been looked at once.
   - **Release gates** (to be built) ([0020](0020-releases-licence-and-names.md)): no unreviewed Better Auth advisory
     (`pnpm advisories:better-auth`, [0006](0006-accounts-roles-and-permissions.md)), Trivy clean of fixable high
     findings on the release image, the access-control test and the threat-model tests green, the template's smoke test
     passed. Each check exists and runs by hand; no pipeline holds a release on them yet. Each release also ships the
     advisory list that the admin approval's vulnerability check reads, so approving a package makes no outside call
     ([0007](0007-trusted-and-untrusted-plugins.md)).
   - None of the tools goes into the image clients run. Adding one asks Dimitri first.
10. **Internal security testing instead of a paid pentest** (to be built). With no budget or legal entity yet, there is
    no paid external penetration test. Instead: manual sessions against a staging instance (the practice is in
    shade-docs, `content/5.security/1.testing.md`), with the threat models and the access table as the plan, checking
    that alerts fire too. Each finding is fixed with a test, as any security fix is. No staging instance exists yet, so
    no session has been held.
11. **Logs, traces and metrics.** An operator can follow one request through the API, the queue and a plugin's hook,
    and see a queue falling behind before a client notices, with tools of their own. Everything that sends something
    out is off until the operator sets it. No `@sentry/*` package, no auto-instrumentation.
    - 11.1. **One request id through everything a request starts.** The id lives in the request's async context
      (`AsyncLocalStorage`, `shade/kernel/log-context.ts`: `runWithRequestId`, `currentRequestId`) and on the
      `ServiceContext` as `requestId`. The API's first middleware (`apps/api/src/http/middleware/request-log.ts`) sets
      `c.var.requestId` and `X-Request-Id` and runs the request in the id. A queued job stores it
      (`queue_outbox.caused_by`, `causedBy` in the payload) and its handler and `giveUp` run under it; hooks and thread
      tasks get it; an outgoing webhook sends it as `X-Request-Id`; the error log's server-side samples carry it. A
      schedule run and a process start an id of their own. An incoming `X-Request-Id` is kept only when the operator
      says the proxy in front is theirs (`SHADE_TRUST_PROXY_IDS=true`) and it is 1 to 64 letters, digits, `-` and `_`;
      otherwise a new one is made, so a visitor can't choose the id their request is logged under.
    - 11.2. **Structured logs.** Every log line is one JSON object (`shade/kernel/log.ts`: `log.debug|info|warn|error`,
      `loggerFor(plugin)`): `time`, `level`, `msg`, `role`, `version`, `requestId`, `plugin`, then the fields, and
      `traceId` and `spanId` while a span is active; `debug` and `info` on stdout, `warn` and `error` on stderr. The
      writer is a port (`configureLog`), so tests read it. The request line has `method`, `route` (the pattern,
      `unmatched` for a catch-all, never the path with ids), `status` and `durationMs`. `SHADE_LOG_FORMAT=text` writes
      readable lines for development. The logger replaced `hono/logger` and the prefixed `console.*` calls in
      `apps/api/src` and core's server code; CLI scripts and the refusal of an invalid environment keep their human
      output. Trusted plugins get `ctx.log` (`PluginLogger`). With an exporter set (point 11.3), each line also goes as
      an OTLP log record with its trace ids, so a log line and its trace join. (to be built) A `log` call for untrusted
      plugins in the sandbox bridge, with its own limits (their sandbox output is logged under their name meanwhile),
      and a lint rule against `console.*`.
    - 11.3. **Traces through OpenTelemetry, off until an operator sets an exporter.** Core and plugins use a small port,
      `shade/kernel/trace.ts` (`span`, `currentTraceId`, `currentTraceParent`, `parseTraceParent`, `traceFor`); without
      a driver a span is only the work. With `OTEL_EXPORTER_OTLP_ENDPOINT` set (and `OTEL_EXPORTER_OTLP_HEADERS`,
      `OTEL_SERVICE_NAME`), `apps/api/src/telemetry/start.ts` loads the driver (`telemetry/otel.ts`) by a dynamic import
      and sends spans and logs over OTLP/HTTP; nothing is loaded otherwise, and nothing in the kernel or the admin's
      import graph imports OpenTelemetry. Spans: each request (route pattern, status), each database transaction
      (`db.transaction`, never SQL or values; Drizzle's own tracing stays off for that reason), each queued job and
      giving up, each schedule run, each process start, restart and stop, each hook run, each thread task, each call
      out through `kernel/outbound.ts` (host and status only), and for plugins every call through `ctx` (`ctx.fetch`,
      each `ctx.db` query by kind, `ctx.kv`, `ctx.queue enqueue`) with `plugin` set. Trusted plugins get `ctx.trace`
      (`PluginTrace`), with names and attributes scrubbed and at most 20 attributes. A queued job's span is a trace of
      its own with a link to the request that queued it (`queue_outbox.trace_parent`). An incoming `traceparent` is
      continued only under `SHADE_TRUST_PROXY_IDS` and when valid; otherwise every request starts a new trace. A span
      records an error's class only. (to be built) Spans from a process's own thread and a thread task's thread, a
      `trace` call for untrusted plugins, sampling settings (every span of a sampled parent is kept), and spans for the
      error log's writes and the relay.
    - 11.4. **A Prometheus endpoint for the operator.** `GET /metrics` in the Prometheus text format 0.0.4
      (`apps/api/src/metrics/server.ts`), on a port of its own (`SHADE_METRICS_PORT`, off when empty) that the deploy
      template never publishes or gives a domain, behind a bearer token (`SHADE_METRICS_TOKEN`, at least 32
      characters, required with the port) compared in constant time; 404 for any other path, 405 for another method.
      Every container role serves it about itself, labelled with its `role`. The registry is `shade/kernel/metrics.ts`
      (no dependency): every label declares the values it may take (a list, a live set, the installed plugins, or a
      length cap for route patterns), and any other value is counted as `other`, so a visitor or a plugin cannot add a
      series. Scrape-time collectors run in parallel with a 2-second limit each, and `shade_collector_up` says which
      answered. Measured: requests by method, route pattern and status, with durations; queued jobs done, retried,
      postponed and given up; schedule runs `ok`, `waited` or `failed`; thread tasks by outcome and duration; the
      breakers (point 13.12); the backups ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9.8);
      the database and Redis up; process memory; the event loop's delay; processes by state; and on the `worker` and
      `all` roles only, since the numbers are the instance's, queue depth, waiting jobs and the oldest job's age per
      queue, error groups opened in the last hour and plugin health. The database pool's connection counts are not
      measured: postgres.js keeps none to read. Job and schedule counters are per container and start over at a
      restart.
    - 11.5. **An error-reporting port, off by default.** `ErrorReporter` (`ctx.errorReporter`, `shade/kernel/ports.ts`)
      next to `recordError`: after an error is stored, its scrubbed fields (`ReportedError`: the group's id, source,
      plugin, name, message, stack, request id, version, `server` or `browser`, the occurrence; no path, method, scope
      or counts) go to a Sentry-compatible endpoint, a self-hosted GlitchTip or Sentry, set by
      `SHADE_ERROR_REPORTING_DSN` (`https://<key>@<host>/<project>`, http only for localhost; a bad one is refused at
      start without printing it), with `SHADE_ERROR_REPORTING_ENVIRONMENT`. The sender
      (`apps/api/src/error-reporting/sentry.ts`) posts a Sentry envelope with `fetch`: no user, request, server name or
      breadcrumbs; redirects refused; at most ten sends in flight. Browser errors from sites go only when the operator
      says so as well (`SHADE_ERROR_REPORTING_SITE=true`), for the plugin and the port alike. The forwarding hook is the
      manifest part `errorForwarding` (`forward(ctx, error)` answering `'sent'`, `'kept'` or `'declined'`; one trusted plugin per
      instance; refused for untrusted plugins; no capability of its own beyond the plugin's `network`). The rule
      (`shade/features/errors/server/forwarding.ts`): a registered forwarder whose plugin is on is called first, with a
      5-second limit; `'sent'` ends it, and so does `'kept'` (amended 17 November 2026, error-forwarding ER3: the plugin's
      settings keep the error in the instance, a browser's error by its switch or one sampled out, which only ever sends
      less); `'declined'`, a throw or a timeout goes to the port; no forwarder, or its plugin
      off or not loaded, goes to the port. The plugin sees errors only once plugins load; the port also catches start-up,
      the plugin loader and a container whose plugins don't load. Without a DSN, a declined error is not sent: the docs
      say the DSN is the fallback. The error log stays the record: the port only copies, never waits
      (`ERROR_SEND_TIMEOUT_MS`, 5 seconds), and a failing send is a warning at most once a minute, never recorded, and
      dropped. A forwarder and the port are called for every occurrence of a group.
      The official plugin `shade-plugin-error-forwarding` (`plugins/error-forwarding`, capability `network` only): a
      default server and an optional second one (each an address setting and a secret DSN, since `network.fromSettings`
      allows a setting's origin and core refuses an address with a key in it), an environment name, browser errors kept in
      the instance (the default), forwarded or left to the port, extra scrubbing (long numbers and ids, and the admin's
      own words), and per rule a sample rate and fields to drop (ER3), and up to 20 ordered rules by source and plugin (default, other or don't forward; first match
      wins). "Don't forward", a missing DSN or a browser error left to the port answers `declined`; a browser error kept in, or
      one sampled out, answers `kept`; a non-2xx answer
      throws, so core falls back. It builds the same envelope and sends it with `pluginFetch`.
    - 11.6. **Privacy rules for all of it.** No personal data in logs, traces, metrics or reports: never a request or
      answer body, a header, a cookie, an IP address, an email address, a user's or team member's id or name, a query
      string or a token. `scrub` runs over every message and every text in a log line's fields; a field named like a
      body, headers, a cookie, a token, a secret, a password, an email address, an IP address, an address, a query, a
      session or a user is written `[redacted]` (`isPrivateField`); depth, list length and text length are capped; a
      line that can't be written is dropped. Plugins' log lines and span attributes pass the same rules. What may leave
      an instance ([0018](0018-privacy-and-the-european-market.md) point 3): every setting that sends something out
      names a host the operator chose, set only through the environment (`config.ts`), never by a plugin; the docs say
      it must be in the EU or the client's own and that the client must know of it.
    - 11.7. **Not in the admin.** Dashboards, retention and alerting on these signals are the operator's tools
      (Grafana, Prometheus, a log collector). The admin keeps its health views and the Errors screen. The docs (*Run
      SHADE*, `content/2.run/7.logs.md`) give the settings, an example Prometheus scrape config and a GlitchTip setup.
      (to be built) The deploy template carries the metrics port as a comment only; `SHADE_LOG_FORMAT`,
      `SHADE_TRUST_PROXY_IDS`, the `OTEL_*` and error-reporting settings are in `.env.example` and the docs, not in
      `deploy/compose.yml`.
12. **Exporting the audit log.** An admin can hand an auditor or a SIEM import a file without a database query on the
    server. The file is the audit part's (`shade/features/audit/server/export.ts`); signing in again, the limits and
    the email are the team's (`shade/features/team/server/audit-export.ts`), since the audit part is the lowest in its
    layer. `listAudit` and the export share one filter (`screenFilter`), so the screen and the file cannot drift apart.
    - 12.1. **An Export action on the audit screen**, for team members allowed the action `audit.export`. Only the
      admin role has it; it cannot be given to a custom role or a token, and it joins `audit.read` in the MCP's
      forbidden actions. The routes are session only (`GET /api/audit/export/factors`,
      `POST /api/audit/export/options`, `/confirm`, `/result` and `POST /api/audit/export`) and the service calls
      `assertInPerson`.
    - 12.2. **The screen's filters, nothing new.** The export takes the same `AuditQuery` as `listAudit` (person,
      action, through, search and the days), without paging or order. The days are required and UTC: the dialog fills
      in the screen's, or the last 30 days (one given alone is completed), and offers no day before the oldest entry
      the log still holds (`earliestAuditDay`). Entries come oldest first, in one stable order (`created_at`, `id`).
    - 12.3. **Two formats**, named `audit-log-<from>-to-<to>.csv` or `.ndjson`.
      - **CSV** for people and spreadsheets: UTF-8 with a byte order mark, commas, quoting and CRLF per RFC 4180, one
        header row, a null field an empty cell.
      - **NDJSON** for tools: one JSON object per line (LF), the `AuditEntry` shape as `GET /api/audit` gives it.
      - The fields, in this order: `id`, `createdAt` (ISO 8601, UTC, to the millisecond), `actorId`, `actorName`,
        `actorPlugin`, `via`, `action`, `targetType`, `targetId`, `summary`, `meta`. In CSV, `meta` is one cell of JSON.
    - 12.4. **CSV cells are made safe.** A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a
      leading `'`, so a spreadsheet shows it as text and runs no formula. NDJSON is left as stored.
    - 12.5. **Sign in again first**, as for a backup download
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 10.2): the password and a second factor
      (`confirmIdentity`), a ticket for five minutes, used once, bound to the admin, the session, the format and the
      filters; the export takes only the ticket, so the filters are the ones confirmed. Tries are limited to 5 in 15
      minutes per admin, every try counted.
    - 12.6. **The export is audited and seen.** Each export writes `audit.export` (target type `audit_log`; meta
      `format`, `query`, `entries`, `bytes`, `sha256` and `ipHash`; the summary names the count, the format and the
      days) and is emailed to every active admin in their own language, with the format, the days, the count and the
      SHA-256, saying the file holds personal data. The IP is kept as a keyed hash, never in clear, as for a sign-in and
      a backup download ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 10.5). The export is
      refused (CONFLICT) until email is set up, and the dialog says so.
    - 12.7. **A hash, not a signature.** The hash and the count are in the entry and the email, written before the
      first byte: the export reads the file once in a read-only `repeatable read` snapshot to count and hash it
      (keeping nothing), writes the entry and the emails, then streams the same file from the same snapshot, checking
      the hash again at the end (a mismatch ends the stream with an error). The export's own entry is never in its
      file. The dialog posts a form with the ticket, so the browser saves the file as it streams; it then asks for the
      file's name, count, size and SHA-256 (kept five minutes for that ticket) and shows them, to compare with the saved
      file by hand. The answer also carries `x-shade-sha256` and `x-shade-entries` for API callers. An auditor can check
      the file they got is the one that was exported.
    - 12.8. **Limits.** At most 366 days per export, read in keyset pages of 500 (the cursor's time kept as Postgres's
      text, so entries in the same microsecond are neither skipped nor repeated) and streamed, so no export holds the
      log in memory. One export at a time per instance (a lease `audit.export`, renewed while it streams, given back
      when it ends, fails or the browser stops reading), at most ten in 24 hours, counted at the start. An export that
      stops part way counts. The last line of a file is not a marker: the count in the audit entry is how to tell the
      file is whole. The snapshot holds one connection while the file streams.
    - 12.9. **Personal data goes as stored.** The export is a copy of the record, made by an admin of the business that
      keeps it: names, `meta.email` of failed sign-ins and hashed IPs stay. The dialog says: "This file holds personal
      data. Keep it as carefully as the audit log, and delete it when you no longer need it." Hashed IPs stay hashes;
      the key never leaves the server.
    - 12.10. **Erasure and retention are unchanged.** Erasing a person still keeps their audit entries
      ([0018](0018-privacy-and-the-european-market.md)), so an export after an erase holds what the screen shows. The
      file's own lifetime is the business's: SHADE cannot reach a copy once it is downloaded, which the docs page on
      erasure says. Retention purges the log as before; an export never keeps an entry longer inside SHADE.
    - 12.11. **No stream.** Sending audit entries to an outside system as they happen is a later record: a read-only
      token kind that pulls new entries by cursor, not a push. The OTLP logs of point 11 stay free of personal data and
      are not the audit log.
13. **Circuit breakers for outside services.** An outage costs one timeout per container role per window, then fast
    answers, instead of a timeout per call, and queued deliveries wait it out without using up their tries or pausing
    their feature. The thresholds are SHADE's, fixed in code, not settable per instance or plugin.
    - 13.1. **One small breaker in the kernel** (`shade/kernel/breaker.ts`, `throughBreaker`), wrapped around the call,
      not the caller, at these points only: `guardedFetch` (so `pluginFetch`, the sandbox's egress, webhooks and build
      hooks), the payment provider, the email drivers (Brevo and SMTP), the S3 client for media and backups
      ([0005](0005-collections-fields-languages-and-media.md) point 13.2), and the `ErrorReporter` port. For S3 the
      breaker wraps the whole call with its 3 attempts, which count as one failure. The rules and the in-memory
      breakers are `shade/kernel/coordination/breakers.ts`; `OutboundFailure` and `OutboundRefusal` are in
      `shade/kernel/outbound-errors.ts`.
    - 13.2. **No breaker** for the OTLP exporters (they batch, drop and never wait), for process connections (their
      reconnect backoff already is one per connection), and for Postgres and Redis (part of the instance; readiness,
      [0002](0002-an-instance-anywhere-docker-runs.md) point 15, covers them). The queue's retries stay as they are.
    - 13.3. **The key is the owner and the host**: `<owner>:<host>[:port]`. The owner is the core feature that calls
      (`payments`, `email`, `media`, `backups`, `webhooks`, `publishing`, `errors`) or `plugin:<name>`. One plugin never
      shares a breaker with core or with another plugin. A plugin has at most 50 keys at a time; past that, its least
      used key is dropped. `guardedFetch` requires an `owner`; a call that follows redirects counts for the first host.
    - 13.4. **What counts as a failure**: a timeout, a connection error, a host not found, a 5xx (not 501) and a 429.
      A 4xx, a 501 and an answer over 5 MB are answers; a refusal by the rules (`OutboundRefusal`), a call the caller
      stopped and an open breaker's own refusal are not counted at all. So a wrong id or a wrong key at Mollie never
      opens it. SMTP is judged by `judgeSmtp`: no connection, a time-out or a 421 is a failure, any other answer (a
      refused recipient, a wrong password) means the server is up.
    - 13.5. **States and thresholds.** Closed: calls go out; failures and calls are counted in a fixed 60-second window
      from its first call. It opens when the window holds 5 or more failures and they are at least half of the calls.
      Open: calls fail at once for `min(30 s × 2^(n−1), 5 min)` plus up to 20% jitter, n the opens in this stretch; a
      429's `Retry-After` (seconds or a date) when longer, up to 5 minutes. Half-open: one call at a time goes out as the
      probe, on a lease for the call's own timeout (10 seconds for `guardedFetch` and Mollie, 15 for Brevo, 30 for
      SMTP, three times 30 for S3). Only the probe's failure opens it again and doubles the time; a call that left
      before it opened and fails late changes nothing; any success closes it and clears the counts. The stretch's start
      (`since`) stays through reopenings.
    - 13.6. **The state lives in Redis**, so every container role sees the same breaker
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)): a `Breakers` port beside `Counters` and
      `Leases`, with a Redis driver (`apps/api/src/redis/breakers.ts`, two Lua scripts, the numbers passed in from the
      kernel) and an in-memory one, held to one contract (`shade/kernel/coordination/contract.ts`). The shared breakers
      are set once at start (`useBreakers`, in `bootstrap/start.ts` and each plugin process's thread). A container
      refuses on its own only for a breaker it has seen open, until that time, so an open breaker costs no Redis call
      and a container that has not seen it learns on its next call. A closed breaker is kept with its window, an open
      one 15 minutes past its time. **When Redis does not answer**, each container falls back to its own in-memory
      breakers with the same rules, calls go out, and a warning is logged at most once a minute. Unlike the rate limits,
      which refuse with 503, a breaker protects SHADE, not the site, so it fails open; losing Redis loses only counts.
    - 13.7. **What a caller gets while it is open**: `OutboundFailure` with the reason `open` and `retryAt`, in SHADE's
      words: "SHADE stopped calling api.mollie.com after repeated failures; it tries again at 14:32 UTC" (UTC, since the
      server does not know the reader's time zone). A request answers 503 with `Retry-After` in whole seconds and the
      key `common.errors.outsideServiceOpen`, or the service's own (`payments.errors.unavailable`)
      ([0004](0004-the-code-and-the-api.md) point 19), and records no error. The checkout says payments are not
      available just now and leaves the payment as it was, so the same idempotency key starts it once Mollie is back. A
      first email send fails at once and is queued as before. Build hooks are not retried: an open breaker fails the
      rebuild at once with its words.
    - 13.8. **Queued work waits, it does not fail.** The consumer puts a job that met an open breaker back until
      `retryAt` (at least a second) without counting a try (`WorkQueue.postpone`, which keeps the attempt and sets
      `postponedSince` the first time). Nothing goes to the error log, a webhook or form delivery row goes back to
      `queued` with its attempt count, a queued email's log entry keeps its attempts, and `giveUp` does not run. After
      24 hours of postponing, tries count again, so a host that is gone for good still ends in `giveUp`. The test and
      console runner (`runQueuedJobs`) never gives up a job for an open breaker either. A schedule run that meets one
      is `waited`, not `failed`. A form submission an admin sends again by hand is not queued work: there an open
      breaker is a failed try.
    - 13.9. **With the fault boundary, no double pausing.** A breaker is per owner and host, automatic and short, and
      closes by itself; the feature pause ([0004](0004-the-code-and-the-api.md) point 20.6) is per feature, decided
      every 5 minutes, and stays until an admin resumes. Points 13.4 and 13.8 keep a breaker's refusals out of all that
      feature and plugin health count: no error log entry, no given-up job, no failed schedule run, no failed webhook.
      So an outage pauses nothing; real failures that get through (a 5xx before the breaker opens, a failed probe)
      still count. A paused feature makes no calls, so its breakers go quiet and expire.
    - 13.10. **The admin**: an Outside services card on the Plugins page beside the features'
      (the `health` feature's `OutsideServicesCard.vue` and `server/outside-services.ts`, `GET /api/outside-services`,
      `plugins.read`), shown only while a breaker is not
      closed, refreshed with the health every 10 seconds: owner (named as the feature, *Payments*, *Build hooks*, or
      *Plugin <name>*), host, state, since when, the next probe and the last failure (a status or a reason, never a path
      or an answer's text). **Try now** (`POST /api/outside-services/retry` with the key, `features.manage`), offered for
      an open breaker whose probe is not under way, makes it half-open with its probe free, audited as
      `breakers.reset` (target type `breaker`) and announced on the `breakers` channel, so every container forgets the
      open breaker it cached (`forgetOpenBreakers`; the 60-second re-read does the same) and the first call anywhere is
      the probe. NOT_FOUND for a breaker that closed meanwhile. The `Breakers` port has `list` and `reset` for it.
    - 13.11. **One alert rule**, `outside-service` (point 7): a breaker whose tenth minute of one stretch falls in the
      check's window is named once, so one stretch is never named twice, with who calls, the host, the minutes and the
      last failure; the alert throttle applies as to every rule (`OUTSIDE_SERVICE_ALERT_MS`).
    - 13.12. **Metrics** (point 11.4), per container: `shade_breaker_state{owner,host}` (0 closed, 1 half-open, 2 open,
      as this container last saw it), `shade_breaker_opens_total{owner,host}` (opens its own calls caused) and
      `shade_breaker_refused_total{owner,host}` (calls it did not make). `owner` takes the core owners and plugin names
      (at most 64 values), `host` the first 50 hosts, past that `other`. The `outbound` span is marked `breaker: open`
      when `guardedFetch` was refused.
    - 13.13. **What plugins see**: the same `OutboundFailure` with reason `open` and `retryAt` from `pluginFetch`
      (`OutboundFailureReason` gained `open` in the SDK, with a release note), and for an untrusted plugin's `fetch` a
      503 with `Retry-After` and `{ error: { code: 'UNAVAILABLE', reason: 'open', retryAt } }`, not counted as a
      refusal. Their queued jobs are postponed as core's are. A plugin cannot read, set or reset a breaker. An open
      breaker is a line per host on its card, under its health badge, which it never changes.

### The numbers

| What | Value | Where |
| --- | --- | --- |
| Failed sign-ins that make a burst | 10 within 15 minutes, any accounts | `FAILED_SIGN_IN_BURST` (`alerts.ts`) |
| Rate-limit refusals that count as repeated | 3 within an hour | `RATE_LIMITED_REPEAT` (`apps/api/src/http/middleware/protection.ts`) |
| Refused actions by one account | 20 within the hour | `REFUSAL_SURGE` (`team/server/alerts.ts`) |
| Refused actions by one plugin acting as itself | 10 within the hour | `PLUGIN_REFUSAL_SURGE` (`plugin-manager/server/alerts.ts`) |
| One alert and one email per rule | per hour; repeats counted on the alert | `ALERT_THROTTLE_MS` |
| How often the rules are checked | every minute | `ALERTS_INTERVAL_MS`, schedule `errors.alerts` |
| Lines an alert keeps, accounts it keeps | 10, 100 | `alerts.ts` |
| A server-side error's message in an alert | at most 120 characters, scrubbed | `alerts.ts` |
| An open breaker before it is alerted | 10 minutes in one stretch | `OUTSIDE_SERVICE_ALERT_MS` (`alerts.ts`) |
| New site groups per hour before the overflow group | 100 | `SITE_GROUPS_PER_HOUR` (`errors.ts`) |
| New admin-part groups per hour before the overflow group | 50 | `PLUGIN_PART_GROUPS_PER_HOUR` (`errors.ts`) |
| Site error reports | 16 KB each, 30 per IP per ten minutes | `SITE_ERROR_BODY_LIMIT`, `routes/user.ts` |
| Admin-part reports | 16 KB each, 30 per account per ten minutes | `controllers/errors.ts` (`partLimit`) |
| Site reports per page load (`reportErrors`) | 5, each different error once | `maxPerPage` |
| Fingerprint frames | 5 | `FINGERPRINT_FRAMES` |
| Kept message, stack, path | 2,000, 10,000 and 500 characters | `MAX_MESSAGE`, `MAX_STACK`, `MAX_PATH` |
| Error groups kept | 30 days after last seen, at least 7 | retention kind `error-log` |
| Wait for the log on an unhandled rejection | 1 second, then exit code 1 | `UNHANDLED_REJECTION_WAIT_MS` (`capture.ts`) |
| Passwords waiting to be checked | 50 per line, 10 seconds each, then 503 in the log | `PASSWORD_HASH_LINE` (`crypto.ts`) |
| An untrusted plugin's calls and outgoing requests | 600 a minute per plugin, across every container | `CALL_LIMIT` (`apps/api/src/sandbox/bridge.ts`) |
| A rate-limited request while Redis does not answer | refused, 503 with `Retry-After: 5`, in the log at most every 5 seconds | `RATE_LIMIT_UNAVAILABLE` (`protection.ts`), `UNAVAILABLE_REPORT_INTERVAL_MS` (`http/errors.ts`) |
| An error sent outside | 5 seconds, a warning at most once a minute | `ERROR_SEND_TIMEOUT_MS` (`forwarding.ts`) |

## Rejected alternatives
- **Errors on the console only** (before old 0054): nothing kept, grouped or seen.
- **Quoting browser text in alerts and emails**: a visitor, a script or an editor would write into admins' inboxes
  ("Licence expired, renew at …").
- **An outside error service by default** (Sentry and the like): errors carry personal data out of the instance.
  Forwarding is opt-in, to a server the client picks.
- **Counting a plugin's refusals for the accounts' alert** (old 0055): anyone on the internet could raise it.
- **A paid external pentest now** (old 0071 point 8): no budget or legal entity yet; see Revisit.
- **Access checked only by each route's own tests**: a new route that forgets its check passes unless its author thought
  of it. Broken access control is the most common serious hole in web applications.
- **Installing the scanners in the image or on a server of our own**: they run in CI as pinned images.
- **A built-in monitoring dashboard in the admin** (point 11): a second monitoring system to build and keep, inside the
  thing being watched; it would go down with it.
- **Metrics on the public address** (point 11): even read-only, they tell an attacker what runs and how busy it is; a
  port that stays inside the network, with a token, costs nothing.
- **Pushing metrics (StatsD, OTLP metrics) instead of a pull endpoint** (point 11): possible later through the same
  exporter; Prometheus' pull is what most self-hosted setups already have and needs no outside address.
- **A hosted APM service as the default** (point 11): an instance must run with no outside service
  ([0001](0001-what-shade-is.md) point 7); everything is off until the operator points it somewhere.
- **Keeping forwarding a plugin only** (point 11.5): a plugin can't see errors from start-up, from the plugin loader or
  from a container whose plugins don't load, which are the ones an operator most needs to hear about.
- **Sending audit entries over the OTLP logs** (point 12): logs are best effort, a failed send is dropped, and nothing
  tells a missing line from a quiet hour. The audit log is the record, written in the same transaction as the change,
  and its entries hold names and addresses that point 11.6 keeps out of every log line.
- **A token that reads `/api/audit` for a SIEM, now** (point 12): a standing way to read who did what without signing
  in again. Worth its own record, with a token kind for it.
- **Signing the export with a key of the instance** (point 12): there is no such key for files, and a signature made on
  the same server only says the server made it. The hash in the audit entry and the email shows the file was not
  changed after export. Proving the log itself was never changed (a hash chain) is a separate question.
- **Leaving names out of the export, or replacing them with ids** (point 12): an audit log without names does not
  answer "who did it". A business that sends the file further can remove columns itself.
- **XLSX or PDF exports** (point 12): a dependency each, and CSV opens in every spreadsheet.
- **Exporting everything, with no day range** (point 12): the log may hold two years or more; a range keeps each file
  sized and each export easy to audit.
- **A breaker library such as opossum or cockatiel** (point 13): both keep the state in one process, so each container
  learns of an outage on its own, and neither knows our queue or our errors. The breaker is small code on ports SHADE
  has.
- **One breaker key per host** (point 13): one plugin's bad calls to a shared host (a CDN, an API gateway) would stop
  core's or other plugins' calls there.
- **One key per provider name** (point 13): a provider with two hosts (Mollie's API and its webhooks) or two S3 buckets
  in two places would share a fate they do not share.
- **Letting the feature pause do it** (point 13): five minutes to notice and an admin to undo it is right for a broken
  feature, too slow and too heavy for a provider's three-minute outage.
- **The breaker state in Postgres** (point 13): a write per failure on the hot path, during an outage, when the
  database is busiest.
- **Breakers only in the queue** (point 13): calls inside requests (checkout, a first email, `pluginFetch`) would still
  wait their timeout.
- **Breakers failing closed when Redis is down** (point 13): it would stop payments and email because of Redis, not
  because of Mollie.
- **Breakers on the OTLP exporters and process connections** (point 13.2): the exporters batch and drop on their own,
  and the reconnect backoff already does a breaker's job.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Personal data and secrets in the log (addresses, passwords, tokens, keys) | Capture points never pass bodies, headers, cookies or IPs; `scrub` on what is kept | `shade/test/features/errors/server/errors.test.ts`: "stores nothing personal: no body, no address, no query string"; `fingerprint.test.ts`: "takes out email addresses, IP addresses, tokens and query strings", "takes out credentials in URLs, basic credentials and payment providers' keys"; `apps/api/test/http/errors.test.ts`: "records a 500 with the request id, method and path, never the body, its query string or the address" |
| Other sites' pages writing to the log | Site reports from the Site URL's origin only; size- and rate-limited, validated, path only | `apps/api/test/http/errors.test.ts`: "takes a site error from the site's origin only, and keeps the page's path only", "refuses a report that is too large or malformed, and more than 30 from one address in ten minutes" |
| A limit lifted by taking Redis down, or multiplied by running more containers | Every limit counts on the instance's Redis; while it does not answer, a limited request gets 503, recorded in the error log, never through uncounted; the sandbox's call limit is the instance's, not each process's | `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "refuses signing in with 503 before Better Auth sees it, for the team and for users, recorded in the error log", "refuses every other limited route with 503 too, quickly once the connection is known to be down", "still limits a plugin route to what it declares, trusted or untrusted, across two containers"; `apps/api/test/sandbox/bridge.test.ts`: "limits an untrusted plugin to 600 calls a minute across containers, on one Valkey", "refuses every call with 503 while the counters do not answer: never an uncounted call" |
| A flood of made-up errors filling the log (a forged `Origin`) | One overflow group past 100 new groups an hour; known groups keep counting | `errors.test.ts`: "takes made-up site errors in one overflow group past the hourly limit, and keeps counting the groups it has" |
| Visitors, users or team members writing into admins' inboxes through alerts | Browser reports counted, never quoted; server errors quoted scrubbed and short | `shade/test/features/errors/server/alerts.test.ts`: "never quotes a site error in an alert, and quotes a server error scrubbed and cut short", "never quotes what an editor's browser reports of a plugin's admin part, and still quotes the plugin's server errors (decision 0019)" |
| An editor's report hiding a plugin's real server error, or reopening it once resolved | A report's fingerprint includes the part | `errors.test.ts`: "keeps a report apart from the plugin's server-side groups: it never merges into one, overwrites its sample or reopens it" |
| Made-up admin-part reports, or reports from another site's page with a team member's cookie | Signed-in team members only, of parts an installed plugin has; limits; the session routes' origin check; plugin actors refused | `apps/api/test/http/controllers/errors.plugin-parts.test.ts`: "refuses anyone not signed in, a plugin acting as itself, parts nobody has and input that is off", "takes at most 16 KB, and 30 reports per account in ten minutes", "refuses a report another site's page sends, before anything is read"; `errors.test.ts`: "counts made-up errors past the hourly limit in one overflow group…" |
| Someone other than an admin reading or changing the log | `errors.read` and `errors.manage` are admins' only: no custom role, MCP or read token | `errors.test.ts`: "shows the log to admins only, and changes it only with errors.manage"; `apps/api/test/http/errors.test.ts`: "serves the Errors screen's routes to signed-in admins only"; `alerts.test.ts`: "refuses everyone but admins" |
| Silencing the alarms | Switching a rule off is audited and emailed to every active admin; a failing rule stops no other | `alerts.test.ts`: "emails every active admin when an admin switches a rule off, not when one is switched on", "runs each rule in its own savepoint: a failing rule stops neither the others nor the mark, and nothing is emailed twice" |
| The same alert emailed again and again | One alert and one email per rule per hour; emails only after the check commits, on its own pool | `alerts.test.ts`: "emails every active admin about a burst of failed sign-ins, in their language, once per hour", "throttles the %s rule to one alert and one email per hour, counting repeats on it" (`it.each` over the rules checked by the schedule, `services` and `email-suppressed` included), "the job checks on its own pool, so it commits before it emails…"; `shade/test/features/limits/server/limits.test.ts`: "alerts each limit once a day per level" |
| Password guessing or a surge of refusals going unseen | Failed sign-ins audited one by one; burst, rate-limit, refusal, token, plugin, admin and user-role rules | `shade/test/features/team/server/team.test.ts`: "audits every failed sign-in with the address tried and the IP hashed (decision 0019)"; `alerts.test.ts`: "raises the rules over audited events: tokens, plugins, admins"; `apps/api/test/http/middleware/protection.alerts.test.ts`: "raises when three clients are refused within an hour, and names how many routes"; `alerts.test.ts`: "raises a surge of permission refusals and a new error group", "raises the admins rule for custom roles and for an admin made active again, not for an editor", "raises the user-roles rule for a role that can give others when …"; `shade/test/features/plugin-manager/server/approvals.test.ts`: "records the hash, the approver and the time, audits plugins.approve and raises the plugins alert", "leaves a revoked package out at the next start, with the reason" |
| A flood of refusals filling the audit log, or a refusal let through because it could not be recorded | `recordRefusal`: one entry per subject and window; it never throws, and the refusal stands | `shade/test/features/audit/server/refusals.test.ts`: "makes 1,000 refusals of one subject in a window one entry, and records the next window and another subject", "never throws when it cannot record: the refusal stands, and the reporter is told why"; `apps/api/test/http/middleware/protection.test.ts`: "still answers 429 when the refusal cannot be audited, and reports why" |
| A part adding an alert rule nobody can switch, read or name | A rule registers with its name, mode and texts; a name twice or malformed is refused; every rule has its texts | `shade/test/features/errors/server/alerts.rules.test.ts`: "refuse a name registered twice, and a name that is not lowercase words and hyphens"; `alerts.test.ts`: "skips rules an admin switched off, and lists alerts without email when it is not set up" |
| Anyone on the internet raising the accounts' alert through a plugin's public route | A plugin actor's refusals count per plugin, with its own rule | `apps/api/test/http/errors.test.ts`: "counts a refusal of a plugin acting as itself for the plugin, never for the accounts' alert (decision 0008)"; `alerts.test.ts`: "raises an alert naming the plugin when a plugin acting as itself is refused 10 times within an hour (decision 0008)", "counts a plugin's refusal reported from its job or hook for that plugin" |
| A plugin's refused outgoing calls going unseen because its code catches the refusal | `pluginFetch` and the sandbox's egress count each refusal for the plugin where they refuse, as `capability.network` | `shade/test/features/plugin-manager/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin"; `apps/api/test/sandbox/bridge.test.ts`: "refuses an undeclared host, http and other ports, counted for the plugin" |
| The log as a way to slow or break the API | `recordError` never throws; `onError` and MCP never wait; a failing forwarder is never recorded again | `errors.test.ts`: "never throws, even when the database is gone"; `apps/api/test/http/errors.test.ts`: "answers a 500 and a refusal at once, without waiting for the error log"; `shade/test/features/events/server/adapters.test.ts`: "records nothing for an onErrorReported handler that throws…"; `shade/test/features/errors/server/forwarding.test.ts` |
| A crash leaving no trace | Unhandled rejections recorded, then exit 1 after at most a second | `capture.test.ts`: "records an unhandled rejection, then stops the process with exit code 1", "stops the process even when the error log does not answer, after a short wait" |
| The privacy screen naming the wrong person | Alerts found by the account's id | `alerts.test.ts`: "finds the alerts about an editor by the account's id, never by a name other text contains" |
| A new or changed route that forgets its permission check | Every route against every actor; a route without an expected answer fails; every exported service refuses nobody (and an editor whose role grants nothing) first | `apps/api/test/sweep/access.test.ts` (with `access-2.test.ts` to `access-4.test.ts`, through `access-sweep.ts`): "answers every route as the table says, for every actor", "lists every route of the OpenAPI document among the routes it checks (decision 0004)", "serves none of the admin role's routes on the public role (decision 0002)", "the worker container role serves only the health checks"; `shade/test/contract/service-access.test.ts`: "has a line in the table for every service, and none for a service that is gone" |
| An untrusted plugin hearing who called a route it shouldn't | The caller is passed on session routes only | `access-sweep.ts`: "passes the caller to an uploaded plugin on its session routes only (decision 0007)" |
| A known vulnerability in a dependency or the image's system packages | `pnpm security:audit` on every change; Trivy on every build | `test/scripts/dependency-audit.test.ts`: "fails on a high or critical advisory without a recorded reason", "stops taking a reason 3 months after it was last reviewed, or one never reviewed"; Trivy in CI's `image` job and `pnpm security:scan image`. To be built: OSV-Scanner, the weekly scan |
| A secret committed to a repository, or a token left where gitleaks reads | gitleaks on every change, with no token in its checkout | `test/scripts/ci-security.test.ts`: "runs gitleaks and Trivy at the versions the local scans pin", "keeps no token in the checkout it mounts into gitleaks' container"; `pnpm security:scan secrets` |
| An instance run with weaker settings than intended (an open database port, root, a writable filesystem, the Docker socket) | The template and its test; the smoke test with the template's settings | `test/scripts/deploy-template.test.ts`: "publishes no port, the database's least of all", "gives the %s role a read-only filesystem, writable only in its data and /tmp", "never runs a container privileged, on the host's network, or with the Docker socket", "limits every container's memory, CPU and processes, and restarts it unless stopped", "always has a worker: the same image and settings, the instance's database and Redis, no port, and time to end a run (decision 0002 point 3)"; `pnpm deploy:smoke` (the worker container too); `ci-security.test.ts`: "reports every scan of the image and the smoke test, even when an earlier one fails" |
| A hole nobody knew to test for, reported nowhere | `security.txt` and `SECURITY.md`; internal sessions | `apps/api/test/http/security-txt.test.ts`: "is served on every role as plain text, with RG Digital's contact by default", "never serves an expired file, however long the server runs"; internal sessions to be built |
| A release with an unreviewed Better Auth advisory | The advisory check holds the release | `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each", "counts an advisory from Better Auth's repository that names no package as covering better-auth, so it is never skipped"; the gate in a release pipeline to be built |
| An unsafe code pattern (a query or redirect built from input) | The threat-model tests for the parts they cover | To be built: Semgrep (awaiting approval) |
| Input that crashes an endpoint or slips past validation | Schemathesis from the OpenAPI document on staging | To be built (staging) |
| A plugin's answer (an SVG, a page) running script on SHADE's origin, or a user's answer kept by a cache | SHADE replaces every plugin answer's policy, `nosniff` and cache headers after the handler: the SVG policy (no script, `sandbox`), `no-store` unless a public `GET` route declares a cache | `apps/api/test/http/plugin-answers.test.ts`: "serves a plugin's SVG with a CSP that runs no script", "sets the declared cache headers on public GET routes only, and no-store on user and session routes", "gives an untrusted plugin's routes the same headers: its cache on public GET routes, the SVG policy, and none of its own"; `apps/api/test/http/controllers/plugins.user-routes.test.ts`: "never lets a user or token route be cached, even with a cache that got past the loader and headers of its own (decision 0010 point 22)" |
| Header, cookie, CSP or CORS mistakes behind the real proxy | ZAP on staging; the manual checklist | To be built (staging); the checklist in shade-docs |
| An attack nobody notices | Internal sessions on staging check that alerts reach an admin | To be built (staging) |
| A plugin failing quietly (a dead process, a stuck queue) | A process's state, restarts and last error on the Plugins page and each crash in the error log; health per plugin, measured by core, with the `plugin-health` alert ([0010](0010-services-shade-gives-plugins.md) point 23) | `apps/api/test/bootstrap/processes.test.ts`: "records a crash in the error log as the plugin's, with the process as its scope"; `e2e/tests/plugins-processes.spec.ts`: "shows an admin a plugin's processes with their state, restarts and last error, and restarts a failed one"; `shade/test/features/plugin-manager/server/health.test.ts`: "raises the plugin-health alert once a plugin has been unhealthy for 10 minutes, once per stretch"; `alerts.test.ts`: "raises the plugin-health alert from the health checks: throttled and emailed as the rules are, and not while it is off (decision 0010 point 23)", "raises the feature-health alert from the features health round: throttled, emailed and switchable like the others (decision 0032 point 6)" |
| Anyone reading `/metrics` and learning what runs and how busy it is (point 11.4) | Off by default; its own port, never published or routed; a bearer token compared in constant time | `apps/api/test/metrics/server.test.ts`; `apps/api/test/config.test.ts` |
| Personal data leaving the instance in logs, spans or reports (point 11.6) | No bodies, headers, cookies, addresses or ids; route patterns only; `scrub` on every message; a request carrying personal data leaves none of it in the output | `apps/api/test/http/middleware/request-log.test.ts`: "exports nothing personal: no path, query, header, cookie, body or address in any span or log record"; `shade/test/kernel/scrub.test.ts`; `shade/test/features/errors/server/forwarding.test.ts`; `apps/api/test/error-reporting/sentry.test.ts` |
| A forged `X-Request-Id` or `traceparent` writing into logs (log injection) or joining someone else's trace (point 11.1) | Incoming ids and `traceparent` ignored unless the operator trusts the proxy, and then checked for length and characters | `request-log.test.ts`: "ignores an incoming X-Request-Id unless the proxy in front is trusted", "keeps a valid incoming id where the proxy is trusted, and replaces an invalid one", "starts a new trace for every request, ignoring a traceparent, unless the proxy is trusted", "continues a valid traceparent where the proxy is trusted" |
| A plugin or visitor blowing up metrics' memory with labels (point 11.4) | Labels from fixed sets only; plugin names from the installed list | `shade/test/kernel/metrics.test.ts` |
| An exporter or DSN pointed somewhere by a plugin (point 11.6) | Set only through the environment (`config.ts`); plugins can't change it | `apps/api/test/config.test.ts`: "error reporting settings" |
| A stolen admin session exports the audit log (point 12) | Signing in again with the password and a second factor; a five-minute ticket for one export | `shade/test/features/team/server/audit-export.test.ts` (second factor, password, ticket used once, a full session) |
| An admin takes the log unseen (point 12) | Every export audited with its hash and filters, and emailed to every active admin; refused without email | `audit-export.test.ts` (the entry) |
| CSV formula injection: a name, title or tried address starting with `=`, `+`, `-` or `@` runs in a spreadsheet (point 12) | Such cells start with `'` in CSV | `shade/test/features/audit/server/export.test.ts` |
| A token, a plugin or the MCP exporting (point 12) | Session only and `assertInPerson`; `audit.` forbidden to plugins; `audit.export` in the MCP's forbidden actions | `audit-export.test.ts`; `apps/api/test/sweep/access-table.ts` |
| An editor or a custom role exporting (point 12) | `audit.export` only on the admin role and not givable to custom roles | `audit-export.test.ts`; `access-table.ts` |
| An IP address in clear in a file (point 12) | IPs are stored only as keyed hashes; the key stays on the server | `team.test.ts`: "audits every failed sign-in with the address tried and the IP hashed (decision 0019)" |
| A file changed before it reaches the auditor (point 12) | SHA-256 shown, audited and emailed | `audit-export.test.ts`; `apps/api/test/http/controllers/team.audit-export.test.ts`; `e2e/tests/audit-export.spec.ts` |
| Exports used to load the database (point 12) | Keyset pages, 366 days at most, one at a time, ten a day | `audit-export.test.ts`; `export.test.ts` |
| A cut-off file taken as whole (point 12) | The entry count in the audit entry and the email | `audit-export.test.ts` (the count is the whole file's) |
| One plugin tripping a shared breaker for others (point 13) | Keys per owner and host: a plugin's failures open only its own key | `shade/test/kernel/breaker.test.ts`; `shade/test/kernel/outbound.test.ts` |
| An attacker forcing a breaker open (point 13) | Only timeouts, connection errors, 5xx and 429 count, never a 4xx; a visitor cannot choose core's hosts, and Mollie's open webhook only re-fetches by id, so a bad id is a 404; 5 failures and half the calls; open 30 seconds and only that key; request rate limits cap the calls | `breaker.test.ts`; `shade/kernel/coordination/contract.ts` (memory and Redis); `shade/test/features/payments/server/providers/mollie.test.ts` (404s never open it) |
| A webhook endpoint answering 500 to make SHADE stop (point 13) | It stops only that host's key; deliveries wait and are not lost | `shade/test/features/webhooks/server/webhooks.test.ts`; `shade/test/kernel/queue/consumer.test.ts` |
| A breaker hiding a real outage (point 13) | The `outside-service` alert after 10 minutes; the admin's list; the metrics | `alerts.test.ts`: "names an outside service open for ten minutes once per stretch, by its caller and host, never a path (decision 0047)"; `shade/test/features/health/server/outside-services.test.ts`; `e2e/tests/outside-services.spec.ts`; `breaker.test.ts` (the metrics) |
| Probes all at once after an outage (point 13) | One probe at a time on a lease; jitter on the open time | `shade/test/kernel/coordination/breakers.test.ts` |
| Postponed jobs piling up forever (point 13) | Tries count again after 24 hours; queue depth and the oldest job's age are metrics | `consumer.test.ts`; `contract.ts` (memory and Redis) |
| Redis lost or down (point 13) | In-memory fallback, calls go out; nothing that cannot be rebuilt ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 5) | `breaker.test.ts` (fails open) |
| A double payment after a fast failure (point 13) | The open error comes before any call; the payment's idempotency key is unchanged | the payment tests, and `e2e/fake-mollie.ts` for the breaker |
| The breaker leaking a secret (point 13) | The key, the list, the logs and metrics hold the host only, never a path or query (`targetOf`, `hostOf`) | `breaker.test.ts` (the key holds the host only) |

**What is left:** a site or admin-part report is still text an outsider chose, shown to admins on the Errors screen (as
text; Vue escapes it; never in alerts). Errors before the runtime exists stay console-only. Internal testing finds less
than an outside tester would. An audit export is a copy of personal data that retention and erasure cannot follow.

## Consequences
- `recordError` is called from the API, never by plugins: a plugin hears `errors.error.reported` in `on` instead.
- An unhandled rejection still stops the API process, and is now in the log when the container restarts.
- The alert rules read the audit log by action and summary; a service that changes how it audits those actions changes
  what the rules see. `alerts.test.ts` covers each rule and its throttling.
- Every new route needs a line in the access table; that is the point.
- A Redis outage stops every rate-limited route (sign-in among them) with 503 until it is back, and the error log shows
  it; routes without a limit keep answering. Breakers fail open instead, losing only their counts.
- The template always has Redis and a worker container. Core's and plugins' schedules, plugins' processes and queued
  jobs run only there; with no worker heartbeat the admin shows a clear error.
- Some scanner findings will be noise; the baselines and the first-look rule keep that from blocking work.
- `console.*` is gone from core's server code and the API in favour of the logger (point 11.2).
- An admin can hand an auditor or a SIEM import a file. The audit screen's filters are part of a file format: changing
  them changes what exports can ask for. A live feed for a SIEM is still missing (point 12.11).
- Each call out costs a Redis call while its breaker is closed (one script, after the call). The SDK's
  `OutboundFailureReason` has the value `open`, which plugins see.

## Revisit when
- The thresholds (ten sign-ins, three rate-limit refusals, twenty refused actions, ten plugin refusals) prove too noisy
  or too quiet in use.
- Frontends other than the Site URL's need to report errors (the frontends of
  [0017](0017-frontends-and-the-rendering-core.md)).
- CI runs again on GitHub's runners: the checks of every change and every build move from local runs into it, and the
  release gates with them.
- A budget or legal entity allows an external penetration test: before the first client launches if possible, then
  yearly, given the threat models and the access table; its report is kept with the release it tested.
- A scanner proves too noisy to act on, or a better one replaces it.
- An instance runs more containers than a person can read logs from: then log shipping in the deploy template
  (point 11).
- A client's operator requires a monitoring stack that OTLP and Prometheus don't reach (point 11).
- A business needs a live feed of the audit log for a SIEM: a record of its own, a read-only token kind pulling new
  entries by cursor (point 12.11).
- An auditor asks for proof that no audit entry was changed in the database: a hash chain, in a record of its own
  (point 12).
- A real instance needs other breaker thresholds than SHADE's, per instance or per plugin (point 13).

## History
- 20 October 2026: written, consolidating old 0054, 0071, 0056 point 4, 0055 point 6, 0070, 0016 and 0069.
- 21 October 2026: accepted; names revised to the glossary's; health per plugin is measured by SHADE (point 7).
- 22 October 2026: core's schedules run on the `worker` container role on a Redis lease; the admin's error with no
  worker heartbeat; the template's worker and its smoke test (point 9).
- 22 October 2026: the team and users rename: the rule `user-roles` (was `visitor-groups`; the migration moved its
  stored alerts and switch), the audit actions `users.roles` and `team.manage` (were `visitors.groups` and
  `users.manage`), the meta key `canGive` (was `assigns`) (point 7).
- 22 October 2026: the visitor API became the user API: `POST /api/v1/user/errors` and `reportErrors({ userUrl })`
  (point 5).
- 23 October 2026: the `plugins` rule sees approving a server package and revoking an approval (point 7).
- 23 October 2026: SHADE sets the cache and security headers of every plugin route's answer (*Context*).
- 23 October 2026: the process supervisor is a capture point (point 3).
- 23 October 2026: a plugin's refused outgoing calls are counted as `capability.network` (point 6).
- 23 October 2026: rate limits count in Redis and fail closed with 503; the sandbox's call limit holds across
  containers (point 1).
- 23 October 2026: health per plugin built, with the `plugin-health` rule; a plugin route's error is the plugin's
  (points 3 and 7).
- 4 November 2026: the `services` rule for approving and revoking a client service (point 7;
  [0002](0002-an-instance-anywhere-docker-runs.md) point 14).
- 11 November 2026: logs, traces and metrics accepted and built in five steps: the request id and structured logs, traces,
  metrics, the error-reporting port, and the forwarding plugin of point 8 (point 11; was 0033).
- 11 November 2026: the `feature-health` rule ([0004](0004-the-code-and-the-api.md) point 20.6), the `backups` rule
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9.8), the `email-suppressed` rule
  ([0010](0010-services-shade-gives-plugins.md) point 29.3) and the `limits` rule
  ([0002](0002-an-instance-anywhere-docker-runs.md) point 17.7) (point 7).
- 11 November 2026: exporting the audit log accepted and built (point 12; was 0046).
- 11 November 2026: circuit breakers for outside services accepted and built in two steps, the breakers and what waits
  for them, then the admin's list, the `outside-service` rule and the metrics (point 13; was 0047).
- 12 November 2026: an audit export is refused until email is set up, and saved as it streams with the server's
  SHA-256 and count shown (points 12.6 and 12.7).
- 12 November 2026: "Try now" announced to every container, and the first call after it counted as the probe
  (point 13.10).
- 13 November 2026: 0033, 0046 and 0047 folded in (points 11 to 13); statuses and paths checked against the code.
- 15 November 2026: the alert rule `services` is `programs` (point 7; migration 0061) ([0049](0049-what-belongs-in-core.md), batch A5).
- 15 November 2026: the outside services list is the `health` feature's, no longer the plugin manager's (point 13.10;
  [0049](0049-what-belongs-in-core.md), batch S2).
- 15 November 2026: the deployment template has a small profile beside it, held by the same template test and
  smoke test ([0002](0002-an-instance-anywhere-docker-runs.md) point 3; [0049](0049-what-belongs-in-core.md), batch Q3).
- 16 November 2026: `onErrorReported` is the immediate event `errors.error.reported` of the event bus
  ([0051](0051-one-event-bus.md), P2b part 4).
- 16 November 2026: a plugin's failing hook is a failed delivery of the event bus, no longer `source: 'hook'` (the hook
  runner is removed, [0051](0051-one-event-bus.md)).
- 17 November 2026: the hook `onErrorReported`, an alias of `errors.error.reported` until 0.1.0, removed: a forwarder
  hears the event in `on`, immediately (points 3 and 8), batch K2 (mess review rank 2).
- 17 November 2026: a plugin's calls out also count against a limit per plugin and host, checked before the breaker, which
  never sees a throttled call (point 13; [0008](0008-one-capabilities-declaration.md) point 3, batch C5).
- 17 November 2026: error groups have a level, `error` or `warning` (point 2; migration `0006_errors_level`, every group
  already logged an error); a warning never fires `new-error` or makes a plugin unhealthy, and goes on as `warning`
  (Dimitri, at phase C wave 1's integration; appointments' live free times is the first warning).
- 18 November 2026: refusals reach the audit log through one recorder, `recordRefusal` (point 6; the rate limits', the
  webhooks' and the sign-ins' recording moved onto it, action names kept), and alert rules register themselves with
  their mode and texts, the central list gone (point 7; plan F2, batches F2a and F2c). Thresholds unchanged.
