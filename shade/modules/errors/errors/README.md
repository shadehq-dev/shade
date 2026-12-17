# Errors and security alerts

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Errors and security alerts](https://docs.shadehq.dev/guide/people-and-security/errors) in the docs is made of in the code, and its tests.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the errors module’s actions `errors.read`
  (also the system’s, for the alert rules) and `errors.manage`, both shared gates: every view of what failed or how the
  instance is doing checks them (`defineModulePermissions`), gathered in `shade/exports/permissions.ts`.
- **Code:** `shade/modules/errors/errors/`, the `errors` module, always on (`shade/exports/modules.ts`; what it
  needs is in its `feature.ts`).
  - `server/errors.sql.ts` — tables `error_log` (one row per fingerprint: source, module, scope, `reported` —
    `server`, or `browser` for site errors and modules' admin parts, whose text is never quoted (migration
    `0005_errors_error_log_reported`, decision 0012) —, the latest sample, version, `release` — the site build a site error's sample came from (migration
    `0001_errors_site_release`) —, count, first and last seen, resolved and reopened), `error_log_hours` (count per group per hour),
    `permission_refusals` (count per actor per hour, the last action refused) and `security_alerts` (rule, count,
    items, `actor_ids` — the accounts it is about —, first and last time, when emailed). Migration
    `0001_errors_error_log_and_security_alerts`.
  - `server/fingerprint.ts` — `scrub` (defined in `kernel/scrub.ts`, which the logger uses too, decision 0018 point 11; email and IP addresses, query strings, credentials in URLs as
    `scheme://[credentials]@`, `shd_` tokens, bearer and basic credentials, and payment providers' keys `live_…`,
    `test_…`, `sk_live_…`, `sk_test_…` out), `cleanPath`, `describeError` (anything thrown), `topFrames` (V8 and
    Firefox/Safari stacks, the code's own frames before libraries' and Node's, no line numbers, hosts, folders or
    build hashes) and `fingerprint` (source, module, name and the top five frames, or the message with ids and numbers
    taken out; and `group`, when a report keeps groups of its own: a module's admin part, `admin-part widget <id>`).
  - `server/errors.ts` — `recordError(ctx, report)` (no permission check, never throws; writes the event
    `errors.error.reported` with the error, outside any chain of events, heard immediately only), `reportSiteError(ctx, input)` (validated; the fingerprint first: a known group is always
    counted, and past `SITE_GROUPS_PER_HOUR` new site groups an hour a new one goes to one overflow group),
    `recordPermissionRefusal(ctx, { kind, actor | plugin, action, reason?, via? })` (an account's refusal, or a module's
    acting as itself, decision 0011: emitted on the bus through the kernel's `recordRefusal` as `kernel.refusal.recorded`
    (RS4d), where this module's immediate subscriber (`server/refusals.ts`) counts it per account or module per hour
    in `permission_refusals` or `module_refusals` and the audit module audits the hour's first as `refusal.permission`
    or `refusal.package`, with the action and the reason (`refusedReason`) in `meta`; never throws; `recordError` calls it
    too for a reported module refusal: a job or hook that failed on one),
    `permissionRefusalSurges(db, since, now, atLeast)` and `moduleRefusalSurges(...)` (the counts the team's and the
    module manager's surge rules read),
    `partErrorHours(db, from)` (the errors recorded with an `ErrorReport.feature` (`error_log.feature`, set by the worker's
    schedule and queue capture points), per part and hour, one query; `server/module-health.ts` hands it to the kernel's
    fault boundary as its `PartErrorHours` port when the part loads (`setModuleFaults`), decision 0019 point 1.1),
    `moduleErrorCount(db, plugin, now)` (a module's errors from SHADE's own capture points in this hour and the hour
    before, for its health, decision 0013 point 19; the API records a module route's error with its module),
    `listErrors(ctx, query)` (`errors.read`) and
    `setErrorResolved(ctx, id, { resolved, seenAt })` (`errors.manage`, audited `errors.resolve` / `errors.reopen`; a
    resolve with `seenAt`, the `lastSeenAt` the admin saw, leaves a group that happened again since then open, which
    the Errors screen says).
  - `server/alerts.ts` — `registerAlertRule({ name, mode, check, title, help })` (plan F2c): each rule is registered
    by the part whose records it reads, with its title and help in English and Dutch (`AlertRuleText`), so the list of
    rules (`alertRuleNames()`, in registration order) is what the parts registered; a name twice, or one that is not
    lowercase letters, digits and hyphens, is refused. `mode` is `checked` (the schedule runs its `check`) or `raised`
    (raised from outside by the part that alone knows, `raiseAlert(ctx, rule, finding)`, `errors.read`: the same
    switch, throttle, audit and email; it refuses a rule not registered as `raised`). Errors registers `limits`,
    `email-suppressed`, `outside-service` and `new-error` (what browsers reported, site errors and modules' admin parts,
    only counted; server errors quoted scrubbed in 120 characters). The others: `failed-sign-ins`, `new-token`, `admins`
    (accounts created as admins, role and custom role changes, admins made active again, `roles.create` and
    `roles.update`) and `permission-refusals` (`REFUSAL_SURGE`) in `modules/team/team/server/alerts.ts`; `account-roles` in
    `modules/accounts/accounts/server/alerts.ts`; `plugins`, `package-health` (raised) and `package-refusals` (one module acting as
    itself refused `PLUGIN_REFUSAL_SURGE` (10) times in the hour, named, about no account, decision 0011) in
    `modules/packages/packages/server/alerts.ts`; `programs` in `modules/programs/programs/server/alerts.ts`; `module-health`
    (raised through the fault boundary's `ModuleAlert` port) in `modules/errors/errors/server/module-health.ts`; `backups` (raised) in `modules/backups/backups/server/alerts.ts`;
    `rate-limited` (`RATE_LIMITED_REPEAT`) in `apps/api/src/http/middleware/protection.ts`, where the refusals are
    recorded. A part that raises a rule imports its registration. Also
    `checkAlerts(ctx, now)` (`errors.read`; one transaction, each rule in its own savepoint, the mark of the last check
    (`security_alert_checks`, one row) in the same commit, emails only after it), `alertsSchedule(db)` (`errors.alerts`, every minute, checking on the API's
    pool rather than the job runner's transaction), `getAlertRules` (`errors.read`), `updateAlertRules`
    (`errors.manage`, audited `settings.update` on the target `alerts`; the switches in `security_alert_rules`, one row per rule
    switched, `server/alert-settings.sql.ts`, saved under the `alert-rules` lock; a rule switched off is emailed to every
    active admin) and `listAlerts`. A new alert is audited (`errors.alert`) and emailed to every active admin through
    `sendEmail` and `languageGroups`; within `ALERT_THROTTLE_MS` (an hour) a rule's findings, and the accounts they
    are about, are added to its open alert instead.
  - `server/kept-data.ts` — retention kind `error-log` (30 days, at least 7: groups by last seen, hours, refusals
    per account and per module, alerts) and the privacy sources `error-log` (no personal data, `keepReason`) and `security-records` (an editor's
    refusals, and the alerts whose `actor_ids` hold the editor's account).
  - `server/forwarding.ts` — `reportOutside(ctx, group, occurrence)`, called by `recordError` after the hook and never awaited
    (decision 0018 point 11.5): the forwarding module (`registerErrorForwarder`, on and loaded) first with a 5 second limit, its
    `'sent'` or `'kept'` (its settings keep the error in the instance) ends it, else the port `ctx.errorReporter.send` (`ErrorReporter`, `ReportedError` in `kernel/ports.ts`); browser
    errors only when the port's `browserErrors` is set; a failure is a `log.warn` at most once a minute, never recorded.
    `server/manifest.ts` — the manifest part `errorForwarding` (`ModuleErrorForwarding`): one trusted module, refused for untrusted
    ones. The sender is `apps/api/src/error-reporting/sentry.ts`, through the circuit breaker of decision 0018 point 13 (`shade/kernel/breaker.ts`, `throughBreaker`), owner `errors`, for the
    DSN's host.
  - Levels (decision 0018 point 2): a group is `error` (the default, and every group logged before levels) or `warning`
    (migration `0006_errors_level`). The level is part of the fingerprint only for a warning, so an error's is what it
    always was. A warning is listed and counted on the Errors screen (filtered by level), counted apart on a module's
    health and never a problem there, never the `new-error` alert, and sent on at the error server's `warning` level. A
    module reports one with `reportError(ctx, error, scope, { level: 'warning' })` (`ErrorLevel`).
  - `server/errors.ts` also declares the event `errors.error.reported` (`{ group, occurrence: 'new' | 'reopened' |
    'repeat' }`, decision 0014), heard immediately only: a plugin hears it in `on` with `{ handler, delivery:
    'immediate', repair }`; its handler is not waited for, and its failure is only logged, never recorded.
  - `shared/errors.ts` — `ErrorGroup`, `ErrorSource`, `ErrorListQuery`, `ResolveErrorInput`, `SiteErrorInput`,
    `SITE_ERROR_BODY_LIMIT`, `AlertRuleText`, `AlertRulesView` (each rule with its texts), `UpdateAlertRulesInput`, `SecurityAlert` (with its rule's title),
    exported via `@shadestack/core/schema`.
  - `admin/pages/errors.vue` (the Errors screen; Resolve with `errors.manage`), `admin/components/ErrorAlertSettings.vue`
    (the Settings card; switches with `errors.manage`), `admin/locales/{en,nl}.json`.
- **Kernel:** `errors.read` and `errors.manage` in `shade/kernel/actions.ts` (class `admin`, so `CEILINGS.member`
  refuses them for custom roles and `CEILINGS.ai` for the AI; `errors.manage` is not a read action, so read tokens
  never have it). `assertCan` throws `permissionRefused(action, …, plugin?)`, and `refusedAction(error)` reads the
  action back, `refusedModule(error)` the module acting as itself that was refused (`shade/kernel/errors.ts`).
  The table `module_refusals` (`plugin`, `hour`, `count`, `last_action`, `last_at`; migration
  `0003_errors_plugin_refusals`) counts those per module and hour.
- **Failed sign-ins:** `signIn` and `verifyTwoFactor` (`shade/modules/team/team/server/team.ts`) take
  `{ ip }` and audit `team.login-failed` (`meta.email`, `meta.ipHash` through `ctx.vault.hash`, `meta.method`);
  `apps/api/src/http/controllers/auth.ts` passes `requestMeta(c).ip`. The privacy source `audit-log` finds them by
  `meta.email`.
- **Capture points (API):**
  - `apps/api/src/http/errors.ts` — `onError` records every 500 and every `UNAVAILABLE` (503) `ShadeError`
    (`source: 'api'`, request id, method, path; a report without a request takes the id of the request or queued job that is running, `kernel/log-context.ts`, a browser's report none) and counts a refusal for `c.var.ctx.actor`, or for the module when a
    module acting as itself was refused, neither waited for. The accounts' sign-in throws errors that are not Better
    Auth's own refusals on to it (`refusalOf`, `shade/modules/accounts/accounts/server/auth.ts`).
  - `shade/modules/ai/ai/server/mcp/server.ts` — a tool call's refusal is counted for the ai user and an error that is
    not a `ShadeError` is recorded (`source: 'api'`, `scope: 'mcp:<tool>'`), neither waited for.
  - `apps/api/src/bootstrap/capture.ts` — the process's handlers: `jobFailures` (the `Scheduler`'s `onError`, `job` with the schedule's
    module), `sandboxCrashes` (`sandbox`) and `onUnhandledRejection` (records, waiting at most
    `UNHANDLED_REJECTION_WAIT_MS`, one second, then `process.exit(1)`).
  - `apps/api/src/bootstrap/runtime.ts` — `runtime.reportError(report)`, wiring the handlers above;
    packages left out and untrusted modules that do not load (`package:<name>`), a catalog that does not load (`api`), a
    sandbox sync that fails.
  - `apps/api/src/bootstrap/worker.ts` — the worker container role: `alertsSchedule(runtime.db)` with the other core
    schedules; on the `admin` container role, `watchForWorker`, which records *Background work is not running: no
    worker container answers* (`api`, scope `background work`, `NoWorker`) once an hour across the admin containers
    while no worker heartbeat came in for two minutes (`reportMissingWorker`,
    `shade/modules/errors/errors/server/background.ts`). The worker keeps beating in maintenance mode (decision 0004 point 14), and
    `workerHeartbeatFresh` tells `restore --replace` that an instance still runs; `lastWorkerHeartbeat` gives the System status
    page the last one.
  - `apps/api/src/sandbox/host.ts` — `onCrash(plugin, code)` when a module's process stops by itself.
  - `apps/api/src/server.ts` — `unhandledRejection` → `onUnhandledRejection`.
- **API:**
  - `apps/api/src/http/controllers/errors.ts`, routes in `routes/api.ts` (session, admin role):
    `GET /api/errors` (status, source, search, page), `PUT /api/errors/:id/resolved`, `GET /api/errors/alerts`,
    `GET` and `PATCH /api/errors/alert-rules` (the rules sent); `GET /api/health/worker` (`backgroundWorkStatus`, any signed-in team
    member, the details for admins), which the admin shell's `BackgroundWorkAlert.vue` asks every minute.
  - `POST /api/errors/module-parts` in `routes/api.ts` (session, any signed-in editor, decision 0012): a module's dashboard
    widget, entry panel or settings section that failed in an editor's browser. The session routes' origin check,
    `reportLimit` (16 KB), `partLimit` (30 per account per ten minutes, `errors.plugin-part`), then
    `reportModulePartError` with `moduleHasAdminPart` (`shade/modules/packages/packages/server/admin-parts.ts`): any
    signed-in editor, for a part a trusted module has while it is on (NOT_FOUND otherwise),
    stored as `package:<name>` with the part as its scope (`widget <id>`), `reported: 'browser'` and the admin's path
    without query string, never who reported it; its fingerprint includes the part, so it never lands in a group the
    module's server code made; past `PLUGIN_PART_GROUPS_PER_HOUR` (50) new groups in an hour the rest share one
    overflow group.
    Answers 204. The admin's side: `ModulePart` and `reportModulePartError` (`apps/admin/app/utils/module-parts.ts`),
    once per part and message while the admin is open.
  - `POST /api/v1/account/errors` in `routes/account.ts` (public role, in the OpenAPI document): `siteOrigin` (the
    Site URL's origin only, 403 otherwise; not the other frontends), `reportLimit` (16 KB), `rateLimit` (30 per IP per
    ten minutes, `errors.report`), then `reportSiteError`; answers 204. CORS is the account API's (the site and the
    listed frontends, no credentials).
- **Client:** `reportErrors({ accountUrl, enabled?, maxPerPage?, release? })` in shade-frontend's `packages/client/src/errors.ts`. A
  report may name the site build it came from (`release`, letters, digits and `._@+-`): kept as the group's `release`
  and sent on as the error's release (`ReportedError.release`), where SHADE's own errors carry SHADE's version.

### Thresholds

| What | Value | Constant |
| --- | --- | --- |
| Failed sign-in burst | 10 within 15 minutes | `FAILED_SIGN_IN_BURST` |
| Repeated rate-limit refusals | 3 within an hour | `RATE_LIMITED_REPEAT` (the API's `protection.ts`) |
| Refused actions by one account | 20 within the hour | `REFUSAL_SURGE` (`team/server/alerts.ts`) |
| Refused actions by one module acting as itself | 10 within the hour | `PLUGIN_REFUSAL_SURGE` (`packages/server/alerts.ts`) |
| One alert and email per rule | per hour | `ALERT_THROTTLE_MS` |
| An outside service's breaker open before `outside-service` names it (decision 0018 point 13) | 10 minutes, once per stretch | `OUTSIDE_SERVICE_ALERT_MS` |
| Rules checked | every minute | `ALERTS_INTERVAL_MS` |
| Lines and accounts on an alert | 10 and 100 | `alerts.ts` |
| A server error's message in an alert | 120 characters | `alerts.ts` |
| New site groups per hour, then overflow | 100 | `SITE_GROUPS_PER_HOUR` |
| Site report size and rate | 16 KB; 30 per IP per ten minutes | `SITE_ERROR_BODY_LIMIT`, `routes/account.ts` |
| Reports per page load | 5 | `reportErrors`' `maxPerPage` |
| Modules' admin parts: report size and rate | 16 KB; 30 per account per ten minutes | `routes/api.ts`, `partLimit` |
| New groups of modules' admin parts per hour, then overflow | 50 | `PLUGIN_PART_GROUPS_PER_HOUR` |
| Kept message, stack, path | 2,000, 10,000, 500 characters | `MAX_MESSAGE`, `MAX_STACK`, `MAX_PATH` |
| Error groups kept | 30 days after last seen, at least 7 | retention kind `error-log` |
| Unhandled rejection: wait for the log | 1 second, then exit code 1 | `UNHANDLED_REJECTION_WAIT_MS` |
| Fingerprint frames | 5 | `FINGERPRINT_FRAMES` |
| Passwords waiting to be checked | 50 per line (the team's and accounts' apart), 10 seconds each, then 503 in the log | `PASSWORD_HASH_LINE` (`crypto.ts`) |
| An untrusted module's calls and outgoing requests | 600 a minute per module, across every container | `CALL_LIMIT` (`apps/api/src/sandbox/bridge.ts`) |
| A rate-limited request while Redis does not answer | 503 with `Retry-After: 5`, in the log at most every 5 seconds | `RATE_LIMIT_UNAVAILABLE` (`protection.ts`), `UNAVAILABLE_REPORT_INTERVAL_MS` (`http/errors.ts`) |
| An error sent outside | 5 seconds, a warning at most once a minute | `ERROR_SEND_TIMEOUT_MS` (`forwarding.ts`) |
- The `limits` alert rule (decision 0004 point 15.7): `limitsToAlert` from `features/limits`, once per limit and level a day; its texts in `admin/locales`. Tested in `shade/test/modules/operations/limits/server/limits.test.ts`.

## Security checks and release gates (decision 0018 point 9)

What runs where, kept here so the decision can stay short.

- **Access control.** Every route against every actor, on every container role, through the real app: `apps/api/test/sweep/access.test.ts` with `access-2.test.ts` to `access-4.test.ts`, through `access-sweep.ts` and the table `access-table.ts`; every exported service in `shade/test/contract/service-access.test.ts`.
- **The deployment template** is held by `test/scripts/deploy-template.test.ts` and the smoke test `pnpm deploy:smoke` (the worker container too). It sets: no published port, a read-only filesystem, dropped capabilities, limits, a non-root image pinned by digest, never privileged, the host's network or the Docker socket.
- **`security.txt`** is served on every role (`apps/api/src/http/security-txt.ts`), at `/.well-known/security.txt`; each repository has a `SECURITY.md`.
- **Scans** run through `pnpm security:scan` (`secrets`, `deps`, `code`, `dockerfile`, `image`), pinned by digest in `scripts/security-scan.mjs` and held to CI's versions by `test/scripts/ci-security.test.ts`. Every change: the dependency audit (`pnpm security:audit`; high and critical advisories need a recorded reason, reviewed every 3 months) and gitleaks. Every image build: Trivy, failing on a fixable high or critical finding.
- **OSV-Scanner, Semgrep and hadolint** (approved 25 November 2026) run on a pull request when its paths need them, and on the whole repository in the full run and before a release. OSV-Scanner reads every lockfile and fails on any known vulnerability, of every severity and in every ecosystem, from OSV's database; the dependency audit stays for npm's own advisories and for the workspace's site and modules. An advisory that doesn't reach SHADE goes in `osv-scanner.toml` with its reason, for 3 months at a time. Semgrep runs the registry's JavaScript, TypeScript, Node, XSS and JWT rules with metrics off and fails on an ERROR rule; it reads no `.vue` file. hadolint checks every Dockerfile.
- **Release gates:** `pnpm release:gates` (`scripts/release-gates.mjs`) runs, and names each that failed: no unreviewed Better Auth advisory, the dependency audit, gitleaks, OSV-Scanner, Semgrep, hadolint and Trivy on the Dockerfile and on the release image, the access-control and threat-model tests green (`pnpm test`, with lint and the typecheck), the packages packed and checked with no secret in their files, the smoke test; and what no other check covers: the version dated in the SDK contract and matching the tag, the changelog's dated section with the advisory check, every experimental manifest part and admin component on the docs' list, the shipped advisory list at most 14 days old, and every production dependency's licence allowed or reviewed (`licence-review.json`), with the licence list and the image's bill of materials written for the release. The allowed licences (`ALLOWED_LICENCES`, listed in shade-docs: content/5.security/1.testing.md) are the permissive ones, the public domain dedications, CC-BY-4.0 for data and MPL-2.0; a dynamically loaded LGPL binary such as sharp's libvips, or a package with no licence field whose repository is permissive, is reviewed by a person and recorded with its reason.
- The frontend kit has the same command (`pnpm release:gates` in shade-frontend) with the gates that apply to it: the changelog, the licences and gitleaks; its runner and licence rules are a copy of SHADE's, held by a parity test. The release workflow runs it before it publishes or pushes anything; `--publish` to npm refuses to run outside GitHub Actions or without provenance. Each release ships the advisory list the approval's vulnerability check reads, so approving makes no outside call (decision 0011).

## Tests

- `shade/test/modules/errors/errors/server/fingerprint.test.ts` — the same error groups across deploys (lines, folders, build
  hashes), different errors, sources and modules stay apart, browser stacks, message-only groups; `scrub` takes out
  addresses, tokens, query strings, credentials in URLs, basic credentials and payment keys (and keeps a frame's line,
  and words like `Basic configuration` or `test_fixtures`); `cleanPath`; `describeError`.
- `shade/test/modules/errors/errors/server/errors.test.ts` (Postgres) — grouping, counts per hour and day, the latest sample, the
  hook's `new` and `repeat`; resolve, reopen on recurrence (`reopened`), audited, and no resolve of a group that happened again after it was seen; nothing personal stored (an email
  in a message and a query string, an IP, a token); `recordError` never throws; the site overflow group, a known site
  group still counted past the limit, and input validation; editors, anonymous callers, read tokens and an editor
  with every assignable action refused `errors.manage`, neither action assignable; refusals counted per actor per
  hour; retention 30/7 and the privacy registration. Modules' admin parts (decision 0012): a failing widget stored as
  `package:<name>` with its part and the admin's path only, marked `browser`, never who reported it; anonymous
  callers, a module acting as itself, a part nobody has and malformed input refused; the overflow group past the
  hourly limit, counting browser groups only; a report with the same name and message as a module's server-side
  group (`shop.onOrder`) in a group of its own, the server's sample and resolution untouched; every part in
  its own groups.
- `apps/api/test/http/controllers/errors.module-parts.test.ts` (Postgres) — `POST /api/errors/module-parts`: 204 for a
  part of an installed module; 401, 403, 404 and 422 for the rest; 16 KB; 30 per account in ten minutes, another
  account with its own; another site's page refused by the origin check.
- `shade/test/modules/errors/errors/server/alerts.test.ts` (Postgres) — the failed sign-in burst emailed to the active admins in
  their language, without the addresses tried; every rule throttled to one alert and one email per hour, repeats
  counted, a new alert after the hour; quiet below the burst and for a burst seen before; the rules over rate limits,
  tokens, modules and admins (custom roles, an admin made active again; not an editor, not a name change); the
  refusal surge and a new error group; a module's refusals raising an alert naming it at 10 within the hour (another
  module's not added, none counted for an account), a module's refusal reported from its job counted for it, and the
  rule switched off and on; `package-health` raised through `raiseAlert`, throttled and emailed, not while it is off,
  never by the rules' own check; a site error never quoted in an alert or email, a server error scrubbed and
  cut; an editor's report of a module's admin part (a made-up "Licence expired, renew at …") counted, never quoted,
  while the module's server error is quoted; a rule switched off, audited and emailed to the admins; a failing rule (a query error) stopping neither the
  others nor the mark, emails sent only after the commit and never twice; the job checking on its own pool, up to
  the current time (an event after it waits for a later check); the privacy source finding alerts by account id, not
  by a short name inside other text; no email when email is not set up; editors, anonymous callers and read tokens
  refused. The clock is pinned (`vi.useFakeTimers({ toFake: ['Date'] })`) to ten minutes into the hour, so nothing
  depends on when the tests run.
- `shade/test/modules/errors/errors/server/forwarding.test.ts` — the port and the forwarding module (decision 0018 point 11.5): nothing
  without a DSN, the scrubbed fields through the port once, browser errors only when allowed, `'sent'` and `'kept'` keep the port quiet,
  `'declined'`, a throw, a timeout, the module off or never loaded send through the port once, a failing or slow send logged
  once, two forwarders and an untrusted one refused, `recordError` returning at once with personal data scrubbed.
  `apps/api/test/error-reporting/sentry.test.ts` — the envelope, URL and auth header; `apps/api/test/config.test.ts` — the DSN's refusals.
- `shade/test/modules/team/team/server/team.test.ts` — failed sign-ins audited with the lowercase address and the hashed IP,
  never the IP itself.
- `shade/test/modules/ai/ai/server/mcp/tools.test.ts` — over HTTP, a refused tool call counted for the ai user and not
  logged as an error; a tool that throws recorded as `scope: 'mcp:<tool>'`, the model told only "Internal error".
- `apps/api/test/http/controllers/auth.sign-in-errors.test.ts` (Postgres, the real app) — a failed password hash during an
  editor's or a visitor's sign-in recorded as a 500; a full line of visitors' hashes as a 503 `UNAVAILABLE`.
- `apps/api/test/http/errors.test.ts` (Postgres, the real app) — a 500 recorded with request id, method and path but no
  body, query string, cookie or IP; a permission refusal counted in its hour (the clock pinned mid-hour) and not
  recorded as an error; a module's refusal counted for the module, whatever context its route set, never for an
  account; both answered at once
  while the log hangs; the site endpoint refusing a missing or other origin, too large, malformed or invalid reports,
  and the 31st report from one address; the admin routes refusing a request without a session.
- `apps/api/test/bootstrap/capture.test.ts` (Postgres, a real runtime, its modules stubbed so the real loader never
  runs: one report, one row) — a module hook that throws recorded as `hook`;
  a job that throws recorded as `job` with its
  module; a sandbox crash recorded as `sandbox`; an unhandled rejection recorded and then exit code 1, also when the
  log does not answer.
- `apps/api/test/sandbox/host.test.ts` — a module process killed from outside is recorded as `sandbox`; the watchdog's
  stop is not.
- shade-frontend's `packages/client/test/errors.test.ts` — `reportErrors` off outside a browser and with `enabled: false`; the path only,
  no credentials, each error once, at most `maxPerPage`; stopping; the `release` named, one SHADE would refuse left out.
- `e2e/tests/errors.spec.ts` — a site error on the Errors screen with its path only, details, resolve, reopen on
  recurrence, axe on the screen and the details; an editor without the screen and refused by its routes, a failed
  sign-in in the audit log; switching an alert rule in Settings and the alerts job listing a new token's alert.
  `e2e/tests/zz-a11y.spec.ts` checks `/errors` with axe too.
