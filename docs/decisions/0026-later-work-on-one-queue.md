# 0026 — Later work on one queue

**Status: Proposed** (4 November 2026). Written for the refinement review's findings "later-work engines" and
"backoff in four places" (plugins 5, kernel 4, foundation 8). It needs Dimitri's choice before anything is built.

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

## Decision (proposed)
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

## Open questions
- Does the queue keep Redis for work in flight ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)),
  with Postgres as the outbox, or move waiting jobs with a `runAt` far ahead to Postgres only?
- How long are finished jobs kept, and where does an admin see a job that gave up?

## Rejected alternatives (so far)
- **Keeping each loop and sharing only the backoff helper**: the smallest step, and part of this record's point 1, but
  every new kind of later work would still bring its own poller.
- **An outside job runner** (a separate service): against [0002](0002-an-instance-anywhere-docker-runs.md)'s one image.

## Consequences
- One place to watch for work that is late or failing, one backoff, and no pollers beside the queue's own.
- Email and notify change their tables; with no instance in production, without a migration of old rows.
