# 0019 — Errors, logs, alerts, outside services and security testing

**Status: Accepted** (21 October 2026). Built, except the weekly scans of a staging instance (point 9; the release gates are built and
run in the release workflow once CI is back), the internal sessions on staging (point 10), and a `log` and
`trace` call for untrusted plugins, the lint rule against `console.*`, the deploy template's log, trace and metrics
settings, sampling and spans from worker threads (point 11). How it is built: `shade/features/errors/README.md`,
`shade/features/audit/README.md`, `shade/features/health/README.md`, `shade/features/status/README.md` and
`shade/kernel/README.md`. Consolidates old
0054, 0071, 0056 point 4, 0055 point 6, 0070, 0016, 0069 and the platform plan's security rules; took in 0033
(point 11), 0046 (point 12) and 0047 (point 13) on 13 November 2026. Changes: [history](history/0019.md).

## What it decides
1. **Security rules for every step** (platform plan). A step that can't meet them waits:
   - deny by default: every capability a plugin has is declared and checked when it loads
     ([0008](0008-one-capabilities-declaration.md)); consent covers it, and an update that asks for more asks again;
   - untrusted plugins get only what their declaration allows ([0007](0007-trusted-and-untrusted-plugins.md)); the SDK
     is a contract, not a sandbox, so the services make the honest path the easy one
     ([0009](0009-the-sdk-contract-and-where-plugins-appear.md));
   - every new route has an input schema, a body limit, a rate limit, an audit entry where it changes something, CORS
     limited to the site's origin and a line in the access table (point 9). Rate limits count in Redis, shared by every
     container ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 3), and fail closed: while Redis
     does not answer, a limited request gets 503 and the error log records it, so taking Redis down lifts no limit;
   - personal data is registered with privacy and retention ([0018](0018-privacy-and-the-european-market.md)); the
     architecture test stays at 0 layer lines and 0 cycles ([0004](0004-the-code-and-the-api.md)); every record and step
     has a threat model whose rows name real tests.
2. **An error log in core**, so a client's software (SHADE, the official plugins and its own plugin) reports to one
   place SHADE keeps. One row per group of the same error, by a fingerprint that survives deploys; counts per hour, one
   latest sample, its source and whether a browser reported it. A group is an `error` or a `warning` (something went
   wrong while the work around it went on); a warning never raises `new-error` or makes a plugin unhealthy. **Nothing
   personal**: bodies, headers, cookies and IP addresses are never passed in, and what is kept is scrubbed.
3. **Where errors are caught**, each also written to the log (point 11.2): the API's 500s and 503s, MCP tool calls,
   plugins' event deliveries, schedule runs, the plugin loader, the sandbox, plugins' processes, plugin routes (counted as
   the plugin's, for its health) and unhandled rejections (recorded, then the process exits so the container restarts).
   Recording never throws and is never waited for. A call refused by an open breaker is recorded in no error log
   (point 13.7).
4. **The Errors screen**, for admins only: groups last seen first, each with its sample, its count over 14 days and
   Resolve; a resolved group that happens again opens again. `errors.read` and `errors.manage` are never part of a
   custom role, the MCP or a read token; resolving is audited.
5. **Errors from browsers.**
   - **Sites** report to the user API from the Site URL's origin only, size- and rate-limited, validated, with the
     page's path only; past a number of new groups an hour the rest share one overflow group. `@shadestack/client`'s
     `reportErrors` is off until the site calls it.
   - **Plugins' admin parts** (old 0056 point 4) each run in an error boundary and report as the plugin's, for signed-in
     team members only, never naming who. A report's group includes the part, so it can never overwrite or reopen a
     group the plugin's server code made.
   - A browser's text is never quoted in an alert or email: a visitor would write into admins' inboxes.
6. **Security signals:** refusals reach the audit log through one recorder (plan F2a): one entry for the first
   refusal of a subject in a window, again in each window an attack goes on, so a flood can't fill the log; a refusal
   that cannot be recorded still stands (the answer stays 401, 403 or 429, and the error log says why). Each failed
   sign-in is audited every time, with the address tried and the IP as a keyed hash; permission
   refusals are counted per account per hour, and the first of each hour is audited as `refusal.permission`, with the
   action and the reason [0050](0050-one-permission-model.md) point 7 gives (the hour's count is its window, so the
   count keeps the exact number); a plugin acting as itself is no account, so its refusals are counted, and audited
   once an hour as `refusal.plugin`, per plugin (old 0055 point 6); a plugin's refused outgoing call is counted where
   it is refused, so catching the refusal hides nothing. A breaker's refusal is not a refusal and is never counted (point 13.9).
7. **Security alerts**, checked every minute as the system actor ([0006](0006-accounts-roles-and-permissions.md)
   point 14). Each rule is registered by the part whose records it reads, with its title and help in both admin
   languages (plan F2c), so a new part adds a rule without changing errors. A rule is `checked` (the schedule runs it)
   or `raised` (by the part that alone knows; raising a rule not registered so is refused). The refusal rules are
   registered where the refusals are made. The rules: `failed-sign-ins` (a burst), `rate-limited`
   (repeated), `new-token`, `plugins` (installed, approved, approval revoked, held by its limits), `admins` (an admin
   made or made active again, a role or custom role changed), `user-roles` (a role that can give others; old 0070),
   `permission-refusals` and `plugin-refusals` (a surge), `new-error` (server errors quoted scrubbed and short, browser
   errors only counted), `plugin-health` and `feature-health` (unhealthy for 10 minutes;
   [0010](0010-services-shade-gives-plugins.md) point 23, [0004](0004-the-code-and-the-api.md) point 20.6), `programs`
   ([0002](0002-an-instance-anywhere-docker-runs.md) point 14), `backups`
   ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9.8), `email-suppressed` (named by who
   relies on the address, never by it; [0010](0010-services-shade-gives-plugins.md) point 29.3), `limits`
   ([0002](0002-an-instance-anywhere-docker-runs.md) point 17.7) and `outside-service` (point 13.11).

   An alert is listed and emailed to every active admin in their language, at most once per rule per hour, audited,
   and emailed only after the check commits, so never twice. Every rule is on until switched off; switching one off is
   emailed to every admin, so one admin can't silence the alerts unseen. Without email, alerts are only listed.
8. **Retention and forwarding.** Error groups are kept 30 days after they last happened, at least 7, with their counts,
   the refusals and the alerts. The error log holds no personal data; refusals and alerts about an account are security
   records, found by its id ([0018](0018-privacy-and-the-european-market.md)). The event `errors.error.reported` is
   immediate only, never durable, so a failing subscriber can't feed itself; untrusted plugins never hear it. Errors
   leave the instance only where the operator says so, through the official forwarding plugin and core's
   error-reporting port together (point 11.5); the error log stays the record.
9. **Security testing built in** (old 0071). None of the tools goes into the image clients run; adding one asks
   Dimitri first.
   - **An access-control test of every route**, as every kind of actor, on every container role, through the real app.
     A route missing from its table fails, and every service SHADE exports refuses nobody before it reads or writes.
     Broken access control is the most common serious hole, and a route's own tests only catch what its author thought
     of.
   - **A hardened, host-neutral deployment template**: no published port, a read-only filesystem, capabilities dropped,
     limits, a non-root image pinned by digest, never privileged, the host's network or the Docker socket; held by a test
     and by a smoke test of a built image with exactly those settings.
   - **`/.well-known/security.txt`** and a `SECURITY.md` in each repository.
   - **Checks on every change** (the dependency audit, with reasons reviewed every 3 months, and gitleaks) and **on
     every image build** (Trivy, failing on a fixable high or critical finding).
   - **OSV-Scanner, Semgrep and hadolint** (approved 25 November 2026), pinned by digest like gitleaks and Trivy, on a
     pull request when what it changes needs them, and on the whole repository in the full run and before a release.
     OSV-Scanner reads every lockfile and fails on any known vulnerability, of every severity and in every ecosystem,
     from OSV's database; the dependency audit stays for npm's own advisories, high and critical only, and for the
     workspace's site and plugins. An advisory that doesn't reach SHADE goes in `osv-scanner.toml` with its reason, for
     3 months at a time, as the audit's do. Semgrep runs the registry's JavaScript, TypeScript, Node, XSS and JWT rules
     with metrics off and fails on an ERROR rule; it reads no `.vue` file. hadolint checks every Dockerfile; a rule is
     switched off only on its line, with the reason beside it.
   - (to be built) **Weekly against a staging instance** with made-up data: ZAP, Schemathesis, nuclei and Trivy;
     findings don't block a release until each has been looked at once.
   - **Release gates** ([0020](0020-releases-licence-and-names.md)): one command, `pnpm release:gates`
     (`scripts/release-gates.mjs`), that runs every check a release must pass and names each that failed: no unreviewed
     Better Auth advisory, the dependency audit, gitleaks, OSV-Scanner, Semgrep, hadolint and Trivy on the Dockerfile
     and on the release image, the access-control and threat-model tests green (`pnpm test`, with lint and the
     typecheck), the packages packed and checked with no secret in their files, the smoke test passed; and what no other
     check covered: the version dated in the SDK contract and matching the tag, the changelog's dated section with the
     advisory check, every experimental manifest part and admin component on the docs' list, the shipped advisory list
     at most 14 days old, and every production dependency's licence allowed or reviewed (`licence-review.json`), with
     the licence list and the image's bill of materials written for the release. The allowed licences are the
     permissive ones, the public domain dedications, CC-BY-4.0 for data and MPL-2.0 (`ALLOWED_LICENCES`, listed in
     shade-docs: content/5.security/1.testing.md); a dynamically loaded LGPL binary such as sharp's libvips, or a
     package with no licence field whose repository is permissive, is reviewed by a person and recorded with its reason.
     The frontend kit has the same command (`pnpm release:gates` in shade-frontend) with the gates that apply to it:
     the changelog, the licences and gitleaks; its runner and licence rules are a copy of SHADE's, held by a parity
     test. The release workflow runs it before it publishes or pushes anything; `--publish` to npm refuses to run outside GitHub Actions or without provenance.
     Each release ships the advisory list the approval's vulnerability check reads, so approving makes no
     outside call ([0007](0007-trusted-and-untrusted-plugins.md)).
10. **Internal security testing, then an external penetration test before the first release** (to be built). Manual
    sessions against a staging instance, with the threat models and the access table as the plan, checking that alerts
    fire too; each finding is fixed with a test. No staging instance exists yet. An external penetration test comes
    before the first release ([0057](0057-an-open-project-for-the-business.md) point 10); its report is kept with the
    release it tested.
11. **Logs, traces and metrics.** An operator can follow one request through the API, the queue and a plugin's hook,
    and see a queue falling behind before a client notices, with tools of their own. Everything that sends something
    out is off until the operator sets it. No `@sentry/*` package, no auto-instrumentation.
    - 11.1. **One request id through everything a request starts**: queued jobs, hooks, thread tasks, outgoing webhooks
      and the error log's samples. An incoming id is kept only behind a proxy the operator trusts, so a visitor can't
      choose the id their request is logged under.
    - 11.2. **Structured logs**: one JSON object per line, with the container role, version, request and plugin, and
      route patterns, never paths with ids. Trusted plugins get `ctx.log`. (to be built) A `log` call for untrusted
      plugins, with limits of its own, and a lint rule against `console.*`.
    - 11.3. **Traces through OpenTelemetry, off until an operator sets an exporter**; without one nothing is loaded.
      Spans cover requests, transactions (never SQL or values), jobs, schedules, processes, hooks, thread tasks, calls
      out and plugins' calls through `ctx`; a queued job's trace links to the request that queued it. An incoming
      `traceparent` is continued only behind a trusted proxy. (to be built) Spans from worker threads, a `trace` call
      for untrusted plugins, sampling.
    - 11.4. **A Prometheus endpoint for the operator**, off by default, on a port of its own that is never published,
      behind a token. Every label takes only declared values, so a visitor or a plugin cannot add a series.
    - 11.5. **An error-reporting port, off by default.** After an error is stored, its scrubbed fields go to a
      Sentry-compatible server the operator sets (a self-hosted GlitchTip or Sentry). A forwarding plugin (one trusted
      plugin, the manifest part `errorForwarding`) is asked first: `'sent'` or `'kept'` (its settings keep the error in
      the instance) ends it; `'declined'`, a throw or a timeout falls back to the port. Browser errors go only when the
      operator says so. The port also catches what a plugin can't see: start-up, the plugin loader, a container whose
      plugins don't load. It only copies and never waits; a failed send is dropped.
    - 11.6. **Privacy rules for all of it.** No personal data in logs, traces, metrics or reports: never a body, header,
      cookie, IP or email address, user's or team member's id or name, query string or token. `scrub` runs over every
      text (its `strict` level also hides IBANs, UUIDs and long numbers; error forwarding uses it), and fields named like private data are redacted. Every setting that sends something out names a host the
      operator chose, through the environment only, never by a plugin; the docs say it must be in the EU or the
      client's own, and that the client must know of it ([0018](0018-privacy-and-the-european-market.md) point 3).
    - 11.7. **Not in the admin.** Dashboards, retention and alerting on these signals are the operator's tools
      (Grafana, Prometheus, a log collector); the admin keeps its health views and the Errors screen. (to be built) The
      deploy template's settings for them.
    - 11.8. **A System status page for admins**, read only (`errors.read`): whether background work runs, each queue's
      waiting jobs with the oldest and the jobs that gave up in the last 7 days, the database's size and the storage
      SHADE counts (never the host's disks, [0002](0002-an-instance-anywhere-docker-runs.md) point 17.10), the last
      backup, and the emails sent and bounced since midnight in the site's time zone. One collector in the `status` part
      reads each number from the part that owns it; the fleet view's status endpoint is to read the same one.
12. **Exporting the audit log.** An admin can hand an auditor or a SIEM import a file without a database query on the
    server.
    - 12.1. **An Export action on the audit screen**, `audit.export`: the admin role only, never a custom role, a token,
      a plugin or the MCP; session only, in person.
    - 12.2. **The screen's filters, nothing new**: the screen's query, days required, entries oldest first in one stable
      order, so the screen and the file cannot drift apart.
    - 12.3. **Two formats**: CSV for people and spreadsheets (RFC 4180, UTF-8 with a byte order mark) and NDJSON for
      tools, with the same fields in the same order.
    - 12.4. **CSV cells are made safe**: a cell a spreadsheet could run as a formula starts with `'`. NDJSON is left as
      stored.
    - 12.5. **Sign in again first**: the export is the kind `audit` of the one way a copy of the instance's data
      leaves it ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 10, routes
      `/api/instance/data/audit/…`): the password and a second factor, then a five-minute ticket for one export with
      the format and filters confirmed; tries are limited.
    - 12.6. **The export is audited and seen**: its entry (`data.taken`, kind `audit`) holds the format, filters,
      count, size and SHA-256 (the IP only as a keyed hash), and every active admin is emailed. It is refused until
      email is set up.
    - 12.7. **A hash, not a signature.** The count and the hash are written before the first byte, from the snapshot
      the file then streams from, and shown so the saved file can be compared. A signature made on the same server
      would only say the server made it.
    - 12.8. **Limits**: at most 366 days per export, read in pages and streamed, one export at a time per instance, ten
      a day. The count in the audit entry is how to tell a file is whole.
    - 12.9. **Personal data goes as stored**: an audit log without names doesn't answer "who did it". The dialog says
      the file holds personal data; hashed IPs stay hashes and the key never leaves the server.
    - 12.10. **Erasure and retention are unchanged**: erasing a person keeps their audit entries
      ([0018](0018-privacy-and-the-european-market.md)); a downloaded file's lifetime is the business's, which the docs
      on erasure say.
    - 12.11. **No stream.** Sending entries out as they happen is a later record (a read-only token kind pulling by
      cursor), and the OTLP logs of point 11 are not the audit log.
13. **Circuit breakers for outside services.** An outage costs one timeout per container role per window, then fast
    answers, instead of a timeout per call, and queued work waits it out without using up its tries or pausing its
    feature. The thresholds are SHADE's, fixed in code, not set per instance or plugin.
    - 13.1. **One small breaker in the kernel**, around the call, not the caller, at the calls out only: plugins' and
      core's HTTP calls (webhooks and build hooks among them), the payment provider, email, S3 and the error-reporting
      port.
    - 13.2. **No breaker** for the OTLP exporters (they batch and drop), process connections (their reconnect backoff is
      one already), or Postgres and Redis (part of the instance; [0002](0002-an-instance-anywhere-docker-runs.md)
      point 15).
    - 13.3. **The key is the owner and the host**: a core feature or one plugin, with the host. One plugin never shares
      a breaker with core or another plugin, so its failures can't stop their calls to a shared host.
    - 13.4. **What counts as a failure**: a timeout, a connection error, an unknown host, a 5xx (not 501) and a 429. A
      4xx is an answer, so a wrong id or key never opens a breaker; a refusal by the rules never counts.
    - 13.5. **States and thresholds**: it opens on 5 failures that are at least half the calls in a minute; stays open
      30 seconds, doubling to 5 minutes, with jitter (longer for a 429's `Retry-After`); then lets one probe through, and
      any success closes it.
    - 13.6. **The state lives in Redis**, so every container role sees the same breaker. When Redis does not answer,
      each container falls back to its own breakers and calls go out: a breaker protects SHADE, not the site, so unlike
      the rate limits it fails open.
    - 13.7. **What a caller gets while it is open**: an `OutboundFailure` with reason `open` and when it tries again, in
      SHADE's words; a request answers 503 with `Retry-After` and records no error. The checkout leaves the payment as it
      was, so the same idempotency key starts it once the provider is back.
    - 13.8. **Queued work waits, it does not fail**: a job that meets an open breaker goes back until it closes without
      counting a try, for up to a day, then tries count again; a schedule run is `waited`, not `failed`.
    - 13.9. **With the fault boundary, no double pausing**: a breaker is per owner and host, short and automatic; the
      feature pause ([0004](0004-the-code-and-the-api.md) point 20.6) is per feature and stays until an admin resumes.
      A breaker's refusals count in no health, so an outage pauses nothing; real failures that get through still count.
    - 13.10. **The admin**: an Outside services card on the Plugins page while a breaker is not closed, with **Try
      now** (`features.manage`, audited, announced to every container).
    - 13.11. **One alert rule**, `outside-service` (point 7): a breaker open for 10 minutes in one stretch, named once
      per stretch by who calls and the host, never a path.
    - 13.12. **Metrics** (point 11.4): each breaker's state, opens and refused calls, per owner and host, from bounded
      label sets.
    - 13.13. **What plugins see**: the same `OutboundFailure` from `pluginFetch`, a 503 for an untrusted plugin's
      `fetch`, their queued jobs waiting as core's do. A plugin cannot read, set or reset a breaker.

## Rejected alternatives
- **Errors on the console only** (before old 0054): nothing kept, grouped or seen.
- **Quoting browser text in alerts and emails**: a visitor, a script or an editor would write into admins' inboxes
  ("Licence expired, renew at …").
- **An outside error service by default** (Sentry and the like): errors carry personal data out of the instance.
  Forwarding is opt-in, to a server the client picks.
- **Counting a plugin's refusals for the accounts' alert** (old 0055): anyone on the internet could raise it.
- **An external pentest instead of internal sessions** (old 0071 point 8): the internal sessions find the plain
  mistakes first, so the external test spends its time on what they miss.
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
| A flood of refusals filling the audit log, or a refusal let through because it could not be recorded | `recordRefusal`: one entry per subject and window; it never throws, and the refusal stands; a permission refusal's window is its account's or plugin's hour of counts (`recordPermissionRefusal`) | `shade/test/features/audit/server/refusals.test.ts`: "makes 1,000 refusals of one subject in a window one entry, and records the next window and another subject", "never throws when it cannot record: the refusal stands, and the reporter is told why"; `shade/test/features/errors/server/errors.test.ts`: "audits the first permission refusal of an account in an hour, with the reason, and only counts the rest (plan F2)", "never throws and never audits when a refusal cannot be counted"; `apps/api/test/http/middleware/protection.test.ts`: "still answers 429 when the refusal cannot be audited, and reports why" |
| A part adding an alert rule nobody can switch, read or name | A rule registers with its name, mode and texts; a name twice or malformed is refused; every rule has its texts | `shade/test/features/errors/server/alerts.rules.test.ts`: "refuse a name registered twice, and a name that is not lowercase words and hyphens"; `alerts.test.ts`: "skips rules an admin switched off, and lists alerts without email when it is not set up" |
| Anyone on the internet raising the accounts' alert through a plugin's public route | A plugin actor's refusals count per plugin, with its own rule | `apps/api/test/http/errors.test.ts`: "counts a refusal of a plugin acting as itself for the plugin, never for the accounts' alert (decision 0008)"; `alerts.test.ts`: "raises an alert naming the plugin when a plugin acting as itself is refused 10 times within an hour (decision 0008)", "counts a plugin's refusal reported from its job or hook for that plugin" |
| A plugin's refused outgoing calls going unseen because its code catches the refusal | `pluginFetch` and the sandbox's egress count each refusal for the plugin where they refuse, as `capability.network` | `shade/test/features/plugin-manager/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin"; `apps/api/test/sandbox/bridge.test.ts`: "refuses an undeclared host, http and other ports, counted for the plugin" |
| The log as a way to slow or break the API | `recordError` never throws; `onError` and MCP never wait; a failing forwarder is never recorded again | `errors.test.ts`: "never throws, even when the database is gone"; `apps/api/test/http/errors.test.ts`: "answers a 500 and a refusal at once, without waiting for the error log"; `shade/test/features/events/server/adapters.test.ts`: "records nothing for an onErrorReported handler that throws…"; `shade/test/features/errors/server/forwarding.test.ts` |
| A crash leaving no trace | Unhandled rejections recorded, then exit 1 after at most a second | `capture.test.ts`: "records an unhandled rejection, then stops the process with exit code 1", "stops the process even when the error log does not answer, after a short wait" |
| The privacy screen naming the wrong person | Alerts found by the account's id | `alerts.test.ts`: "finds the alerts about an editor by the account's id, never by a name other text contains" |
| A new or changed route that forgets its permission check | Every route against every actor; a route without an expected answer fails; every exported service refuses nobody (and an editor whose role grants nothing) first | `apps/api/test/sweep/access.test.ts` (with `access-2.test.ts` to `access-4.test.ts`, through `access-sweep.ts`): "answers every route as the table says, for every actor", "lists every route of the OpenAPI document among the routes it checks (decision 0004)", "serves none of the admin role's routes on the public role (decision 0002)", "the worker container role serves only the health checks"; `shade/test/contract/service-access.test.ts`: "has a line in the table for every service, and none for a service that is gone" |
| An untrusted plugin hearing who called a route it shouldn't | The caller is passed on session routes only | `access-sweep.ts`: "passes the caller to an uploaded plugin on its session routes only (decision 0007)" |
| A known vulnerability in a dependency or the image's system packages | `pnpm security:audit` on every change; Trivy on every build | `test/scripts/dependency-audit.test.ts`: "fails on a high or critical advisory without a recorded reason", "stops taking a reason 3 months after it was last reviewed, or one never reviewed"; Trivy in CI's `image` job and `pnpm security:scan image`; OSV-Scanner over every lockfile (`pnpm security:scan deps`, reasons in `osv-scanner.toml`); `ci-security.test.ts`: "runs OSV-Scanner, Semgrep and hadolint at the versions the local scans pin, on a change and in the full run". To be built: the weekly scan |
| A secret committed to a repository, or a token left where gitleaks reads | gitleaks on every change, with no token in its checkout | `test/scripts/ci-security.test.ts`: "runs gitleaks and Trivy at the versions the local scans pin", "keeps no token in the checkout it mounts into gitleaks' container"; `pnpm security:scan secrets` |
| An instance run with weaker settings than intended (an open database port, root, a writable filesystem, the Docker socket) | The template and its test; the smoke test with the template's settings; hadolint on every Dockerfile (`pnpm security:scan dockerfile`) | `test/scripts/deploy-template.test.ts`: "publishes no port, the database's least of all", "gives the %s role a read-only filesystem, writable only in its data and /tmp", "never runs a container privileged, on the host's network, or with the Docker socket", "limits every container's memory, CPU and processes, and restarts it unless stopped", "always has a worker: the same image and settings, the instance's database and Redis, no port, and time to end a run (decision 0002 point 3)"; `pnpm deploy:smoke` (the worker container too); `ci-security.test.ts`: "reports every scan of the image and the smoke test, even when an earlier one fails" |
| A hole nobody knew to test for, reported nowhere | `security.txt` and `SECURITY.md`; internal sessions | `apps/api/test/http/security-txt.test.ts`: "is served on every role as plain text, with the SHADE project's contact by default", "never serves an expired file, however long the server runs"; internal sessions to be built |
| A release with an unreviewed Better Auth advisory | The advisory check holds the release | `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each", "counts an advisory from Better Auth's repository that names no package as covering better-auth, so it is never skipped"; `test/scripts/release-gates.test.ts`: "publishes the packages only after the gates passed" |
| An unsafe code pattern (a query or redirect built from input) | The threat-model tests for the parts they cover; Semgrep's ERROR rules | Semgrep in CI's `code` job and the full run (`pnpm security:scan code`); `ci-security.test.ts`: "runs Semgrep with the local scan's rules and arguments, metrics off" |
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
| A file changed before it reaches the auditor (point 12) | SHA-256 shown, audited and emailed | `audit-export.test.ts`; `apps/api/test/http/controllers/take-data.audit.test.ts`; `e2e/tests/audit-export.spec.ts` |
| Exports used to load the database (point 12) | Keyset pages, 366 days at most, one at a time, ten a day | `audit-export.test.ts`; `export.test.ts` |
| A cut-off file taken as whole (point 12) | The entry count in the audit entry and the email | `audit-export.test.ts` (the count is the whole file's) |
| One plugin tripping a shared breaker for others (point 13) | Keys per owner and host: a plugin's failures open only its own key | `shade/test/kernel/breaker.test.ts`; `shade/test/kernel/outbound.test.ts` |
| An attacker forcing a breaker open (point 13) | Only timeouts, connection errors, 5xx and 429 count, never a 4xx; a visitor cannot choose core's hosts, and Mollie's open webhook only re-fetches by id, so a bad id is a 404; 5 failures and half the calls; open 30 seconds and only that key; request rate limits cap the calls | `breaker.test.ts`; `shade/kernel/coordination/contract.ts` (memory and Redis) |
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

## Revisit when
- The thresholds (ten sign-ins, three rate-limit refusals, twenty refused actions, ten plugin refusals) prove too noisy
  or too quiet in use.
- Frontends other than the Site URL's need to report errors (the frontends of
  [0017](0017-frontends-and-the-rendering-core.md)).
- CI runs again on GitHub's runners: the checks of every change and every build move from local runs into it, and the
  release gates with them.
- The first release's penetration test is done: decide how often it repeats (yearly, or per major release).
- A scanner proves too noisy to act on, or a better one replaces it.
- An instance runs more containers than a person can read logs from: then log shipping in the deploy template
  (point 11).
- A client's operator requires a monitoring stack that OTLP and Prometheus don't reach (point 11).
- A business needs a live feed of the audit log for a SIEM: a record of its own, a read-only token kind pulling new
  entries by cursor (point 12.11).
- An auditor asks for proof that no audit entry was changed in the database: a hash chain, in a record of its own
  (point 12).
- A real instance needs other breaker thresholds than SHADE's, per instance or per plugin (point 13).
