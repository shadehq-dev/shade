# 0026 — Later work on one queue

**Status: Accepted** (4 November 2026), **built** the same day. Written for the refinement review's findings "later-work engines" and
"backoff in four places" (plugins 5, kernel 4, foundation 8). Dimitri answered its questions the same day.

## Context
SHADE does work later in five ways, each with its own loop:
- the queue ([0010](0010-services-shade-gives-plugins.md) point 19): jobs written through an outbox, run on the worker
  with retries and backoff (form deliveries, webhook deliveries);
- email retries: failed mail waits in `email_log` and a schedule tries it again on its own delays
  (`EMAIL_RETRY_DELAYS_MS`);
- notifications at a set time: `notifications` rows a schedule polls every minute (`NOTIFY_SCHEDULE`);
- plugins' schedules: the `Scheduler` on its leases;
- payments' missed statuses, delivered when a plugin is switched on.

Four of them compute backoff their own way (the queue consumer without a cap or jitter, processes, email and webhooks),
and each polls on its own timer. A new kind of later work would add a sixth.

## Decision
1. **One queue for work that runs once, later or again**: a job gets `runAt` (not before) and an optional `key` (one
   job per key while it waits: a moved appointment replaces its reminder). Its retries use one backoff helper with a cap
   and jitter, shared with processes and webhooks (`backoffDelay`, kernel).
2. **Email goes on the queue.** A failed send is a job retried by the queue; `email_log` keeps what was sent and how it
   went, no longer the retry state. The email retry schedule goes.
3. **Notifications at a set time are jobs with `runAt` and the notification's key.** The poller goes; cancelling a
   notification removes its job. A notification still shows on the plugin's records as today.
4. **Plugins get `enqueue`** with the `queue` capability (trusted plugins first): their own job kinds, declared in the
   manifest with retries and a timeout, run on the worker as the plugin itself, counted on its health card.
5. **Schedules stay schedules.** Timed work that repeats keeps the `Scheduler` and its leases; a schedule may enqueue
   jobs.

## Answered (4 November 2026)
- **A waiting job stays in Postgres until it is due**, then moves to Redis to run
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md): Redis holds only work in flight). A reminder days
  ahead is a row, and a Redis restart loses nothing.
- **Finished jobs are kept 7 days.** A job that gave up is in the error log, and counts on its owner's health card on
  the Plugins page ([0010](0010-services-shade-gives-plugins.md) point 23); core's own show on the Errors screen.

## As built (4 November 2026)
- `enqueue(tx, queue, data, { runAt, key })` and `cancelJob` (`features/queue`); the relay sends only what is due.
  Finished jobs keep how they ended (`outcome`, `attempts`, the last `error`) without their data, under the retention
  kind `queue-jobs` (7 days by default). The backoff helper (`backoffDelay`, kernel) was already shared by the queue's
  consumer and the process supervisor (review kernel 4).
- Email: a failed send is a job of `email.send` (five more tries after the first, 1 minute doubling to an hour); the
  log keeps `retrying`, `sent` or `failed` and the tries, no message.
- Notify: a planned notification's job (`notify.send`) waits with its time and key `<plugin>:<key>`; moving the
  notification moves the job, calling it off takes the job back. `sendDueNotifications` stays for tests (the SDK's
  testing entry).
- Plugins: manifest part `jobs` (`{ name, run, giveUp? }`), parameters in `capabilities.queue.queues` (with an
  optional `timeoutMs`), `enqueueJob` and `cancelPluginJob` in the SDK; queues named `plugin:<plugin>:<job>`; a job
  waits its tries out while its plugin is off.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A job for later held only in Redis, lost with it | A waiting job is a row until it is due; Redis holds only what is due | `shade/test/features/queue/server/queue.test.ts`: "keeps a job for later in Postgres until it is due (decision 0026)" |
| A moved reminder sent at its old time too | One waiting job per key, replaced by the next | `queue.test.ts`: "keeps one waiting job per key, replaced by the next, and takes it back (decision 0026)"; `notify.test.ts`: "waits on the queue with its time and key, moved and called off with it, and is sent by its job when due (decision 0026)" |
| A person's data kept in finished jobs | A finished job's data is cleared; finished jobs are purged after their period | `queue.test.ts`: "purges finished jobs after 7 days, never waiting ones (decision 0026)" |
| An email sent after its person was erased | Its job sends only while its log entry still waits | `shade/test/features/email/server/email.test.ts`: "does not lose an email when the provider is down: it tries again later, then gives up" |
| A plugin queuing work it may not, or another plugin's | `enqueueJob` only from the plugin's own context, with the `queue` capability, for its declared jobs; each runs as the plugin | `shade/test/features/queue/server/plugin-jobs.test.ts`: "refuses core's own contexts, a plugin without the capability, and a job the manifest does not have", "runs a job the plugin asked for in its change later, as the plugin's own actor, once it is due" |

## Rejected alternatives
- **Keeping each loop and sharing only the backoff helper**: the smallest step, and part of this record's point 1, but
  every new kind of later work would still bring its own poller.
- **An outside job runner** (a separate service): against [0002](0002-an-instance-anywhere-docker-runs.md)'s one image.

## Consequences
- One place to watch for work that is late or failing, one backoff, and no pollers beside the queue's own.
- Email and notify change their tables; with no instance in production, without a migration of old rows.
