# 0033 — Logs, traces and metrics

**Status: Accepted** (11 November 2026; proposed 9 November 2026). Dimitri answered its questions on 11 November 2026. Builds on [0019](0019-errors-alerts-and-security-testing.md) (point 2, the
error log and what it scrubs; point 3, where errors are caught; point 8, forwarding), [0018](0018-privacy-and-the-european-market.md)
(point 3, privacy by default) and [0002](0002-an-instance-anywhere-docker-runs.md) (point 3, the container roles; the
deploy template). Once accepted, it amends [0019](0019-errors-alerts-and-security-testing.md) (points 3 and 8),
[0018](0018-privacy-and-the-european-market.md) (point 3, what may leave an instance) and
[0002](0002-an-instance-anywhere-docker-runs.md) (the deploy template's settings) in the pull requests that build it.
Nothing is built yet.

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
| Anyone reading `/metrics` and learning what runs and how busy it is | Off by default; its own port, never published or routed; a bearer token compared in constant time | to be built |
| Personal data leaving the instance in logs, spans or reports | No bodies, headers, cookies, addresses or ids; route patterns only; `scrub` on every message; a test that sends personal data through a request and finds none of it in the output | to be built |
| A forged `X-Request-Id` or `traceparent` writing into logs (log injection) or joining someone else's trace | Incoming ids and `traceparent` ignored unless the operator trusts the proxy, and then checked for length and characters | to be built |
| A plugin or visitor blowing up metrics' memory with labels | Labels from fixed sets only; plugin names from the installed list | to be built |
| An exporter or DSN pointed somewhere by a plugin | Set only through the environment (`config.ts`); plugins can't change it | to be built |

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

## Revisit when
- An instance runs more containers than a person can read logs from: then log shipping in the deploy template.
- A client's operator requires a specific monitoring stack that OTLP and Prometheus don't reach.
