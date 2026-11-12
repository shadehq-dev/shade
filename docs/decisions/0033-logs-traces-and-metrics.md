# 0033 — Logs, traces and metrics

**Status: Accepted** (11 November 2026; proposed 9 November 2026); points 1 to 5 built, and the forwarding plugin of 0019 point 8 (`shade-plugin-error-forwarding`). Dimitri answered its questions on 11 November 2026. Builds on [0019](0019-errors-alerts-and-security-testing.md) (point 2, the
error log and what it scrubs; point 3, where errors are caught; point 8, forwarding), [0018](0018-privacy-and-the-european-market.md)
(point 3, privacy by default) and [0002](0002-an-instance-anywhere-docker-runs.md) (point 3, the container roles; the
deploy template). Once accepted, it amends [0019](0019-errors-alerts-and-security-testing.md) (points 3 and 8),
[0018](0018-privacy-and-the-european-market.md) (point 3, what may leave an instance) and
[0002](0002-an-instance-anywhere-docker-runs.md) (the deploy template's settings) in the pull requests that build it.
Points 1 to 5 are built (11 November 2026, [As built](#as-built-11-november-2026)); the forwarding plugin was built after (step e below).

## Context
What an operator sees of a running instance today:
- **A request id**: Hono's `requestId()` middleware on every request (`apps/api/src/bootstrap/app.ts`), on the
  context as `c.var.requestId` (`apps/api/src/http/env.ts`) and sent back as `X-Request-Id`. It keeps an incoming
  `X-Request-Id` of up to 255 letters, digits, `_`, `-` and `=` from anyone, and otherwise makes a UUID. It reaches the console
  line of a 500 and the error log's sample (`apps/api/src/http/errors.ts`; [0019](0019-errors-alerts-and-security-testing.md)
  point 2). Nothing else carries it: a queued job, a hook, a schedule run or a thread task started by the request
  doesn't know it.
- **Logs**: Hono's `logger()` (`hono/logger`, same file) writes a plain text line per request without the request id;
  the rest is `console.info` and `console.error` with a prefix (`[shade]`, `[worker]`, `[plugins]`, `[openapi]`).
  Nothing is structured, so a log collector can't filter by role, plugin or request.
- **Errors**: the error log in Postgres (`shade/features/errors`), with scrubbing (`scrub`,
  `shade/features/errors/server/fingerprint.ts`) and the Errors screen. Forwarding to a self-hosted GlitchTip or Sentry
  is planned as an official plugin listening on `onErrorReported` (point 8 there), to be built.
- **Metrics**: none for core. The only metrics are client services' samples, read from the shade-services host
  (`GET /api/services/:name/metrics`, `apps/api/src/routes/api.ts`, `apps/api/src/orchestrators/host.ts`,
  `shade/features/services/shared/services.ts`). Core's view of itself is `/health` (Redis, and on the worker the
  database; `apps/api/src/routes/web.ts`), the worker's heartbeat (`GET /api/health/worker`) and each plugin's health
  (`shade/features/plugin-manager/server/health.ts`).
- **Traces**: none. No package in the repository depends on OpenTelemetry, a Prometheus client, Sentry's SDK or a
  logging library.

That is enough while one developer watches a few instances. It is not enough to answer "why was this request slow",
"is the queue falling behind" or "which plugin's hook made the publish take four seconds" across many instances.

## Decision
1. **One request id through everything a request starts.** The request's id is kept in the request's
   async context (Node's `AsyncLocalStorage`) and on the `ServiceContext`, and travels with the work the request
   causes: a queued job stores it (as `causedBy`) and runs with it, hooks and thread tasks get it, an outgoing webhook
   sends it as a header. A schedule run or a process gets an id of its own. An incoming `X-Request-Id` is kept only when
   the operator says the proxy in front is theirs (`SHADE_TRUST_PROXY_IDS`, with `traceparent` in point 3) and it is at
   most 64 letters, digits, `-` and `_`; otherwise a new one is made, so a visitor can't choose the id their request is
   logged under.
2. **Structured logs.** Every log line is one JSON object on stdout: time, level, message, container role, version,
   request id, and where it applies the plugin, the route's pattern (`/api/v1/user/:plugin/*`, never the path with ids),
   the status and the duration. A small logger in the kernel (a port, so tests can read it) replaces `hono/logger` and
   the bare `console.*` calls; `SHADE_LOG_FORMAT=text` keeps today's readable lines for development. What would go in
   the error log's sample goes through the same `scrub`.
3. **Traces through OpenTelemetry, off until an operator sets an exporter.** With `OTEL_EXPORTER_OTLP_ENDPOINT` set,
   SHADE sends spans over OTLP/HTTP for: each request (route pattern, status), each database transaction (the
   service's name, never the SQL's values), each queued job and schedule run, each thread task, each process start,
   restart and stop, each hook run, each call out through `kernel/outbound.ts` (host only). A queued job's span links to
   the request that queued it. An incoming `traceparent` header is honoured only under the same setting
   (`SHADE_TRUST_PROXY_IDS`); otherwise every request starts a new trace. Without the setting
   nothing is loaded and nothing leaves the instance.
4. **A Prometheus endpoint for the operator.** `/metrics` in the Prometheus text format, on a port of its own
   (`SHADE_METRICS_PORT`, off by default) that the deploy template never publishes and never gives a domain, and
   behind a bearer token (`SHADE_METRICS_TOKEN`) as well. Every container role serves it about itself: requests by
   route pattern and status with their durations, the database pool, Redis up or down, queue depth and the oldest job's
   age per queue, jobs done, retried and given up, schedule runs by outcome, processes by state, thread tasks by
   outcome and duration, plugin health, error groups opened in the last hour, and the event loop's delay and memory.
   Labels are from fixed sets (role, route pattern, plugin name, queue, status); never an id, a path with ids, an
   address or anything a visitor typed.
5. **An error-reporting port, off by default.** A kernel port, `ErrorReporter`, next to `recordError`: after an error
   is stored, its scrubbed group (name, message, stack, source, plugin, request id, version) may also go to a
   Sentry-compatible endpoint, a self-hosted GlitchTip or Sentry, set by `SHADE_ERROR_REPORTING_DSN`. Browser
   errors from sites go only when the operator says so as well (`SHADE_ERROR_REPORTING_SITE=true`), as point 8 of
   [0019](0019-errors-alerts-and-security-testing.md) already asks. The error log stays the record; the port only
   copies, never waits, and a failing send is logged once and dropped.
6. **Privacy rules for all three.** No personal data in logs, traces, metrics or reports: never a request or answer
   body, a header, a cookie, an IP address, an email address, a user's or team member's id or name, a query string or
   a token. Plugins' log lines and span attributes pass the same scrubbing. Every setting that sends something out
   names a host the operator chose; the docs say it must be in the EU or the client's own
   ([0018](0018-privacy-and-the-european-market.md) point 3) and that the client must know of it.
7. **Not in the admin.** Dashboards, retention and alerting on these signals are the operator's tools (Grafana,
   Prometheus, a log collector). The admin keeps its health views and the Errors screen.

## Rejected alternatives
- **A built-in dashboard in the admin**: a second monitoring system to build and keep, inside the thing being watched;
  it would go down with it.
- **Metrics on the public address**: even read-only, they tell an attacker what runs and how busy it is; a port that
  stays inside the network, with a token, costs nothing.
- **Pushing metrics (StatsD, OTLP metrics) instead of a pull endpoint**: possible later through the same exporter;
  Prometheus' pull is what most self-hosted setups already have and needs no outside address.
- **A hosted APM service as the default**: an instance must run with no outside service
  ([0001](0001-what-shade-is.md) point 7); everything here is off until the operator points it somewhere.
- **Keeping forwarding a plugin only** ([0019](0019-errors-alerts-and-security-testing.md) point 8): a plugin can't see
  errors from start-up, from the plugin loader or from a container whose plugins don't load, which are the ones an
  operator most needs to hear about.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| Anyone reading `/metrics` and learning what runs and how busy it is | Off by default; its own port, never published or routed; a bearer token compared in constant time | `apps/api/test/metrics/server.test.ts` |
| Personal data leaving the instance in logs, spans or reports | No bodies, headers, cookies, addresses or ids; route patterns only; `scrub` on every message; a test that sends personal data through a request and finds none of it in the output | `apps/api/test/http/middleware/request-log.test.ts` ("exports nothing personal: no path, query, header, cookie, body or address in any span or log record"); `shade/test/kernel/scrub.test.ts` |
| A forged `X-Request-Id` or `traceparent` writing into logs (log injection) or joining someone else's trace | Incoming ids and `traceparent` ignored unless the operator trusts the proxy, and then checked for length and characters | `apps/api/test/http/middleware/request-log.test.ts` ("ignores an incoming X-Request-Id unless the proxy in front is trusted", "keeps a valid incoming id where the proxy is trusted, and replaces an invalid one", "starts a new trace for every request, ignoring a traceparent, unless the proxy is trusted", "continues a valid traceparent where the proxy is trusted") |
| A plugin or visitor blowing up metrics' memory with labels | Labels from fixed sets only; plugin names from the installed list | `shade/test/kernel/metrics.test.ts` |
| An exporter or DSN pointed somewhere by a plugin | Set only through the environment (`config.ts`); plugins can't change it | `apps/api/test/config.test.ts` ("error reporting settings") |

## Consequences
- An operator can follow one request through the API, the queue and a plugin's hook, and see a queue falling behind
  before a client notices.
- `console.*` disappears from core and the API in favour of the logger; the lint rule for it follows.
- The deploy template and the docs (*Run SHADE*) gain the optional settings, with an example Prometheus scrape config
  and a GlitchTip setup.
- Point 5 replaces the forwarding plugin of [0019](0019-errors-alerts-and-security-testing.md) point 8 for server-side
  errors; `onErrorReported` stays for plugins that want to do something else.
- About a week of work with tests: points 1 and 2 first (no dependency), then 4, then 3 and 5.

## Answered (11 November 2026)
- Dependencies: OpenTelemetry's packages for traces and logs; error reporting with `fetch` against Sentry's envelope
  format, without `@sentry/node`.
- Everything is logged and traced: every request, job, schedule run, hook, process and thread task, and every call a
  plugin makes through `ctx` (fetch, database, kv, queue) gets a span. Plugins get `ctx.log` and `ctx.trace` now. Logs
  go as JSON to stdout, and also over OpenTelemetry (OTLP) with their trace id when an exporter is set, so a log line
  and its trace join (adds to point 2).
- Both the official forwarding plugin ([0019](0019-errors-alerts-and-security-testing.md) point 8) and the port. The
  plugin, when on, forwards each error with its routing rules as a forwarding provider that answers per error; the
  port sends the error itself when the plugin is off, failed to load, or its send fails or times out. An error goes
  once, and never nowhere (amends point 5 here and 0019 point 8 when built).
- `/metrics` on its own port plus the token, as point 4 says.

## As built (11 November 2026)
Points 1 and 2, with `ctx.log` for plugins (first step of the work; the rest follows in the later steps).

**Request id (point 1).**
- `kernel/log-context.ts`: the id lives in an `AsyncLocalStorage` (`runWithRequestId`, `currentRequestId`) and on the
  `ServiceContext` as `requestId` (`withRequestId`; the API's `baseContext` takes it from the async context).
  `acceptRequestId` is the rule for an incoming `X-Request-Id`: kept only with `SHADE_TRUST_PROXY_IDS=true` and when it
  is 1 to 64 letters, digits, `-` and `_`; otherwise a UUID. The API's first middleware (`http/middleware/request-log.ts`)
  replaces Hono's `requestId()` and `logger()`, sets `c.var.requestId` and `X-Request-Id`, and runs the request in the id.
- A queued job stores the id in `queue_outbox.caused_by` (migration 0035; `enqueue` reads it from the async context),
  the relay puts it in the job's payload (`causedBy`), and the consumer runs the handler and `giveUp` under it, in the
  async context and as `ctx.requestId`. A job nobody asked for from a request gets a new id. Because the job runs in
  the id, the error log (`recordError` falls back to the running id for server-side reports; a browser's report
  keeps none), the logger and an outgoing webhook's `X-Request-Id` header all carry it.
- Thread tasks: `ThreadTaskRun.requestId` goes to the thread, which runs the task in that id. A schedule run (`Scheduler`)
  and a process (its thread) start an id of their own. Hooks run in the async context of what fires them and get
  `ctx.requestId`.

**Logs (point 2).**
- `kernel/log.ts`: `log.debug|info|warn|error(message, fields?)` and `loggerFor(plugin)`; one JSON line (`time`, `level`,
  `msg`, `role`, `version`, `requestId`, `plugin`, then the fields) on stdout (`debug`, `info`) or stderr (`warn`,
  `error`). The writer is a port (`configureLog({ role, format, level, write })`; the API sets role and format at start,
  tests set `write`). `SHADE_LOG_FORMAT=text` writes readable lines. No dependency.
- The request line has `method`, `route` (the pattern, `unmatched` for a catch-all), `status` and `durationMs`; a failed
  request writes `request failed` with the error as well. Every `console.info|warn|error` with a prefix in
  `apps/api/src` and `shade/` server code is the logger now (80 calls); CLI scripts (`console/`, `plugin-sdk/tools`) and
  `loadConfig`'s refusal of an invalid environment keep their human output.
- Privacy (point 6): `scrub` moved to `kernel/scrub.ts` (the error log re-exports it) and runs over the message and every
  text in the fields; a field named like a body, headers, a cookie, a token, a secret, a password, an email address, an
  IP address, an address, a query, a session or a user is written `[redacted]`; depth, list length and text length are
  capped; a line that can't be written is dropped.
- `ctx.log`: `forPlugin` and `asPlugin` set it to `loggerFor(plugin)`; the SDK exports its type `PluginLogger`
  (`contract.json`, with a release note). Untrusted plugins have no `ctx.log` yet: the bridge would need a `log` call with
  its own limits and the `shade` module's types; their sandbox output is logged under their name instead.

**Left for the later steps.** `/metrics` (point 4), the error-reporting port (point 5), a `log` call and a `trace` call
for the sandbox, a lint rule against `console.*`, and the deploy template's settings (`SHADE_LOG_FORMAT`,
`SHADE_TRUST_PROXY_IDS` and the `OTEL_*` settings are in the docs' settings table and `.env.example` only). Worker
threads of processes configure the logger with the container's role and format; a thread task's thread does not write
logs of its own.

### Step b: traces (point 3 and the answers on spans, `ctx.trace` and logs over OTLP)

**The port.** `kernel/trace.ts` is a small port in the kernel, so core and plugins never import OpenTelemetry:
`span(name, attributes, work, options?)` runs `work(handle)` in a span (`handle.set`, `rename`, `fail`; options `root`,
`parent`, `links`, `kind`), `currentTraceId()` and `currentTraceParent()` read the active span, `parseTraceParent` checks a
W3C `traceparent`, and `traceFor(plugin)` makes a `ctx.trace`. Without a driver (the default) `span` is `work()` and nothing
more. The driver is OpenTelemetry in `apps/api/src/telemetry/otel.ts`, loaded by a dynamic `import()` from
`telemetry/start.ts` only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (read in `config.ts` with `OTEL_EXPORTER_OTLP_HEADERS`
and `OTEL_SERVICE_NAME`; exporters get explicit addresses, `<endpoint>/v1/traces` and `/v1/logs`). Nothing in the
kernel or the admin's import graph (`kernel/context.ts` and what it reaches) imports Node or OpenTelemetry. Packages in
`apps/api`: `@opentelemetry/api`, `sdk-trace`, `sdk-logs`, `context-async-hooks`, `resources`, `exporter-trace-otlp-http`
and `exporter-logs-otlp-http`; no auto-instrumentation and no `sdk-node`. Drizzle's own tracing is not on (this version never
loads OpenTelemetry), because its spans would carry query text and values.

**What has a span.** A request (named `GET /route/:pattern`, with the status; a catch-all is `unmatched`; kind server),
`db.transaction` (`inTransaction`), a queued job and a job giving up (`job <queue>`), a schedule run, a process start,
restart and stop, a hook run, a thread task (its span in the API; the thread exports none of its own yet), and a call out
through `kernel/outbound.ts` (`outbound`, the host and the status). For plugins, every call through `ctx` has a span with
`plugin` set: `ctx.fetch`, each `ctx.db` query (`ctx.db select|insert|update|delete|other`, made at drizzle's session, so the
plugin's handle is the same object with another session on it; plain while no exporter is set), each `ctx.kv` call and
`ctx.queue enqueue`. The span names and attributes are fixed words and counts; never SQL, keys, values, paths or ids.

**Jobs and requests.** `queue_outbox.trace_parent` (migration 0036) stores the `traceparent` of the span that queued the
job next to `caused_by`; the relay puts it in the job's payload; the consumer's job span is a trace of its own (a job can run
minutes later) with a link to it. The request id stays the plain join.

**`traceparent`.** Continued only with `SHADE_TRUST_PROXY_IDS=true` and when it is valid (version `00`, lower-case hex of
the right lengths, no all-zero id); otherwise every request starts a new trace.

**`ctx.trace` and logs.** `ServiceContext.trace` is required, like `log`; `forPlugin` and `asPlugin` give plugins
`traceFor(plugin)`: `ctx.trace(name, work, attributes?)` in a child span with `plugin` set, name and attributes passed
through `scrub` and the log's list of private field names (`isPrivateField`, now in `kernel/scrub.ts`), at most 20
attributes. The SDK exports `PluginTrace` and `PluginSpanAttributes` and the testing entry a no-op `trace`. With an
exporter, each log line is also sent as an OTLP log record (its fields as attributes, the active span's ids on it), and the
stdout line gains `traceId` and `spanId` while a span is active.

**Privacy.** A span records an error's class only, never its message or stack. A test sends personal data through a request
(path, query, cookie, authorization, forwarded address, user agent, referrer) and finds none of it in any span, attribute,
event, link, resource or log record (`apps/api/test/http/middleware/request-log.test.ts`).

**Left.** Spans from a process's own thread and a thread task's thread, a `trace` call for the sandbox, sampling settings
(the SDK's default keeps every span of a sampled parent), and spans for the error log's writes and the relay.

### Step c: metrics (point 4)

**The registry.** `kernel/metrics.ts`: no dependency and no Node import. `metrics` is the process's registry
(`MetricsRegistry`); `counter`, `gauge` and `histogram` take `{ name, help, labels }` and give the metric already made
under that name. Every label is declared with the values it may take: a list, a live set (queues, schedules), a function
(the installed plugins) or `{ max }` for names only the code makes (route patterns). Any other value, one over 100
characters or a label left out is counted as `other`, so a visitor or a plugin cannot add a series. `render()` writes
the text format 0.0.4 (`# HELP`, `# TYPE`, escaped label values, `_bucket{le}`, `_sum`, `_count`). A scrape-time number is
a collector (`metrics.collector({ name, gauges, collect, timeoutMs })`): it runs at each scrape in parallel with the
others, with its own time limit (2 s by default); its gauges are replaced whole when it answers and emptied when it fails or
runs out of time, and `shade_collector_up{collector}` says which.

**The endpoint.** `SHADE_METRICS_PORT` (off when empty) and `SHADE_METRICS_TOKEN` (at least 32 characters, required with
the port, refused without a port), read in `config.ts` (`config.metrics`; the refusals have locale keys
`api.errors.metrics*`). `apps/api/src/metrics/server.ts` is a `node:http` server on that port, started in `server.ts` right
after the main server listens and stopped with the runtime at shutdown: `GET /metrics` only (404 for every other path,
405 for another method), `Authorization: Bearer <token>` compared in constant time (both sides hashed with SHA-256, then
`timingSafeEqual`), 401 otherwise, `text/plain; version=0.0.4`. Every container role serves it about itself, with the
constant label `role`. `deploy/compose.yml` says the port is internal only and publishes nothing.

**What is measured.** Counters recorded where things happen: `shade_http_requests_total{method,route,status}` and
`shade_http_request_duration_seconds{method,route,status_class}` (the request-log middleware, the route's pattern,
`unmatched` for a catch-all), `shade_queue_jobs_total{queue,outcome=done|retried|postponed|gave_up}` (`QueueConsumer`),
`shade_schedule_runs_total{schedule,outcome=ok|waited|failed}` (`Scheduler`), the circuit breakers'
`shade_breaker_state{owner,host}`, `shade_breaker_opens_total{owner,host}` and `shade_breaker_refused_total{owner,host}`
(`kernel/breaker.ts`, added by [0047](0047-circuit-breakers-for-outside-services.md) point 12; the `outbound` span
gains `breaker: open` when a call was refused), `shade_thread_tasks_total{plugin,task,outcome}` and
`shade_thread_task_duration_seconds{plugin,task}` (`createThreadTasks`). Gauges read at the scrape
(`apps/api/src/metrics/collectors.ts`, and the worker for processes): `shade_database_up`, `shade_redis_up`,
`shade_process_memory_bytes{kind}`, `shade_event_loop_delay_seconds{stat}` (`monitorEventLoopDelay`, reset at each scrape),
`shade_processes{state}` (the supervisor's `summary()`), and on the `worker` and `all` roles only, because the numbers are the
instance's and every container would repeat them: `shade_queue_jobs{queue,state}` (the queue port's `depth`),
`shade_queue_waiting_jobs{queue}` and `shade_queue_oldest_job_age_seconds{queue}` (`queueBacklog`, one grouped read over the
unfinished jobs), `shade_error_groups_opened_last_hour` (`countErrorGroupsOpenedSince`) and `shade_plugin_healthy{plugin}`
(`listPluginHealth`, as the Plugins page).

**Left out.** The database pool's connection counts: postgres.js keeps none to read, so only `shade_database_up` exists.
Job and schedule counters are per container and start over at a restart. Thread tasks of the thread itself and the
sandbox report nothing of their own.

**Tests.** `shade/test/kernel/metrics.test.ts` (format, escaping, buckets, folding, collectors),
`shade/test/kernel/queue/consumer.test.ts` (job counters), `shade/test/features/queue/server/queue.test.ts` (the backlog),
`apps/api/test/metrics/server.test.ts` (the endpoint, route patterns, privacy, a failing collector) and
`apps/api/test/config.test.ts` (the refusals).

### Step d: the error-reporting port and the forwarding hook (point 5 and the answer on the forwarding plugin; core side)

**The port.** `ErrorReporter` in `kernel/ports.ts` (`ctx.errorReporter`): `{ browserErrors: boolean, send?(error) }`, with
`ReportedError` as what leaves: the group's id, `source`, `plugin`, `name`, `message`, `stack` (scrubbed when stored),
`requestId`, `version`, `reported` (`server` or `browser`) and `occurrence`; no path, method, scope or counts. The error
log's old type of that name, who wrote a sample, is `ErrorAuthor`. `recordError` calls `reportOutside`
(`features/errors/server/forwarding.ts`) after the hook, unawaited; it never throws, each send has a 5 second limit
(`ERROR_SEND_TIMEOUT_MS`), and a failure is a `log.warn` at most once a minute (never recorded in the error log) and dropped.
Browser errors go nowhere unless `browserErrors` (`SHADE_ERROR_REPORTING_SITE`), for the plugin and the port alike.

**The sender.** `apps/api/src/error-reporting/sentry.ts`: a Sentry envelope (header with `event_id` and `sent_at`, an
`{"type":"event"}` item, the event) posted with `fetch` to `<origin>/api/<project>/envelope/` with `X-Sentry-Auth: Sentry
sentry_version=7, sentry_key=<key>, sentry_client=shade/<version>`, redirects refused, a 5 second timeout and at most ten sends
in flight (the rest dropped). The event has `event_id` (a UUID without dashes), `timestamp`, `platform`, `level: error`,
`release: shade@<version>`, `environment` if set, the exception (`type`, `value`, and `stacktrace.frames` when the stack is
V8's, oldest first; any other stack goes in `extra.stack`) and the tags `source`, `plugin`, `role` and `request_id`. No user,
request, server name or breadcrumbs. Settings (`config.ts`): `SHADE_ERROR_REPORTING_DSN` (`https://<key>@<host>/<project>`,
http only for localhost; a bad one is refused at start without printing it, locale key `api.errors.errorReportingDsn`),
`SHADE_ERROR_REPORTING_SITE` and `SHADE_ERROR_REPORTING_ENVIRONMENT`. No `@sentry/*` package.

**The forwarding hook.** The manifest part `errorForwarding: { forward(ctx, error) => Promise<'sent' | 'declined'> }`
(`features/errors/server/manifest.ts`, `PluginErrorForwarding`; SDK `PluginErrorForwarding`, `ErrorForwardAnswer`,
`ReportedError`). One trusted plugin per instance (two are refused at load); no `untrusted`, so an untrusted plugin with it is
refused; no capability of its own (it hands the plugin the same scrubbed fields `onErrorReported` does; the plugin declares
`network` for what it calls). The rule as built: if a forwarder is registered and its plugin is on, core calls it with the
plugin's own context and a 5 second limit; `'sent'` ends it; `'declined'`, any other answer, a throw or a timeout goes to
`send`. No forwarder, the plugin off or not loaded (a failed load registers nothing): `send`. No DSN (`send` absent) and the
plugin declining: nothing is sent, so "never nowhere" needs the DSN as the fallback (the docs say so).

**Tests.** `shade/test/features/errors/server/forwarding.test.ts` (the rule, the site gate, logging once, the manifest part's
checks, `recordError` with personal data in the message), `apps/api/test/error-reporting/sentry.test.ts` (URL, header,
envelope, frames, limits) and `apps/api/test/config.test.ts` (the refusals).

**Left.** A forwarder for the error log's repeats is called on every occurrence, as the port is; sampling is not built.

### Step e: the forwarding plugin (`shade-plugin-error-forwarding`, 11 November 2026)

Built as an official trusted plugin (`plugins/error-forwarding`, manifest part `errorForwarding`, capability `network` only). Its settings: a default server (address and DSN), an optional second server, an environment name, whether browser errors are forwarded (off; core's `SHADE_ERROR_REPORTING_SITE` applies first) and up to 20 ordered rules (source, plugin, then default, other or don't forward); the first match wins, no match goes to the default. "Don't forward", a missing DSN or a browser error with the switch off answer `declined`, so core's port sends it when `SHADE_ERROR_REPORTING_DSN` is set; a non-2xx answer throws and core falls back. It builds the same Sentry envelope as the port and sends it with `pluginFetch`. Hosts come from settings: `network.fromSettings` allows the origin of a setting's value, and core refuses an address with a key in it, so each server is its address (a setting) plus its DSN (a secret setting), and there are two servers because each needs a named setting. Tests: rules, envelope, status handling, declines, and the manifest in the plugin loader.

## Revisit when
- An instance runs more containers than a person can read logs from: then log shipping in the deploy template.
- A client's operator requires a specific monitoring stack that OTLP and Prometheus don't reach.
