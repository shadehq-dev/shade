# 0047 — Circuit breakers for outside services

**Status: Accepted** (11 November 2026; proposed the same day). Built (11 November 2026), in two pull requests (see
*As built*). Builds on [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
(point 5: Redis holds nothing that cannot be rebuilt), [0008](0008-one-capabilities-declaration.md) (point 3: one way
out for plugins), [0010](0010-services-shade-gives-plugins.md) (points 20 and 23: outgoing webhooks, plugin health),
[0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8 (one queue), [0032](0032-features-as-locked-boxes.md) (point 6: a fault boundary
per feature), [0033](0033-logs-traces-and-metrics.md) (points 3 and 4: spans and metrics) and
[0005](0005-collections-fields-languages-and-media.md) point 13 (the S3 client). It amends [0019](0019-errors-alerts-and-security-testing.md) (point 7,
one alert rule) and [0033](0033-logs-traces-and-metrics.md) (point 4, the breaker metrics) in the pull requests that
build it.

## Context
When an outside service is down, every call to it waits for its own timeout. Nothing in SHADE remembers that the last
fifty calls failed. There is no breaker anywhere in the code today. What exists:

- **The one way out** (`shade/kernel/outbound.ts`): `guardedFetch` checks every hop (`checkedAddress`: public
  addresses only, no second lookup) and gives a call 10 seconds and 5 MB. A trusted plugin's `pluginFetch`
  (`shade/features/plugin-manager/server/network.ts`) and an untrusted plugin's `fetch` through the sandbox's `/egress`
  both go through it. A failure is an `OutboundFailure` (`timeout`, `size`, `unresolved`, `connection`); a refusal is an
  `OutboundRefusal` and never left the server.
- **Webhooks and build hooks** go out through `postWebhook` (`shade/kernel/post-webhook.ts`), on `guardedFetch`.
  Webhook deliveries are queued jobs with 5 retries from 1 minute (`shade/features/webhooks/server/webhooks.ts`). Build
  hooks are called with each rebuild and never retried (`rebuildFrontends`, `shade/features/publishing/server/frontends.ts`).
- **The queue** (`shade/kernel/queue/consumer.ts`) puts a failed job back after `backoffMs × 2^(attempt − 1)`, to an
  hour, with jitter (`shade/kernel/backoff.ts`). The port's `retry` always counts a try (`WorkQueue.retry`,
  `shade/kernel/ports.ts`). Past its retries the queue's `giveUp` runs.
- **Payments**: Mollie over plain `fetch`, 10 seconds per call (`shade/features/payments/server/providers/mollie.ts`),
  called inside the checkout's request.
- **Email**: Brevo over `fetch`, 15 seconds (`drivers/brevo.ts`), or SMTP through nodemailer, 10 seconds to connect and
  20 on the socket (`drivers/smtp.ts`). The first send happens in the request; a failure is logged as `retrying` and
  queued (`email.send`: 4 retries from 1 minute, `shade/features/email/server/email.ts`). Form deliveries retry the same
  way (`shade/features/forms/server/deliveries.ts`).
- **S3** (media and backups): our own client, 30 seconds per attempt, at most 3 attempts on a network error, a 5xx or a
  429 (`shade/features/media/server/files/s3.ts`).
- **Error forwarding**: a forwarding plugin or the `ErrorReporter` port, 5 seconds per error, never waited for by the
  caller, a warning at most once a minute (`shade/features/errors/server/forwarding.ts`).
- **OTLP exporters**: the OpenTelemetry SDK's batch processors (`apps/api/src/telemetry/otel.ts`). They never block a
  caller and drop what does not fit.
- **Process connections** ([0030](0030-long-lived-connections-for-plugin-processes.md) point 4): a dropped connection is
  opened again with backoff, 1 second doubling to 5 minutes (`shade/kernel/connections.ts`).

The per-feature fault boundary (0032 point 6, `shade/features/plugin-manager/server/feature-health.ts`) is built. Every
5 minutes the worker measures each feature's failed schedule runs, given-up jobs and errors, and pauses an optional one
with a problem (`feature_switches.paused_at`) until an admin resumes it. It answers "is this feature broken?". It does
not answer "is Mollie down right now?", and it should not pause the shop because Mollie was down for three minutes.

## Decision
1. **One small breaker in the kernel**, `shade/kernel/breaker.ts`, wrapped around the call, not the caller. It is used at
   these points only: `guardedFetch` (so `pluginFetch`, the sandbox's `/egress`, webhooks and build hooks), the payment
   provider, the email drivers (Brevo and SMTP), the S3 client (media and backups) and the `ErrorReporter` port. For S3
   the breaker wraps the whole call with its 3 attempts, which count as one failure.
2. **No breaker** for the OTLP exporters (the SDK already drops and never waits), for process connections (0030's
   backoff already is one per connection), and for Postgres and Redis (they are part of the instance; readiness,
   [0002](0002-an-instance-anywhere-docker-runs.md) point 15, covers them). The queue's retries stay as they are.
3. **The key is the owner and the host**: `<owner>:<host>[:port]`. The owner is the core feature that calls
   (`payments`, `email`, `media`, `backups`, `webhooks`, `publishing`, `errors`) or `plugin:<name>` for a plugin's
   calls. One plugin never shares a breaker with core or with another plugin. A plugin has at most 50 keys at a time;
   past that, its least used key is dropped.
4. **What counts as a failure**: a timeout, a connection error, a host not found, a 5xx (not 501) and a 429. A 4xx, a
   refusal (`OutboundRefusal`) and an open breaker's own error never count. So a wrong id or a wrong key at Mollie never
   opens it.
5. **States and thresholds.** Closed: calls go out; failures and calls are counted in a 60-second window. It opens when
   the window holds 5 or more failures and they are at least half of the calls. Open: calls fail at once, for 30
   seconds, doubling after each failed probe to 5 minutes, with jitter (`backoffDelay`). Half-open: one call at a time
   goes out as the probe (a lease for the call's own timeout); a success closes it and clears the counts, a failure opens
   it again. A 429's `Retry-After` is the open time when it is longer, up to 5 minutes.
6. **The state lives in Redis**, so every container role sees the same breaker (0003). A new `Breakers` port beside
   `Counters` and `Leases` (`CoordinationPorts`), with a Redis and an in-memory implementation and one contract, each
   change one atomic script. Each container keeps an open state it has read until its `openUntil`, so an open breaker
   costs no Redis call. **When Redis does not answer**, each container falls back to its own in-memory breaker with the
   same rules, and calls go out. Unlike the rate limits (0003, which refuse with 503), a breaker protects SHADE, not the
   site, so it fails open. Losing Redis loses only the counts.
7. **What a caller gets while it is open**: `OutboundFailure` with the new reason `open` and `retryAt`, in SHADE's
   words: "SHADE stopped calling api.mollie.com after repeated failures; it tries again at 14:32". A request answers
   `UNAVAILABLE` (503) with `Retry-After`. The checkout says payments are not available just now. A first email send
   fails at once and is queued as it is today.
8. **Queued work waits, it does not fail.** The consumer knows the `open` reason and puts the job back until `retryAt`
   without counting a try (`WorkQueue` gains `postpone`, which keeps the attempt). Nothing goes to the error log, the
   delivery row stays `queued`, and `giveUp` does not run. After 24 hours of postponing, tries count again, so a host
   that is gone for good still ends in `giveUp`. A schedule run that meets an open breaker records the outcome
   `waited`, not `failed`.
9. **With the fault boundary, no double pausing.** A breaker is per owner and host, automatic and short (seconds to five
   minutes), and closes by itself. The feature pause is per feature, decided every 5 minutes, and stays until an admin
   resumes. Points 4 and 8 keep a breaker's refusals out of everything `feature-health.ts` and plugin health (0010 point
   23) count: no error log entry, no given-up job, no failed schedule run, no failed webhook. So an outage pauses
   nothing; real failures that get through (a 5xx before the breaker opens, a probe that fails) still count as today.
   A paused feature makes no calls, so its breakers go quiet and expire. The health screen shows both, side by side.
10. **The admin**: an "Outside services" list on the health screen, beside features and plugins (`plugins.read`): each
    breaker that is not closed, with its owner, host, state, since when, the next probe and the last failure (a status
    or a reason, never a path or an answer's text). "Try now" moves it to half-open (`features.manage`, audited as
    `breakers.reset`).
11. **One alert rule**, `outside-service` (0019 point 7): a breaker open for 10 minutes in one stretch, naming the owner
    and the host, once per stretch, as `feature-health` does.
12. **Metrics** (0033 point 4): `shade_breaker_state{owner,host}` (0 closed, 1 half-open, 2 open),
    `shade_breaker_opens_total{owner,host}` and `shade_breaker_refused_total{owner,host}`. The owner is from the fixed
    set of features and plugin names; the host is capped at 50 values, past that `other`. The `outbound` span gains
    `breaker: open` when a call was refused.
13. **What plugins see**: the same `OutboundFailure` with reason `open` and `retryAt` from `pluginFetch`, and for an
    untrusted plugin the same from its `fetch`. Their queued jobs are postponed as core's are. A plugin cannot read,
    set or reset a breaker, and an open breaker is shown on its card but does not make it unhealthy.

## Rejected alternatives
- **A library such as opossum or cockatiel.** Both keep the state in one process, so each container learns of an outage
  on its own, and neither knows our queue or our errors. The breaker is about 150 lines on ports we have; no new
  dependency without asking.
- **One key per host.** One plugin's bad calls to a shared host (a CDN, an API gateway) would stop core's or other
  plugins' calls there.
- **One key per provider name.** A provider with two hosts (Mollie's API and its webhooks) or two S3 buckets in two
  places would share a fate they do not share.
- **Letting the feature pause do it.** Five minutes to notice and an admin to undo it is right for a broken feature,
  too slow and too heavy for a provider's three-minute outage.
- **The state in Postgres.** A write per failure on the hot path, during an outage, when the database is busiest.
- **Only in the queue.** Calls inside requests (checkout, a first email, `pluginFetch`) would still wait their timeout.
- **Failing closed when Redis is down.** It would stop payments and email because of Redis, not because of Mollie.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| One plugin tripping a shared breaker for others | Keys per owner and host: a plugin's failures open only its own key (point 3) | `shade/test/kernel/breaker.test.ts`; `shade/test/kernel/outbound.test.ts` |
| An attacker forcing a breaker open | Only timeouts, connection errors, 5xx and 429 count, never a 4xx (point 4); a visitor cannot choose core's hosts, and Mollie's open webhook only re-fetches by id, so a bad id is a 404; 5 failures and half the calls; open 30 seconds and only that key; request rate limits (0003) cap the calls | `shade/test/kernel/breaker.test.ts`; `shade/kernel/coordination/contract.ts` (memory and Redis); `shade/test/features/payments/server/providers/mollie.test.ts` (404s never open it) |
| A webhook endpoint answering 500 to make SHADE stop | It stops only that host's key; deliveries wait and are not lost (point 8) | `shade/test/features/webhooks/server/webhooks.test.ts`; `shade/test/kernel/queue/consumer.test.ts` |
| A breaker hiding a real outage | The `outside-service` alert after 10 minutes; the admin's list; the metrics | `shade/test/features/errors/server/alerts.test.ts`; `shade/test/features/plugin-manager/server/outside-services.test.ts`; `e2e/tests/outside-services.spec.ts`; `shade/test/kernel/breaker.test.ts` (the metrics) |
| Probes all at once after an outage | One probe at a time on a lease; jitter on the open time | `shade/test/kernel/coordination/breakers.test.ts` |
| Postponed jobs piling up forever | Tries count again after 24 hours; queue depth and oldest job's age are already metrics (0033) | `shade/test/kernel/queue/consumer.test.ts`; `shade/kernel/coordination/contract.ts` (memory and Redis) |
| Redis lost or down | In-memory fallback, calls go out (point 6); nothing that cannot be rebuilt (0003 point 5) | `shade/test/kernel/breaker.test.ts` (fails open) |
| A double payment after a fast failure | The open error comes before any call; the payment's idempotency key is unchanged (`payments.ts`) | the existing payment tests, and `e2e/fake-mollie.ts` for the breaker |
| The breaker leaking a secret | The key, the list, the logs and metrics hold the host only, never a path or query (`targetOf`, `hostOf`) | `shade/test/kernel/breaker.test.ts` (the key holds the host only) |

## Consequences
- An outage costs one timeout per container role per window, then fast answers, instead of a timeout per call.
- Queued deliveries wait out an outage without using up their tries or pausing their feature.
- One new port (`Breakers`), one queue method (`postpone`), one failure reason (`open`), one alert rule, three metrics,
  one admin list and one audit action. The `OutboundFailureReason` type is public in the SDK, so plugins see a new value.
- Each call out costs a Redis call while the breaker is closed (one script, after the call).
- Thresholds are SHADE's, not settable per instance or plugin, until a real case asks for it.

## Answered (11 November 2026)
Dimitri accepted every proposed answer on 11 November 2026.

1. Thresholds: 5 failures and half of the calls in 60 seconds; open 30 seconds, doubling to 5 minutes? [Yes, fixed in
   code for now.]
2. The key: per owner and host, with a plugin's calls under `plugin:<name>`? [Yes.]
3. Redis down: each container keeps its own breaker in memory and calls go out? [Yes, fail open.]
4. Postponed jobs: not counted as a try, for at most 24 hours, then tries count again? [Yes.]
5. "Try now": with `features.manage`, as resuming a feature? [Yes, admins only by default.]
6. Error forwarding: a breaker on the `ErrorReporter` port, none on the OTLP exporters? [Yes.]

### Delayed or declined, and why
- Delayed: setting the thresholds per instance. Fixed in code until a real instance needs other numbers.
- Declined: a breaker on the OTLP exporters and on process connections. The exporters batch and drop on their own, and 0030's reconnect backoff already does a breaker's job.
- Declined: a library such as opossum. A new dependency for a small piece of code, and it keeps its state per process rather than shared in Redis.
- Kept apart: a breaker never feeds 0032's feature pause, so an outside outage never pauses a feature.

## As built (11 November 2026)

Every point, in two pull requests: the breakers and what waits for them (points 1 to 9 and 13) first, then the admin's
list and "Try now" (point 10), the alert rule (point 11, 0019's amendment), the metrics and the span's `breaker`
attribute (point 12, 0033's amendment) and the open breaker on a plugin's card. No migration: the state is in Redis.
Where the code is: `shade/kernel/breaker.ts` and the READMEs of email, payments, media, webhooks, forms, publishing,
errors and the plugin manager. Choices the record did not settle:

1. **Where it lives.** The rules and the in-memory breakers are `shade/kernel/coordination/breakers.ts`; the Redis
   driver runs the same rules in two Lua scripts (`apps/api/src/redis/breakers.ts`, `scripts.ts`), the numbers passed in
   from the kernel; one contract suite (`shade/kernel/coordination/contract.ts`) holds both. `throughBreaker`, the local
   cache and the fallback are `shade/kernel/breaker.ts`. `OutboundFailure` and `OutboundRefusal` moved to
   `shade/kernel/outbound-errors.ts` (re-exported where they were) so the breaker needs no connection code.
2. **The shared breakers are set once at start** (`useBreakers`, `bootstrap/start.ts`, and in each plugin process's
   thread), as Dimitri chose on 11 November 2026; until then, and in tests, each process has its own in memory.
   `guardedFetch` requires an `owner`; the key's host is the address's host with its port (`smtp.example.com:587`), and a
   call that follows redirects counts for the first host.
3. **What a call is.** It is counted when it ends. A 4xx (and a 501) is an answer and counts as a call in the window; an
   answer over 5 MB is an answer too. A refusal by the rules, a call the caller stopped and a breaker's own refusal are
   not counted at all. SMTP is judged by `judgeSmtp`: no connection, a time-out or a 421 is a failure, any other SMTP
   answer (a refused recipient, a wrong password) the server up.
4. **The window is fixed**, 60 seconds from its first call, as the rate limits' counters are, not sliding.
5. **Open and half-open.** The open time is `min(30 s × 2^(n−1), 5 min)` plus up to 20 % jitter, n the opens in this
   stretch; a 429's `Retry-After` (seconds or a date) when longer, up to 5 minutes. The probe's turn is the call's own
   timeout (10 seconds for `guardedFetch` and Mollie, 15 for Brevo, 30 for SMTP, three times 30 for S3). Only the probe's
   failure opens it again and doubles the time; a call that left before it opened and fails late changes nothing; any
   success closes it and clears the counts. `since` stays the start of the stretch through reopenings.
6. **What a container knows.** It refuses on its own only for a breaker it has seen open (through its own call's count or
   a refused admit), until that time; a container that has not seen it learns on its next call. So an outage costs one
   call per container role, as *Consequences* says.
7. **Redis does not answer**: the step runs on the process's own breakers in memory, and a warning is logged at most once
   a minute.
8. **Kept while quiet**: a closed breaker with its window, an open one 15 minutes after its time; a plugin's index of keys
   (a sorted set by last use) expires with them.
9. **The words.** "SHADE stopped calling api.mollie.com after repeated failures; it tries again at 14:32 UTC": the time
   in UTC, since the server does not know the reader's time zone.
10. **Requests.** An open failure, thrown as such, in an error's causes, or as a service's UNAVAILABLE around it
    (`breakerUnavailable`), is answered 503 with `Retry-After` in whole seconds and the key
    `common.errors.outsideServiceOpen` (or the service's own, `payments.errors.unavailable`), and is recorded in no error
    log. An untrusted plugin's `fetch` gets a 503 with `Retry-After` and `{ error: { code: 'UNAVAILABLE', reason: 'open',
    retryAt } }`, not counted as a refusal.
11. **Payments.** `createCheckout` leaves the payment as it was (not `failed`), so the same idempotency key starts it once
    Mollie is back.
12. **The queue.** `postpone` keeps the attempt and sets `postponedSince` the first time; it is kept through later retries,
    so once a day has passed every open counts as a try. The wait is until the breaker's time, at least a second. The
    job counter gains the outcome `postponed`. The test and console runner (`runQueuedJobs`) never gives up a job for an
    open breaker either.
13. **Delivery rows.** A webhook delivery or a form delivery that met an open breaker goes back to `queued` with its
    attempt count as it was; a queued email's log entry keeps its attempts. A form submission an admin sends again by
    hand is not queued work: an open breaker there is a failed try, as before.
14. **Schedules.** A run that met an open breaker is `{ ok: true, waited: true }` for health (no failure), the outcome
    `waited` in `shade_schedule_runs_total`, and no error.
15. **Build hooks** are not retried (as before): an open breaker fails the rebuild at once with its words.
16. **The SDK.** `OutboundFailureReason` gains `open` and `OutboundFailure` a `retryAt`, with a release note
    (`plugin-sdk/contract.json`).
17. **The admin's list** is a card on the Plugins page beside the features' (`OutsideServicesCard.vue`), shown only
    while a breaker is not closed, refreshed with the health every 10 seconds; `GET /api/outside-services`. Who calls is
    named by the feature (*Payments*, *Build hooks*) or *Plugin <name>*. The `Breakers` port gained `list` (an index of
    the breakers that are not closed, by the start of their stretch) and `reset`.
18. **"Try now"** (`POST /api/outside-services/retry` with the breaker's key) is offered only for an open breaker, not
    for one whose probe is under way. It makes the breaker half-open with its probe free, so the next call anywhere
    tries; audited as `breakers.reset` (target type `breaker`, the key), and announced on the `breakers` channel, so every
    container forgets the open breaker it cached and asks the shared one at its next call (`forgetOpenBreakers`; the
    60-second safety re-read does the same). The first call after it is counted as the probe. NOT_FOUND for a breaker
    that closed meanwhile.
19. **On a plugin's card**: a line per host SHADE stopped calling for it, under its health badge, which it never
    changes.
20. **The alert** `outside-service` is a rule checked every minute with the others: a breaker whose tenth minute of its
    stretch falls in the check's window is named once, so one stretch is never named twice; the alert throttle (one an
    hour) applies as to every rule. Its line names who calls, the host, the minutes and the last failure.
21. **The metrics** are per container. `owner` takes the core owners and plugin names (at most 64 values) and `host`
    the first 50 hosts, past that `other`. `shade_breaker_state` is the state this container last saw; `opens_total`
    counts the opens its own calls caused; `refused_total` the calls it did not make. The `outbound` span is marked
    `breaker: open` when `guardedFetch` was refused.

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
- 11 November 2026: built in part (the breakers and what waits for them).
- 11 November 2026: built (the admin's list, the alert rule and the metrics).
- 12 November 2026: "Try now" announced to every container, and the first call after it counted as the probe (Dimitri's review of the As built choices).
