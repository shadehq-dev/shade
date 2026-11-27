# Kernel: error messages, logs, traces, metrics and circuit breakers

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes. The kernel's other parts are described where they are used (the features' READMEs) and in
`kernel/db/migrations/README.md`; this page holds what decision 0003 point 19 and decision 0018 points 11 and 13 decide, as built.

## Error messages by key (decision 0003 point 19)

- **Keyed errors (19.1).** `errors.ts`: each helper (`validation`, `forbidden`, `notFound`, `conflict`,
  `unauthorized`, `rateLimited`) takes `{ key, params }` (`MessageKey`) first, then the English sentence:
  `validation({ key: 'retention.atLeastDays', params: { days: 30 } }, 'At least 30 days')`, `validation` with its issues
  after the sentence. Each VALIDATION issue (`ValidationIssue`) may carry the same: an issue gives its key right after
  its message, a zod refinement in its params (`params: { key }`), which `fromZodError` carries onto the issue; zod's
  own checks with a message (`.regex`, `z.url`, `z.literal`, `.min`) are refinements so they can. A helper called with
  nothing (`notFound()`, `rateLimited()`) says its own sentence by its `common.errors` key; "Invalid input" is
  `validation(INVALID_INPUT, 'Invalid input', issues)`, and `fromZodError` keys it too. The API sends the key beside
  the message (`apps/api/README.md`, "Errors").
- **The admin (19.2).** `apps/admin/app/utils/api-error.ts` (`apiErrorMessage`, `apiFormErrors`) translates by key
  (`t(key, params)`) from the feature's own `admin/locales` or a plugin's texts, and falls back to the sentence
  otherwise. Two stored outcomes with a value (a build hook's and a webhook's redirect) keep their patterns
  (`MESSAGE_PATTERNS`): they are stored sentences, not errors thrown.
- **Plugins (19.3).** Keys under the plugin's own name (`<plugin>.errors.…`), from its admin texts;
  `checkPluginTexts` (`shade/plugin-sdk/tools/texts.ts`) checks a plugin's keys are its own (`<plugin>.`, camel-cased)
  and in its texts. A plugin's `errors.nl.json` by sentence keeps working until 1.0.
- **Core's keys (19.4).** The features' `<feature>.errors`, the shell's `common.errors` (what several parts say:
  "Invalid input", "Not found", "Required"…), `api.errors`, and the packages the website plugin passes on:
  `tree.errors`, `styles.errors`, `interactions.errors` and `expressions.errors`. Core's `errors.nl.json` is gone. The
  sandbox bridge's answers to a plugin's code stay sentences.
- **Tests.** `apps/admin/test/checks/messages.test.ts` (every error key the API sends in English and Dutch; no fixed
  sentence without its key), `shade/plugin-sdk/test/tools/texts.test.ts`, `apps/api/test/http/errors.test.ts`.

## Logs, traces and metrics (decision 0018 point 11)

- **The request id (11.1).** It lives in the request's async context (`AsyncLocalStorage`, `kernel/log-context.ts`:
  `runWithRequestId`, `currentRequestId`) and on the `ServiceContext` as `requestId`. The API's first middleware
  (`apps/api/src/http/middleware/request-log.ts`) sets `c.var.requestId` and `X-Request-Id` and runs the request in the
  id. A queued job stores it (`queue_outbox.caused_by`, `causedBy` in the payload) and its handler and `giveUp` run under
  it; hooks and thread tasks get it; an outgoing webhook sends it as `X-Request-Id`; the error log's server-side samples
  carry it. A schedule run and a process start an id of their own. An incoming `X-Request-Id` is kept only with
  `SHADE_TRUST_PROXY_IDS=true` and when it is 1 to 64 letters, digits, `-` and `_`; otherwise a new one is made.
- **Structured logs (11.2).** `kernel/log.ts`: `log.debug|info|warn|error` and `loggerFor(plugin)`. One JSON object per
  line: `time`, `level`, `msg`, `role`, `version`, `requestId`, `plugin`, then the fields, and `traceId` and `spanId`
  while a span is active; `debug` and `info` on stdout, `warn` and `error` on stderr. The writer is a port
  (`configureLog`), so tests read it. The request line has `method`, `route` (the pattern, `unmatched` for a catch-all),
  `status` and `durationMs`. `SHADE_LOG_FORMAT=text` writes readable lines for development. The logger replaced
  `hono/logger` and the prefixed `console.*` calls in `apps/api/src` and core's server code; CLI scripts and the refusal
  of an invalid environment keep their human output. Trusted plugins get `ctx.log` (`PluginLogger`). With an exporter
  set, each line also goes as an OTLP log record with its trace ids. An untrusted plugin's sandbox output is logged under
  its name.
- **Traces (11.3).** `kernel/trace.ts` (`span`, `currentTraceId`, `currentTraceParent`, `parseTraceParent`,
  `traceFor`); without a driver a span is only the work. With `OTEL_EXPORTER_OTLP_ENDPOINT` (and
  `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_SERVICE_NAME`), `apps/api/src/telemetry/start.ts` loads `telemetry/otel.ts` by a
  dynamic import and sends spans and logs over OTLP/HTTP; nothing in the kernel or the admin's import graph imports
  OpenTelemetry. Spans: each request (route pattern, status), each database transaction (`db.transaction`, never SQL or
  values; Drizzle's tracing stays off), each queued job and giving up, each schedule run, each process start, restart
  and stop, each hook run, each thread task, each call through `kernel/outbound.ts` (host and status only), and for
  plugins every call through `ctx` (`ctx.fetch`, each `ctx.db` query by kind, `ctx.kv`, `ctx.queue enqueue`) with
  `plugin` set. Trusted plugins get `ctx.trace` (`PluginTrace`): names and attributes scrubbed, at most 20 attributes.
  A queued job's span is a trace of its own linked to the request that queued it (`queue_outbox.trace_parent`). An
  incoming `traceparent` is continued only under `SHADE_TRUST_PROXY_IDS` and when valid. A span records an error's class
  only.
- **Metrics (11.4).** `GET /metrics` in the Prometheus text format 0.0.4 (`apps/api/src/metrics/server.ts`) on
  `SHADE_METRICS_PORT` (off when empty; the deploy template never publishes it), behind `SHADE_METRICS_TOKEN` (at least
  32 characters, required with the port) compared in constant time; 404 for any other path, 405 for another method.
  Every container role serves it about itself, labelled with its `role`. The registry is `kernel/metrics.ts` (no
  dependency): every label declares its values (a list, a live set, the installed plugins, or a length cap for route
  patterns), and any other value counts as `other`. Scrape-time collectors run in parallel with 2 seconds each, and
  `shade_collector_up` says which answered. Measured: requests by method, route pattern and status with durations;
  queued jobs done, retried, postponed and given up; schedule runs `ok`, `waited` or `failed`; thread tasks by outcome
  and duration; the breakers; the backups; the database and Redis up; process memory; the event loop's delay; processes
  by state; and on `worker` and `all` only, queue depth, waiting jobs and the oldest job's age per queue, error groups
  opened in the last hour and plugin health. The database pool's connections are not measured (postgres.js keeps none to
  read). Job and schedule counters are per container and start over at a restart.
- **The error-reporting port (11.5).** `ErrorReporter` (`ctx.errorReporter`, `kernel/ports.ts`): after an error is
  stored, its scrubbed fields (`ReportedError`: the group's id, source, plugin, name, message, stack, request id,
  version, `server` or `browser`, the occurrence; no path, method, scope or counts) go to `SHADE_ERROR_REPORTING_DSN`
  (`https://<key>@<host>/<project>`, http only for localhost; a bad one is refused at start without printing it), with
  `SHADE_ERROR_REPORTING_ENVIRONMENT`. The sender (`apps/api/src/error-reporting/sentry.ts`) posts a Sentry envelope
  with `fetch`: no user, request, server name or breadcrumbs; redirects refused; at most ten sends in flight. Site
  errors go only with `SHADE_ERROR_REPORTING_SITE=true`. The order with the forwarding plugin is
  `features/errors/server/forwarding.ts` (its README): a 5-second limit for the plugin, `ERROR_SEND_TIMEOUT_MS`
  (5 seconds) for the port, a failing send a warning at most once a minute, never recorded. The official plugin
  `shade-plugin-error-forwarding` (capability `network` only) has a default and an optional second server (an address
  setting and a secret DSN each), an environment name, browser errors kept in the instance by default, extra scrubbing,
  per rule a sample rate and fields to drop, and up to 20 ordered rules by source and plugin; it answers `declined` for
  "don't forward", a missing DSN or a browser error left to the port, `kept` for one kept in or sampled out, and throws
  on a non-2xx answer.
- **Privacy (11.6).** `kernel/scrub.ts` (`scrub(text, max, { strict: true })` also hides IBANs, UUIDs and long numbers, keeping dates; error forwarding uses it, and the SDK exports it) runs over every message and every text in a log line's fields; a field named
  like a body, headers, a cookie, a token, a secret, a password, an email address, an IP address, an address, a query,
  a session or a user is written `[redacted]` (`isPrivateField`); depth, list length and text length are capped; a line
  that can't be written is dropped. Plugins' log lines and span attributes pass the same rules. The settings that send
  something out are read in `apps/api/src/config.ts` only.
- **Not in the admin (11.7).** The docs (`content/2.run/7.logs.md`) give the settings, a Prometheus scrape config and a
  GlitchTip setup. The deploy template carries the metrics port as a comment only; `SHADE_LOG_FORMAT`,
  `SHADE_TRUST_PROXY_IDS`, the `OTEL_*` and error-reporting settings are in `.env.example` and the docs.

## Circuit breakers (decision 0018 point 13)

- **The calls out it wraps (13.1).** `kernel/breaker.ts` (`throughBreaker`), around the call, not the caller:
  `guardedFetch` (`kernel/outbound.ts`, 10 seconds and 5 MB per call, every hop checked; so `pluginFetch`, the sandbox's
  egress, webhooks, queued with 5 retries from 1 minute, and build hooks, never retried), the payment provider (Mollie,
  10 seconds, inside the checkout's request), the email drivers (Brevo, 15 seconds; SMTP, 10 to connect and 20 on the
  socket; a failed first send is queued, 4 retries from 1 minute), the S3 client for media and backups (30 seconds per
  attempt, 3 attempts, which count as one failure) and the `ErrorReporter` port. The rules and the in-memory breakers
  are `kernel/coordination/breakers.ts`; `OutboundFailure` and `OutboundRefusal` are in `kernel/outbound-errors.ts`.
  The outbound rate limit (`kernel/outbound-limit.ts`, decision 0011 point 13) is checked before the breaker, which never
  sees a throttled call.
- **Keys (13.3).** `<owner>:<host>[:port]`; the owner is `payments`, `email`, `media`, `backups`, `webhooks`,
  `content-delivery`, `errors` or `plugin:<name>`. A plugin has at most 50 keys; past that its least used key is dropped.
  `guardedFetch` requires an `owner`; a call that follows redirects counts for the first host.
- **Failures (13.4).** An answer over 5 MB is an answer; a call the caller stopped and an open breaker's own refusal
  are not counted. SMTP is judged by `judgeSmtp` (`features/email`): no connection, a time-out or a 421 is a failure.
- **States (13.5).** A fixed 60-second window from its first call; open for `min(30 s × 2^(n−1), 5 min)` plus up to 20%
  jitter, n the opens in this stretch, or a 429's `Retry-After` (seconds or a date) when longer, up to 5 minutes. The
  probe holds a lease for the call's own timeout (10 seconds for `guardedFetch` and Mollie, 15 for Brevo, 30 for SMTP,
  three times 30 for S3). Only the probe's failure opens it again; a call that left before it opened and fails late
  changes nothing. The stretch's start (`since`) stays through reopenings.
- **Redis (13.6).** A `Breakers` port beside `Counters` and `Leases`, with a Redis driver
  (`apps/api/src/redis/breakers.ts`, two Lua scripts, the numbers passed in from the kernel) and an in-memory one, held
  to one contract (`kernel/coordination/contract.ts`), set once at start (`useBreakers`, in `bootstrap/start.ts` and each
  plugin process's thread). A container refuses on its own only for a breaker it has seen open, until that time. A
  closed breaker is kept with its window, an open one 15 minutes past its time. Without Redis, a warning at most once a
  minute.
- **Answers (13.7).** "SHADE stopped calling api.mollie.com after repeated failures; it tries again at 14:32 UTC" (UTC:
  the server does not know the reader's time zone); the key `common.errors.outsideServiceOpen`, or the service's own
  (`payments.errors.unavailable`), decision 0003 point 19. A first email send is queued as before; a build hook fails
  the rebuild at once.
- **Waiting (13.8).** `WorkQueue.postpone` keeps the attempt and sets `postponedSince` the first time; nothing goes to
  the error log, a webhook or form delivery row goes back to `queued`, a queued email's log entry keeps its attempts,
  and `giveUp` does not run. After 24 hours of postponing, tries count again. `runQueuedJobs` (tests and the console)
  never gives up a job for an open breaker. A form submission an admin sends again by hand is not queued work: there an
  open breaker is a failed try.
- **The admin (13.10).** `features/health` (its README): the card, `GET /api/outside-services`,
  `POST /api/outside-services/retry`, `breakers.reset`, the `breakers` channel and `forgetOpenBreakers`.
- **The alert (13.11).** `OUTSIDE_SERVICE_ALERT_MS` in `features/errors/server/alerts.ts`: a breaker whose tenth minute
  of one stretch falls in the check's window, with who calls, the host, the minutes and the last failure.
- **Metrics (13.12).** `shade_breaker_state{owner,host}` (0 closed, 1 half-open, 2 open, as this container last saw it),
  `shade_breaker_opens_total{owner,host}` and `shade_breaker_refused_total{owner,host}`; `owner` at most 64 values,
  `host` the first 50 hosts, then `other`. The `outbound` span is marked `breaker: open` when refused.
- **Plugins (13.13).** `OutboundFailureReason` has `open`; an untrusted plugin's `fetch` answers 503 with `Retry-After`
  and `{ error: { code: 'UNAVAILABLE', reason: 'open', retryAt } }`. A plugin's open breakers show on its health card
  and never change its badge.

## Tests

- `apps/api/test/http/middleware/request-log.test.ts` — request ids, `traceparent`, nothing personal in any span or log
  record; `shade/test/kernel/scrub.test.ts`; `shade/test/kernel/metrics.test.ts`; `apps/api/test/metrics/server.test.ts`;
  `apps/api/test/config.test.ts`; `apps/api/test/error-reporting/sentry.test.ts`.
- `shade/test/kernel/breaker.test.ts`, `shade/test/kernel/outbound.test.ts`, `shade/test/kernel/coordination/breakers.test.ts`,
  the contract in `shade/kernel/coordination/contract.ts` (memory and Redis), `shade/test/kernel/queue/consumer.test.ts`,
  `shade/test/features/webhooks/server/webhooks.test.ts`,
  `e2e/tests/outside-services.spec.ts`.
