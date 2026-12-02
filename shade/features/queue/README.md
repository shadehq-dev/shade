# Queue

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

How it works, and its rules: [Core's queues](https://docs.shadehq.dev/developers/redis#cores-queues) in the developer
docs, and [Jobs](https://docs.shadehq.dev/developers/plugins/background-and-services#jobs) for plugins.

## How a job travels

- **The outbox.** A job is written with the change that asks for it (`enqueue`, in its transaction, into
  `queue_outbox`), so it exists exactly when the change commits. It waits there until its `runAt` (decision 0007 point 8);
  Redis only ever holds what is due. A job with a `key` is the only one waiting with that key in its queue: the same
  key again replaces it, `cancelJob` takes it back.
- **The relay** (`relayOutbox`, on the worker, woken by the `queue` channel and every 5 seconds) marks each due job sent
  and reads its data in one step (`FOR UPDATE SKIP LOCKED`), then adds it to the queue under its outbox id, the
  dedupe key. It sends only the jobs of queues defined in this process. Each round it asks the queue whether it still
  holds the dedupe key of each queue's oldest job in flight (`holds`); when it doesn't, Redis restarted, and that
  queue's jobs sent and not finished are added again at once (`lostQueues`). A job sent but not finished after an hour
  (`OUTBOX_RESEND_MS`) is added again too, in case Redis lost it otherwise; a job still in flight holds its dedupe key
  (renewed on every retry and postpone), so neither adds a second copy.
- **The consumer** (the kernel's `QueueConsumer`, `kernel/queue/consumer.ts`) claims, runs, retries with backoff
  (`backoffMs × 2^(attempt − 1)`),
  postpones while a breaker is open (decision 0018 point 13.8) and gives up past the retries. Each try first checks that
  its row still waits (`stillWaiting`): a job taken back, replaced or already finished is skipped. A job is recorded
  finished (`settleJob`: outcome, attempts, last error, data cleared) before it is acked, so one whose record failed
  comes back as its next try. A claim that ran out (the worker died) counts as a try, and a job claimed again past its
  last try is given up without running. A job still running when its worker stops, past the stop deadline less five
  seconds, has its signal aborted and is given back at once (`release`), the try not counted (decision 0004 point
  15.3). A queue whose definition has `claimsHere` is claimed only by a worker where it answers true, asked before
  each claim (the rebuild lease's queues, `kernel/rebuild-lease.ts`). A handler that throws `QueueHandBack` leaves its job to another container: it goes back after the delay
  asked (`release` with a delay), its try not counted (a background data migration during a rolling update).
- **What stays.** Finished jobs are kept without their data for the retention kind `queue-jobs` (7 days by default).
  Unfinished jobs count toward the instance's `queued-jobs` limit (decision 0004 point 15).
- **Redis restarts.** Valkey in the deploy template keeps no data on disk. The driver makes a queue's consumer group
  again when Redis answers `NOGROUP` (`apps/api/src/redis/queue.ts`); jobs in flight then are sent again by the relay
  within its next round, as their dedupe keys are gone. Handlers are idempotent: a job may run twice.
- **Plugins' jobs** (decision 0007 point 8.4): the manifest part `jobs` with the `queue` capability; each kind is a queue
  `plugin:<plugin>:<job>`, run as the plugin's own actor. Uninstalling the plugin removes its jobs not finished
  (`registerPluginOwnedData`, key `jobs`); its finished ones stay for their retention. A job kind is declared as
  `{ name, run, giveUp? }`, its retries and optional `timeoutMs` in `capabilities.queue.queues`; `enqueueJob` and
  `cancelPluginJob` in the plugin SDK. A job of a plugin that is off waits its tries out.
- **One backoff.** `backoffDelay` (`shade/kernel/backoff.ts`), with a cap and jitter, is shared by the consumer, the
  process supervisor and webhooks.

## Code

- `shade/features/queue/server/queue.sql.ts`: `queue_outbox`, with `event_id` (the event a job delivers, decision 0014).
- `shade/features/queue/server/queue.ts` (the `queue` module): `defineQueue`, `enqueue`, `enqueueMany` (keyed jobs together, in
  two statements: an event's deliveries when several are emitted at once), `cancelJob`, `jobUnfinished`,
  `markJobsRetried` (gave-up jobs an admin tried again, no longer counted in health), `announceJobs`, `relayOutbox`, `consumedQueues`, `settleJob`, `runQueuedJobs` (tests), `queueBacklog` (metrics),
  `failedJobsOfFeature` (health), `failedJobsByQueue` (the System status page); for the event bus (decision 0014) `EnqueueOptions.eventId`, `eventDeliveryUnfinished`,
  `failedEventDeliveries` and `resendEventDelivery`. A queue's `plugin`: while that plugin is off its jobs are neither
  sent nor run (`mayRun`), as a switched-off feature's.
- `shade/features/queue/server/plugin-jobs.ts`: `enqueueJob`, `cancelPluginJob`, `failedJobsOf`, registering and
  forgetting plugins' job queues (a job of a plugin switched off while it was sent is handed back, `QueueHandBack`,
  its try not counted: it waits, never given up); `manifest.ts`: the manifest part `jobs` and the `queue` capability
  (`shared/capability.ts`).
- `shade/features/queue/server/report.ts`: `readQueueReport` (`errors.read`), each queue's jobs waiting, in flight,
  failed, finished and cancelled since a time, the newest not finished and the newest that gave up, never their data:
  the console's `queue` command.
- `shade/features/queue/server/cancel.ts`: `cancelQueuedJob` (`errors.manage`, audited `queue.cancel`), the console's
  `queue --cancel`: a job not finished, waiting or in flight, marked finished as `cancelled` with its data cleared.
- `shade/features/queue/server/kept-data.ts` (retention kind `queue-jobs`) and `limit-counts.ts` (`queued-jobs`).
- The ports: `WorkQueue` in `shade/kernel/ports.ts`, on Redis in `apps/api/src/redis/queue.ts` (with the Lua scripts
  `PROMOTE` and `SETTLE` in `scripts.ts`), in memory in `shade/kernel/coordination/memory.ts`.
- The worker: `startQueues` in `apps/api/src/bootstrap/worker.ts` runs the relay and the consumer. Woken while it
  relays, the relay goes round once more, since the jobs it was woken for may have committed after it read the outbox
  (`apps/api/test/bootstrap/worker.test.ts`).
- Core's queues: `webhooks.deliver`, `email.send`, `notify.send` (a notification at a set time, keyed
  `<plugin>:<key>`) and `data-migrations.run` (the batches of background data migrations, `features/data-migrations`).

## Tests

- `shade/test/features/queue/server/queue.test.ts` (Postgres): written only with its change, sent once while in flight
  again at once when Redis lost it and after the hour, never twice while Redis holds it, kept for later, one per key, replaced and taken back (also after it was sent: skipped), a
  job moved while the relay sends it, a queue no longer defined, a job in flight for more than a day, switched-off and
  paused features, retention, request ids and spans.
- `shade/test/features/queue/server/plugin-jobs.test.ts` (Postgres): plugins' jobs, their health count and what
  uninstalling removes.
- `shade/test/features/queue/server/manifest.test.ts`: the queue capability's words and what asks again on an update;
  the manifest part `jobs` refused when it is no list or the capability names a job it does not have.
- `shade/test/kernel/queue/consumer.test.ts`: retries, postponing, timeouts, concurrency, maintenance, acking only
  after the record, a job that stopped its worker, a job given back at the stop deadline, a job its handler hands back,
  a queue claimed only while its `claimsHere` says so, metrics.
- `shade/kernel/coordination/contract.ts`: the queue port's contract (dedupe, delay, retry, postpone, release at once or after a delay, a claim that ran
  out counting as a try, a Redis restart), on the memory ports (`shade/test/kernel/coordination/leases.test.ts`) and on
  Redis (`apps/api/test/redis/driver.test.ts`, which also checks the dedupe key's renewal).
