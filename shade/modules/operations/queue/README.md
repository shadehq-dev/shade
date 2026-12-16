# Queue (operations)

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The queues themselves, the outbox `queue_outbox`, its relay, modules' jobs and the consumer are the kernel's
(`shade/kernel/queue/README.md`, decision 0019 point 1.1). This part of the operations module is the admin's side of
them: it checks permissions, writes the audit entries and makes the registrations about the kernel's outbox, which it
reads and changes only through `shade/kernel/queue/outbox.ts`.

## Code

- `server/report.ts`: `readQueueReport` (`errors.read`), each queue's jobs waiting, in flight, failed, finished and
  cancelled since a time, the newest not finished and the newest that gave up, never their data: the console's `queue`
  command.
- `server/cancel.ts`: `cancelQueuedJob` (`errors.manage`, audited `queue.cancel`), the console's `queue --cancel`: a job
  not finished, waiting or in flight, marked finished as `cancelled` with its data cleared.
- `server/kept-data.ts`: the retention kind `queue-jobs` (finished jobs, 7 days by default), and `server/limit-counts.ts`:
  the `queued-jobs` count (decision 0004 point 15).
- `server/manifest.ts`: the manifest part `jobs` and the `queue` capability (`shared/capability.ts`,
  `QueueParamsSchema`), registered with the kernel's module-jobs.

## Tests

- `shade/test/modules/operations/queue/server/report.test.ts` and `cancel.test.ts` (Postgres): the report's counts and lists, and
  cancelling a job waiting or in flight, refused once it finished, audited.
- `shade/test/modules/operations/queue/server/manifest.test.ts`: the queue capability's words and what asks again on an update;
  the manifest part `jobs` refused when it is no list or the capability names a job it does not have.
- `shade/test/modules/operations/queue/server/queue-probe.test.ts`: a module's queued job through the public SDK (the fixture
  `queue-probe`).
