# 0019 — Errors, alerts and security testing

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates how SHADE notices problems and tests
its own security: old records 0054 (the error log and security alerts), old 0071 (security testing built in), old 0056
(point 4: browser reports of plugins' admin parts), old 0055 (point 6: plugin refusals counted per plugin), old 0070
(the visitor-groups alert rule), old 0016 (the password hash queue answering 503 into the log), old 0069 (the advisory
check as a release gate) and the platform plan's security rules for every step.

*Amended* in place on 21 October 2026, settled with Dimitri: health per plugin is measured by SHADE (*Context*,
point 7 and its threat row; [0010](0010-services-shade-gives-plugins.md) point 23).

*Amended* on 22 October 2026 (the worker container role pull request, plugin platform design §7.1 item 6): core's
schedules run on the `worker` container role on a Redis lease; with no worker heartbeat for two minutes the admin shows
"Background work is not running" on every screen and the error log gets an entry once an hour (*Context*); the worker
container role is held by the access test (it serves `/health` only); the deployment template has its worker, and the
smoke test starts the template without it, checks the admin's error, then starts the worker and checks that the error
ends (point 10, *Threat model*, *Consequences*).

*Amended* on 22 October 2026 (the team and users rename, naming pull requests 6 and 7, [0004](0004-the-code-and-the-api.md) point 18): the alert rule for a user given a role that can give others is `user-roles` (was `visitor-groups`; the migration moved its stored alerts and its switch), and the audit actions it and the admin rule read are `users.roles` and `team.manage` (were `visitors.groups` and `users.manage`), with the meta key `canGive` (was `assigns`).

*Amended* on 22 October 2026 (the user API pull request): the visitor API is now the user API (Dimitri, 22 October 2026, after the team and users rename): its paths are `/api/v1/user/*` (were `/api/v1/visitor/*`): the site's error endpoint is `POST /api/v1/user/errors`, and `reportErrors` takes `userUrl` (was `visitorUrl`). "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities` kinds (`visitorRoutes`…).

*Amended* on 23 October 2026 (the approval flow pull request, plugin platform design §7.1 item 11): the `plugins` rule
also sees an admin approving a server package nobody signed and revoking an approval (`plugins.approve`,
`plugins.revoke`; [0007](0007-trusted-and-untrusted-plugins.md) point 6), point 3's rule list and the threat model.

*Amended* on 23 October 2026 (the http cache headers and SVG policy pull request, plugin platform design §7.1 item 9): SHADE sets the cache and security headers of every plugin route's answer itself, for trusted and untrusted plugins alike (*Context*, *Threat model*; [0010](0010-services-shade-gives-plugins.md) point 22).

*Amended* on 23 October 2026 (the supervisor and process capability pull request, plugin platform design §7.1 item 10): the process supervisor is a capture point (a crashed process, `plugin:<name>`,
scope `process:<process>`; point 3); a process that keeps failing shows on the Plugins page, so the threat row on
plugins failing quietly names what is built and what waits for health per plugin; the consequence on the worker says
processes run only there.

*Amended* on 23 October 2026 (the `pluginFetch` pull request, plugin platform design §7.1 item 12): a refused
outgoing call of a plugin, through `pluginFetch` or the sandbox's egress, is counted in `plugin_refusals` as
`capability.network` where it is refused, so the plugin refusal alert sees it whether the plugin catches the refusal
or not (*Threat model*).

*Amended* on 23 October 2026 (the rate-limit counters pull request, plugin platform design §7.1 item 13): point 1's
rate limits count in Redis, on the counters port, shared by every container
([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 3), with the same limits, keys, 429 and
`Retry-After`, and the same `protection.rate-limited` audit the `rate-limited` rule reads. A limit fails closed: while
Redis does not answer, a limited request gets 503, which the error log records at most once every few seconds (point
2), and the sandbox bridge's call limit for untrusted plugins, which counted in each process's memory, now holds across
containers too (*The numbers*, *Threat model*).

*Amended* on 23 October 2026 (the plugin health pull request, plugin platform design §7.1 item 14): health per plugin
is built ([0010](0010-services-shade-gives-plugins.md) point 23), with the alert rule `plugin-health`: raised by the
worker's round of health checks when a plugin has been unhealthy for 10 minutes, once per stretch, through the same
throttle, switch, audit and email as the other rules; it names what is wrong in SHADE's words and never quotes the
plugin's own note (point 3). A plugin route's error is recorded as the plugin's, so it counts in its health. The threat
row on plugins failing quietly names the tests.

## Context
Errors used to be written to the console only; nothing was kept, grouped or reported. A client's software is SHADE, the
official plugins and a plugin of its own, and error tracking should stay SHADE's instead of each client's. A failed
sign-in and a permission refusal were not recorded one by one. Old 0054 built an error log and security alerts into
core.

Security is tested in SHADE's code: every record has a threat model whose rows name the tests that prove them,
architecture tests hold rules such as the layers and Better Auth's bounds, and the API has rate limits, origin checks,
webhook signatures and a strict Content-Security-Policy for the admin. The API's answers carry a policy that loads and runs nothing, and since 23 October 2026 SHADE sets the headers of every plugin route's answer itself: `Cache-Control` from the route (`no-store` unless a public `GET` route declares a cache), `nosniff`, and for an SVG a policy that runs no script and sandboxes it, whatever the plugin sent ([0010](0010-services-shade-gives-plugins.md) point 22). Old 0071 added what nothing checked: access
control as a whole, what SHADE is built from, a running instance, and the deployment's own settings.

What changed against the old records:
- Old 0071 point 8 (an external penetration test before the first client and yearly) is replaced: there is no budget or
  legal entity yet, so there is no paid pentest. Internal security testing takes its place (point 10 below).
- Old 0071's deployment template was written as "a compose file Coolify can use". It is host-neutral: a compose file any
  Docker host runs, Coolify among them ([0002](0002-an-instance-anywhere-docker-runs.md)). The staging instance is any
  instance with made-up data, not "the Coolify test instance".
- Old 0071's pipeline ran on RG Digital's runner (old 0046); releases now use GitHub's runners
  ([0020](0020-releases-licence-and-names.md)).
- Core's schedules (`errors.alerts`, `retention.purge`) ran on the `admin` container role with the single-runner lock.
  They run on the `worker` container role and a Redis lease since 22 October 2026, with no fallback to `admin`: the
  deployment template always has a worker, and with no worker heartbeat for two minutes the admin shows a clear error
  on every screen ("Background work is not running: no worker container answers"; never on `all`, which runs the work
  itself), and the error log gets it once an hour (source `api`, scope `background work`)
  ([0002](0002-an-instance-anywhere-docker-runs.md), [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
- Health per plugin with alerts joins the alert rules ([0010](0010-services-shade-gives-plugins.md) point 23). SHADE
  measures it from what it observes; a plugin does not report it. To be built.
- `@shadecms/client` is `@shadestack/client` (old 0074).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): **team
  members** (was editors) use the admin; a **user** is a visitor who signed in (was a visitor with an account); **user
  roles** (was visitor groups); **schedules** (was jobs) for timed work, "job" now only a queued job; **processes** (was
  supervised services); **capabilities** (was abilities, in the declaration); the admin's plugin places are a **feature
  part** of the manifest (was a slot); **container role** always in full. Where code still uses an old name (`source: 'job'`) it is renamed by the naming pull requests
  ([0004](0004-the-code-and-the-api.md) point 18).

## Decision
1. **Security rules for every step** (platform plan). A step that can't meet them waits:
   - deny by default: every capability a plugin has is declared in its manifest's `capabilities` and checked by core
     when it loads; anything not declared is refused ([0008](0008-one-capabilities-declaration.md));
   - consent covers it: a new capability appears on the install consent screen, and an update that asks for more asks
     again;
   - untrusted plugins get only what their declaration allows them ([0007](0007-trusted-and-untrusted-plugins.md));
   - the SDK is a contract, not a sandbox: a trusted plugin can do anything the process can, and the services make the
     honest path the easy one ([0009](0009-the-sdk-contract-and-where-plugins-appear.md));
   - every new route gets an input schema, a body limit, a rate limit (default or declared, counted on the counters
     port so it holds across containers, and refused with 503 while Redis does not answer), an audit entry where it
     changes something, CORS limited to the site's origin, and a line in the access table (point 7);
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
     hook or schedule;
     whether a browser reported it (`reported: 'browser'`); SHADE's version; when it was resolved and reopened.
   - **Nothing personal.** Request bodies, headers, cookies and IP addresses are never passed in. What is kept is
     scrubbed: email and IP addresses, query strings, credentials in URLs (`scheme://[credentials]@`), SHADE's API
     tokens (`shd_…`), bearer and basic credentials, and payment providers' keys (`live_…`, `test_…`,
     `sk_live_…`, `sk_test_…`).
3. **Where errors are caught**, each still logged to the console too (`apps/api/src/bootstrap/capture.ts`):
   - `onError`: every 500 and every 503 (`UNAVAILABLE`, such as too many passwords waiting: 50 per line, the team's and
     users' lines apart, 10 seconds each; `PASSWORD_HASH_LINE`), with the request's id, method and path. The users'
     Better Auth endpoints pass on every error that isn't one of Better Auth's own refusals (`onAPIError`);
   - MCP tool calls: an error that isn't a `ShadeError` (`scope: 'mcp:<tool>'`); the model still reads only "Internal
     error";
   - the hook runner (`source: 'hook'`); a failing `onErrorReported` handler is only logged, never reported to itself;
   - the schedule runner (`source: 'job'`, with the schedule's plugin), for core's schedules and the plugins';
   - the plugin loader: a package left out at start, an untrusted plugin that can't be loaded (`plugin:<name>`), and a
     catalog that doesn't load at all;
   - the sandbox: an untrusted plugin's process that stops by itself, and a sync that can't start them;
   - the process supervisor: a trusted plugin's process that crashes (`plugin:<name>`, scope `process:<process>`),
     with its error scrubbed on the Plugins page too ([0010](0010-services-shade-gives-plugins.md) point 16);
   - unhandled rejections: logged, recorded (waiting at most a second), then the process exits with code 1 so the
     container restarts.
   `recordError` never throws: a failing log writes to the console and lets the caller carry on. `onError` and the MCP
   server never wait for it, nor for counting a refusal.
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
   - A browser's text is never quoted in an alert or email; on the Errors screen it is shown as text, to admins only. An
     `onErrorReported` listener gets `group.reported` and treats a browser's text as such.
6. **Security signals:**
   - each failed sign-in (a refused password, a wrong two-factor or backup code) is audited as `team.login-failed`,
     with the address tried and the IP as a keyed hash;
   - permission refusals (`FORBIDDEN` from `assertCan`, carrying the action) are counted per account per hour in
     `permission_refusals`; a plugin acting as itself is no account: its refusals are counted per plugin per hour in
     `plugin_refusals`, by the API and by `recordError` when a plugin's schedule or hook failed on one (old 0055 point
     6).
7. **Security alerts**, checked every minute by the `errors.alerts` schedule (as the system):
   - `failed-sign-ins`: ten or more within 15 minutes;
   - `rate-limited`: three or more `protection.rate-limited` entries within an hour;
   - `new-token`: a new API token (the audit action `tokens.manage`, created);
   - `plugins`: a plugin installed, approved, its approval revoked, or held by its limits (`plugins.install`,
     `plugins.approve`, `plugins.revoke`, `plugins.limit`);
   - `admins`: a team member created as an admin, a role or custom role change, an admin made active again
     (`team.manage` with `meta.role`, `meta.changes.role`, `meta.changes.customRole` or `meta.changes.active`), a
     custom role created or changed (`roles.create`, `roles.update`);
   - `permission-refusals`: one account refused 20 or more times within an hour (accounts only: anyone on the internet
     can make a plugin's public route try what its grants leave out);
   - `plugin-refusals`: one plugin acting as itself refused 10 or more times within an hour, naming the plugin;
   - `user-roles`: a user given a role that can give others (`canGive`, was `assigns`; old 0070; the rule was
     `visitor-groups` until the users pull request, whose migration moved its stored alerts and switch);
   - `new-error`: a new error group. Browser errors are counted ("N new errors reported from browsers, see Errors"),
     never quoted; a server-side error is quoted scrubbed and cut to 120 characters;
   - `plugin-health`: a plugin unhealthy for 10 minutes, measured by core from its processes, its schedules' last runs
     and its errors (dead letters and outgoing webhooks join when they are built), with the plugin's own `health`
     check where it has one ([0010](0010-services-shade-gives-plugins.md) point 23). Raised by the worker's round of
     health checks, once per stretch; the plugin's own note is never quoted;
   - `feature-health`: a core feature paused after repeated failures, or a required one that keeps failing for 10
     minutes ([0032](0032-features-as-locked-boxes.md) point 6, built). Raised by the worker's round of feature health,
     with the same thresholds as a plugin's;
   - `limits`: one of the instance's usage limits reached 80% or 100% ([0002](0002-an-instance-anywhere-docker-runs.md) point 17.7), once per limit and
     level a day;
   - `outside-service`: SHADE has not called an outside service for 10 minutes in one stretch because its circuit
     breaker is open, named by the feature or plugin that calls it and its host, once per stretch (added by
     [0047](0047-circuit-breakers-for-outside-services.md) point 11, built).
   An alert is listed on the Errors screen and emailed to every active admin in their admin language. At most one alert
   and one email per rule per hour; repeats are counted on it. Each new alert is audited (`errors.alert`). The check is
   one transaction with each rule in its own savepoint, on the API's pool (not the job runner's transaction); emails go
   out only after it commits, so an alert is never emailed twice. Settings switches rules on and off (all on until
   switched off; audited); switching one off is emailed to every active admin, so one admin can't silence the alerts
   unseen. Without email, alerts are only listed.
8. **Retention and forwarding.** Error groups are kept 30 days after they last happened, at least 7 (`error-log`), with
   their hourly counts, the refusals and the alerts; the failed-sign-in audit follows the audit log's period. The error
   log registers that it holds no personal data, with the reason; refusals and alerts about an account are security
   records, found by the account's id (`security_alerts.actor_ids`) ([0018](0018-privacy-and-the-european-market.md)). A
   hook, **`onErrorReported`**, fires after an error is stored, unawaited, with the group and whether it is `new`,
   `reopened` or a `repeat`; trusted plugins may listen, untrusted plugins never hear it. The official forwarding plugin
   (`shade-plugin-error-forwarding`, to a self-hosted GlitchTip or Sentry, off by default, site errors only when the
   client says so) is built (11 November 2026, 0033 step e). *Amended* (11 November 2026, [0033](0033-logs-traces-and-metrics.md) point 5 and its
   answers): core also sends stored errors itself when `SHADE_ERROR_REPORTING_DSN` is set, and the forwarding plugin, when
   on, is tried first as the manifest part `errorForwarding`; both sides are built.
9. **Security testing built in** (old 0071):
   - **An access-control test of every route** (`apps/api/src/routes/access.test.ts` with `access-table.ts`): the real
     app, both container roles, core's fixture plugins, a signed webhook, an untrusted plugin through the sandbox's
     wrapper; every route called as nobody, a user (a signed-in visitor), an editor, an editor with a custom role, read
     and build tokens, data tokens (write, read only, an owner who may only read), an MCP token and one whose owner is
     no longer an ai team member, and an admin. Collection routes on a collection not granted; review requests,
     scheduled publishes and visitor notes on real rows;
     MCP with a real `tools/list`. A route missing from the table fails, and so does a route registered for every method
     unless it is known middleware; every route of the OpenAPI document is among them; the public role serves none of
     the `admin` container role's. Each call sends input that passes the route's schema (the controllers parse first),
     so the permission check is what answers. Beside it, `shade/exports/service-access.test.ts` holds every function
     `@shadestack/core/services` and the plugin SDK export that takes a context or a database to `service-access.ts`: it
     refuses nobody, and an editor whose role grants nothing, before it reads or writes, or says why it needs no actor,
     or why its callers check first. The `worker` container role serves `/health` only, which the same test file
     holds (`access.test.ts`: "the worker container role serves only /health").
   - **A deployment template** (`deploy/compose.yml`), host-neutral: Postgres and the container roles as separate
     containers, always with a worker (`all`, everything in one process, is for development), no
     published port (the database's least of all), Postgres pinned by digest, a read-only filesystem for the API with
     writable volumes only for uploads and plugin packages and a `tmpfs` for `/tmp`, all capabilities dropped,
     `no-new-privileges`, memory, CPU and process limits, never privileged, never the host's network or the Docker
     socket. The image itself runs as a non-root user from a base pinned by digest
     ([0002](0002-an-instance-anywhere-docker-runs.md)). `test/scripts/deploy-template.test.ts` fails when one goes;
     `pnpm deploy:smoke` starts a built image with exactly those settings and checks the `admin` and `public`
     container roles, Redis, `security.txt`, `create-admin`, signing in and an upload; then, before the worker starts,
     that the admin says background work is not running, and once it runs, the worker's hardening, its `/health`
     (Redis and Postgres), that it serves nothing else, and that its heartbeat ends the admin's error.
   - **`/.well-known/security.txt`** (RFC 9116) on every role (`SHADE_SECURITY_CONTACT`, RG Digital's
     `security@rg-digital.dev` by default), expiring a year after the day it is asked for, canonical at the admin's address,
     Dutch and English; a `SECURITY.md` in each repository. Public repositories get GitHub's private vulnerability
     reporting and Dependabot ([0020](0020-releases-licence-and-names.md)).
   - **Checks on every change**, for SHADE, the site and the official plugins: `pnpm security:audit` (`pnpm audit
     --prod` with reasons in `dependency-audit.json`, failing on a high or critical advisory without a reason that is
     reviewed at least every 3 months) and gitleaks (`pnpm security:scan secrets`). OSV-Scanner and Semgrep (with a
     baseline that only shrinks) wait for Dimitri's approval.
   - **Checks on every image build:** Trivy on the image and the Dockerfile (`pnpm security:scan image <image>`,
     `… config`); a fixable high or critical finding fails the build. hadolint waits for approval. gitleaks and Trivy
     run as their official images pinned by digest, never installed.
   - **Weekly against a staging instance** (made-up data): OWASP ZAP's baseline and API scans from the OpenAPI document,
     signed in as a test admin and a test visitor; Schemathesis; nuclei's safe templates; Trivy on the released image.
     Findings open issues and don't block a release until each has been looked at once. To be built.
   - **Release gates** ([0020](0020-releases-licence-and-names.md)): no unreviewed Better Auth advisory (`pnpm
     advisories:better-auth`, [0006](0006-accounts-roles-and-permissions.md)), Trivy clean of fixable high findings on
     the release image, the access-control test and the threat-model tests green, the template's smoke test passed.
     Each release also ships the advisory list that the admin approval's vulnerability check reads, so approving a
     package makes no outside call ([0007](0007-trusted-and-untrusted-plugins.md)). Manual release steps until the
     pipeline on GitHub's runners exists.
   - None of the tools goes into the image clients run. Adding one asks Dimitri first.
10. **Internal security testing instead of a paid pentest.** With no budget or legal entity yet, there is no paid
    external penetration test. Instead: manual sessions against a staging instance (the practice is in shade-docs,
    section *Security*), with the threat models and the access table as the plan, checking that alerts fire too. Each
    finding is fixed with a test, as any security fix is.

### The numbers

| What | Value | Where |
| --- | --- | --- |
| Failed sign-ins that make a burst | 10 within 15 minutes, any accounts | `FAILED_SIGN_IN_BURST` (`alerts.ts`) |
| Rate-limit refusals that count as repeated | 3 within an hour | `RATE_LIMITED_REPEAT` |
| Refused actions by one account | 20 within the hour | `REFUSAL_SURGE` |
| Refused actions by one plugin acting as itself | 10 within the hour | `PLUGIN_REFUSAL_SURGE` |
| One alert and one email per rule | per hour; repeats counted on the alert | `ALERT_THROTTLE_MS` |
| How often the rules are checked | every minute | `ALERTS_INTERVAL_MS`, schedule `errors.alerts` |
| Lines an alert keeps, accounts it keeps | 10, 100 | `alerts.ts` |
| A server-side error's message in an alert | at most 120 characters, scrubbed | `alerts.ts` |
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
| An untrusted plugin's calls and outgoing requests | 600 a minute per plugin, across every container (in each process's memory until 23 October 2026) | `CALL_LIMIT` (`apps/api/src/sandbox/bridge.ts`) |
| A rate-limited request while Redis does not answer | refused, 503 with `Retry-After: 5`, in the log at most every 5 seconds | `RATE_LIMIT_UNAVAILABLE` (`protection.ts`), `UNAVAILABLE_REPORT_INTERVAL_MS` (`http/errors.ts`) |

## Rejected alternatives
- **Errors on the console only** (before old 0054): nothing kept, grouped or seen.
- **Quoting browser text in alerts and emails**: a visitor, a script or an editor would write into admins' inboxes
  ("Licence expired, renew at …").
- **An outside error service by default** (Sentry and the like): errors carry personal data out of the instance.
  Forwarding is an opt-in plugin to a server the client picks.
- **Counting a plugin's refusals for the accounts' alert** (old 0055): anyone on the internet could raise it.
- **A paid external pentest now** (old 0071 point 8): no budget or legal entity yet; see Revisit.
- **Access checked only by each route's own tests**: a new route that forgets its check passes unless its author thought
  of it. Broken access control is the most common serious hole in web applications.
- **Installing the scanners in the image or on a server of our own**: they run in CI as pinned images.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Personal data and secrets in the log (addresses, passwords, tokens, keys) | Capture points never pass bodies, headers, cookies or IPs; `scrub` on what is kept | `shade/test/features/errors/server/errors.test.ts`: "stores nothing personal: no body, no address, no query string"; `fingerprint.test.ts`: "takes out email addresses, IP addresses, tokens and query strings", "takes out credentials in URLs, basic credentials and payment providers' keys"; `apps/api/test/http/errors.test.ts`: "records a 500 with the request id, method and path, never the body, its query string or the address" |
| Other sites' pages writing to the log | Site reports from the Site URL's origin only; size- and rate-limited, validated, path only | `apps/api/test/http/errors.test.ts`: "takes a site error from the site's origin only, and keeps the page's path only", "refuses a report that is too large or malformed, and more than 30 from one address in ten minutes" |
| A limit lifted by taking Redis down, or multiplied by running more containers | Every limit counts on the instance's Redis; while it does not answer, a limited request gets 503, recorded in the error log, never through uncounted; the sandbox's call limit is the instance's, not each process's | `apps/api/src/routes/rate-limits.test.ts`: "refuses signing in with 503 before Better Auth sees it, for the team and for users, recorded in the error log", "refuses every other limited route with 503 too, quickly once the connection is known to be down", "still limits a plugin route to what it declares, trusted or untrusted, across two containers"; `apps/api/test/sandbox/bridge.test.ts`: "limits an untrusted plugin to 600 calls a minute across containers, on one Valkey", "refuses every call with 503 while the counters do not answer: never an uncounted call" |
| A flood of made-up errors filling the log (a forged `Origin`) | One overflow group past 100 new groups an hour; known groups keep counting | `errors.test.ts`: "takes made-up site errors in one overflow group past the hourly limit, and keeps counting the groups it has" |
| Visitors, users or team members writing into admins' inboxes through alerts | Browser reports counted, never quoted; server errors quoted scrubbed and short | `shade/test/features/errors/server/alerts.test.ts`: "never quotes a site error in an alert, and quotes a server error scrubbed and cut short", "never quotes what an editor's browser reports of a plugin's admin part, and still quotes the plugin's server errors (decision 0019)" |
| An editor's report hiding a plugin's real server error, or reopening it once resolved | A report's fingerprint includes the part | `errors.test.ts`: "keeps a report apart from the plugin's server-side groups: it never merges into one, overwrites its sample or reopens it" |
| Made-up admin-part reports, or reports from another site's page with a team member's cookie | Signed-in team members only, of parts an installed plugin has; limits; the session routes' origin check; plugin actors refused | `apps/api/src/http/controllers/plugin-part-errors.test.ts`: "refuses anyone not signed in, a plugin acting as itself, parts nobody has and input that is off", "takes at most 16 KB, and 30 reports per account in ten minutes", "refuses a report another site's page sends, before anything is read"; `errors.test.ts`: "counts made-up errors past the hourly limit in one overflow group…" |
| Someone other than an admin reading or changing the log | `errors.read` and `errors.manage` are admins' only: no custom role, MCP or read token | `errors.test.ts`: "shows the log to admins only, and changes it only with errors.manage"; `apps/api/test/http/errors.test.ts`: "serves the Errors screen's routes to signed-in admins only"; `alerts.test.ts`: "refuses everyone but admins" |
| Silencing the alarms | Switching a rule off is audited and emailed to every active admin; a failing rule stops no other | `alerts.test.ts`: "emails every active admin when an admin switches a rule off, not when one is switched on", "runs each rule in its own savepoint: a failing rule stops neither the others nor the mark, and nothing is emailed twice" |
| The same alert emailed again and again | One alert and one email per rule per hour; emails only after the check commits, on its own pool | `alerts.test.ts`: "emails every active admin about a burst of failed sign-ins, in their language, once per hour", "throttles the %s rule to one alert and one email per hour, counting repeats on it" (`it.each` over `ALERT_RULES`, `plugin-refusals` included), "the job checks on its own pool, so it commits before it emails…" |
| Password guessing or a surge of refusals going unseen | Failed sign-ins audited one by one; burst, rate-limit, refusal, token, plugin, admin and user-role (`user-roles`) rules | `shade/test/features/team/server/team.test.ts`: "audits every failed sign-in with the address tried and the IP hashed (decision 0019)"; `alerts.test.ts`: "raises the rules over audited events: rate limits, tokens, plugins, admins", `shade/test/features/plugin-manager/server/approvals.test.ts`: "records the hash, the approver and the time, audits plugins.approve and raises the plugins alert", "leaves a revoked package out at the next start, with the reason", "raises a surge of permission refusals and a new error group", "raises the admins rule for custom roles and for an admin made active again, not for an editor", "raises the user-roles rule for a role that can give others when …" |
| Anyone on the internet raising the accounts' alert through a plugin's public route | A plugin actor's refusals count per plugin, with its own rule | `apps/api/test/http/errors.test.ts`: "counts a refusal of a plugin acting as itself for the plugin, never for the accounts' alert (decision 0008)"; `alerts.test.ts`: "raises an alert naming the plugin when a plugin acting as itself is refused 10 times within an hour (decision 0008)", "counts a plugin's refusal reported from its job or hook for that plugin" |
| A plugin's refused outgoing calls going unseen because its code catches the refusal | `pluginFetch` and the sandbox's egress count each refusal for the plugin where they refuse, as `capability.network` | `shade/test/features/plugin-manager/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin"; `apps/api/test/sandbox/bridge.test.ts`: "refuses an undeclared host, http and other ports, counted for the plugin" |
| The log as a way to slow or break the API | `recordError` never throws; `onError` and MCP never wait; a failing forwarder is never recorded again | `errors.test.ts`: "never throws, even when the database is gone"; `apps/api/test/http/errors.test.ts`: "answers a 500 and a refusal at once, without waiting for the error log"; `apps/api/test/bootstrap/capture.test.ts`: "records nothing for an onErrorReported handler that throws…" |
| A crash leaving no trace | Unhandled rejections recorded, then exit 1 after at most a second | `capture.test.ts`: "records an unhandled rejection, then stops the process with exit code 1", "stops the process even when the error log does not answer, after a short wait" |
| The privacy screen naming the wrong person | Alerts found by the account's id | `alerts.test.ts`: "finds the alerts about an editor by the account's id, never by a name other text contains" |
| A new or changed route that forgets its permission check | Every route against every actor; a route without an expected answer fails; every exported service refuses nobody (and an editor whose role grants nothing) first | `apps/api/src/routes/access.test.ts`: "answers every route as the table says, for every actor", "lists every route of the OpenAPI document among the routes it checks (decision 0004)", "serves none of the admin role's routes on the public role (decision 0002)"; `shade/exports/service-access.test.ts`: "has a line in the table for every service, and none for a service that is gone" |
| An untrusted plugin hearing who called a route it shouldn't | The caller is passed on session routes only | `access.test.ts`: "passes the caller to an uploaded plugin on its session routes only (decision 0007)" |
| A known vulnerability in a dependency or the image's system packages | `pnpm security:audit` on every change; Trivy on every build | `test/scripts/dependency-audit.test.ts`: "fails on a high or critical advisory without a recorded reason", "stops taking a reason 3 months after it was last reviewed, or one never reviewed"; Trivy in CI's `image` job. To be built: OSV-Scanner, the weekly scan |
| A secret committed to a repository, or a token left where gitleaks reads | gitleaks on every change, with no token in its checkout | `test/scripts/ci-security.test.ts`: "runs gitleaks and Trivy at the versions the local scans pin", "keeps no token in the checkout it mounts into gitleaks' container"; `pnpm security:scan secrets` |
| An instance run with weaker settings than intended (an open database port, root, a writable filesystem, the Docker socket) | The template and its test; the smoke test with the template's settings | `test/scripts/deploy-template.test.ts`: "publishes no port, the database's least of all", "gives the %s role a read-only filesystem, writable only in its data and /tmp", "never runs a container privileged, on the host's network, or with the Docker socket", "limits every container's memory, CPU and processes, and restarts it unless stopped"; `test/scripts/deploy-template.test.ts`: "always has a worker: the same image and settings, the instance's database and Redis, no port, and time to end a run (decision 0002 point 3)"; `pnpm deploy:smoke` (the worker container too); `ci-security.test.ts`: "reports every scan of the image and the smoke test, even when an earlier one fails" |
| A hole nobody knew to test for, reported nowhere | `security.txt` and `SECURITY.md`; internal sessions | `apps/api/test/http/security-txt.test.ts`: "is served on every role as plain text, with RG Digital's contact by default", "never serves an expired file, however long the server runs" |
| A release with an unreviewed Better Auth advisory | The advisory check holds the release | `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each", "counts an advisory from Better Auth's repository that names no package as covering better-auth, so it is never skipped" |
| An unsafe code pattern (a query or redirect built from input) | The threat-model tests for the parts they cover | To be built: Semgrep (awaiting approval) |
| Input that crashes an endpoint or slips past validation | Schemathesis from the OpenAPI document on staging | To be built (staging) |
| A plugin's answer (an SVG, a page) running script on SHADE's origin, or a user's answer kept by a cache | SHADE replaces every plugin answer's policy, `nosniff` and cache headers after the handler: the SVG policy (no script, `sandbox`), `no-store` unless a public `GET` route declares a cache | `apps/api/src/routes/plugin-routes.test.ts`: "serves a plugin's SVG with a CSP that runs no script", "sets the declared cache headers on public GET routes only, and no-store on user and session routes", "gives an untrusted plugin's routes the same headers: its cache on public GET routes, the SVG policy, and none of its own"; `plugin-user-routes.test.ts`: "never lets a user or token route be cached, even with a cache that got past the loader and headers of its own (decision 0010 point 22)" |
| Header, cookie, CSP or CORS mistakes behind the real proxy | ZAP on staging; the manual checklist | To be built (staging); the checklist in shade-docs |
| An attack nobody notices | Internal sessions on staging check that alerts reach an admin | To be built (staging) |
| A plugin failing quietly (a dead process, a stuck queue) | A process's state, restarts and last error on the Plugins page and each crash in the error log (built); health per plugin, measured by core, with the `plugin-health` alert (built, [0010](0010-services-shade-gives-plugins.md) point 23) | `apps/api/test/bootstrap/processes.test.ts`: "records a crash in the error log as the plugin's, with the process as its scope"; e2e `plugins-processes.spec.ts`: "shows an admin a plugin's processes with their state, restarts and last error, and restarts a failed one"; `shade/test/features/plugin-manager/server/health.test.ts`: "raises the plugin-health alert once a plugin has been unhealthy for 10 minutes, once per stretch"; `shade/test/features/errors/server/alerts.test.ts`: "raises the plugin-health alert from the health checks: throttled and emailed as the rules are, and not while it is off (decision 0010 point 23)" |

**What is left:** a site or admin-part report is still text an outsider chose, shown to admins on the Errors screen (as
text; Vue escapes it; never in alerts). Errors before the runtime exists stay console-only. Internal testing finds less
than an outside tester would.

## Consequences
- `recordError` is called from the API, never by plugins: a plugin listens to `onErrorReported` instead.
- An unhandled rejection still stops the API process, and is now in the log when the container restarts.
- The alert rules read the audit log by action and summary; a service that changes how it audits those actions changes
  what the rules see. `alerts.test.ts` covers each rule and its throttling.
- Every new route needs a line in the access table; that is the point.
- A Redis outage stops every rate-limited route (sign-in among them) with 503 until it is back, and the error log shows
  it; routes without a limit keep answering.
- The template has Redis and a worker container it always has (built). Core's and plugins' schedules and plugins'
  processes run only there, and queued jobs will; with no worker heartbeat the admin shows a clear error.
- Some scanner findings will be noise; the baselines and the first-look rule keep that from blocking work.

## Revisit when
- The thresholds (ten sign-ins, three rate-limit refusals, twenty refused actions, ten plugin refusals) prove too noisy
  or too quiet in use.
- Frontends other than the Site URL's need to report errors (the frontends of
  [0017](0017-frontends-and-the-rendering-core.md)).
- CI runs again on GitHub's runners: the checks of every change and every build move from local runs into it.
- A budget or legal entity allows an external penetration test: before the first client launches if possible, then
  yearly, given the threat models and the access table; its report is kept with the release it tested.
- A scanner proves too noisy to act on, or a better one replaces it.
