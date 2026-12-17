# Data retention

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Data retention](https://docs.shadehq.dev/guide/people-and-security/retention) in the docs is made of in the code, and its tests.

## Code

- Service: `shade/features/retention/server/retention.ts`: `registerRetention`, `getRetention`, `updateRetention`,
  `previewPurge`, `purgeExpired`, `RETENTION_SCHEDULE`, and the kinds of the audit log and the kernel's request
  protection. Every other part registers its kinds in its own `server/kept-data.ts` (cleanup step 5): email,
  accounts (tokens and their calls, `token-requests`; team members' sign-ins), visitors (their sign-ins), payments, entries (old versions), the trash (`trash`, 30 days, in `trash/server/trash.ts`, which deletes expired
  entries and then media), the module
  manager (backups); modules through their manifest's `retention`. Stored in its own table `retention_periods`
  (`server/retention.sql.ts`, one row per kind with its days), saved under the `retention-periods` lock and audited on the target `retention`.
- Modules: the manifest's `retention` field (`shade/kernel/modules/define.ts`), registered by the loader with
  the module's name as key prefix. A kind has `key`, `label` (admin translation key), optional `help`,
  `defaultDays`, `minDays`, optional `fixed`, and `purge(db, before, now)` returning how many records went.
- The job runs with the modules' schedules on the worker container role (the kernel's `Scheduler`, started in
  `apps/api/src/bootstrap/worker.ts`; [The worker container role](https://docs.shadehq.dev/developers/worker)), hourly at the top of the hour;
  those without a module are core jobs and always run.
- A capability's data under a module's retention kind (`registerCapabilityPurge`): the keys of a module whose kv names
  a kind (`capabilities.kv.data.retention`) not written within its period, and the files of one whose `files` does,
  go with retention's own purge and are counted by its preview, audited `retention.purge` with the capability. Such a
  kind needs no `purge` of its own. kv's own schedule (`KV_PURGE_SCHEDULE`, `kv.purge`, every 15 minutes) only deletes
  expired keys ([kv](https://docs.shadehq.dev/developers/kv)).
- API: `GET /api/retention`, `PATCH /api/retention` (`{ days: { <key>: n } }`, the kinds sent), `GET /api/retention/preview` and
  `POST /api/retention/run` (both answer `{ <key>: count }`), `apps/api/src/http/controllers/retention.ts`.
- Admin: `shade/features/retention/admin/components/RetentionSettings.vue`, used on the Settings page: the kinds grouped
  by `plugin` (a module kind's view names its module, set when the manifest registers it), SHADE's own first.

## Tests

- `shade/test/features/retention/server/retention.test.ts` (Postgres): the kinds with defaults; permissions,
  minimum, unknown and fixed kinds; old rows deleted and new ones kept for every core kind, with audit entries;
  a changed period applies; a failing kind doesn't stop the others; uninstall backups, paid and
  unpaid payments and request protection, counted first by the preview without deleting anything.
- `shade/test/modules/content/trash/server/trash.test.ts`: the `trash` kind after its period, an admin's period, and what
  something in the trash still uses kept.
- The appointments and commerce service tests each check their kind (appointments a year after they ended, never
  upcoming ones; orders after seven years with their lines; orders
never paid after 90 days, never a paid or pending one).
- `shade/test/kernel/modules/loader.test.ts`: core jobs run while a switched-off module's schedules wait.
- `shade/test/modules/kv/kv/server/kv.test.ts`: "purges by the declared retention kind", following the admin's period.
- `e2e/tests/retention.spec.ts`: the card shows the kinds (fixed ones disabled, module kinds listed), saves a
  period, and the API refuses one below the minimum; *Check what goes* and *Clean up now*.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The schedule runs as the job `retention.purge`, every hour on the worker container role (and `all`, never `admin`),
  one run at a time across workers. Each kind is cleaned up in its own transaction; a kind that fails is logged and the others still run.
  `previewPurge` (*Check what goes*) runs every kind's purge in a transaction that is rolled back, so counts are exact
  and nothing is deleted; *Clean up now* is the same `purgeExpired` as the job, audited as the admin. The job's audit
  entries are made by the system actor, named `retention.purge`, via `cli`.
- Changing a period needs `settings.update` (Settings, *Data retention*); a fixed kind can't be changed.
- The kinds decision 0017 point 4 names, with their default and minimum in days (a module's keys carry its name):

  | Kind (key) | Default | Minimum | Counted from |
  | --- | --- | --- | --- |
  | Email log (`email-log`) | 90 | 7 | sending |
  | Blocked email addresses (`email-suppressions`, decision 0013 point 22.7) | 365 | 30 | the last bounce or complaint |
  | Form submissions (module `forms.submissions`) | 365 | 30 | sending |
  | Audit log (`audit-log`), failed sign-ins included | 730 | 180 | the entry |
  | Error log (`error-log`), with its counts per hour, the refusals and the alerts | 30 | 7 | last seen |
  | Old versions of entries (`versions`), never the latest or the published one | 730 | 30 | the version |
  | Paid payments (module `payments.paid`) | 2557 (7 years) | 2557 | the payment |
  | Unpaid payments (module `payments.unpaid`) | 90 | 30 | the payment |
  | Notifications (`notifications`), never one still waiting or sending | 30 | 7 | the time it was due |
  | Webhook deliveries (`webhook-deliveries`) | 30 | 7 | the delivery |
  | Finished queued jobs (`queue-jobs`, decision 0007 point 8) | 7 | 1 | finishing |
  | Backups of uninstalled modules (`plugin-backups`) | 90 | 7 | uninstalling |
  | Expired API tokens (`expired-tokens`) | 90 | 1 | expiry |
  | API tokens' calls (`token-requests`, at most 10,000 per token; decision 0010 point 14) | 30 | 7 | the call |
  | Expired sessions, the team's and accounts' (`expired-sessions`, `expired-account-sessions`) | 1 | 1 | expiry |
  | Request protection (`request-protection`: idempotency keys) | 1, fixed | — | the window |
  | Consent receipts (`consent-receipts`) | 3 years, fixed | — | the choice |
  | Appointments (module `appointments.appointments`) | 365 | 1 | the end of the appointment |
  | Carts (module `commerce.carts`), which hold nothing personal | 30 | 1 | the last change |
  | Orders (module `commerce.orders`), lines and reservations with them | 2557 (7 years) | 2557 | the order |
  | Unpaid orders (module `commerce.unpaid-orders`) | 90 | 30 | the order |
  | Analytics: recognising a visitor (module `analytics.visitors`) | 1, fixed | — | the day |
  | Analytics counts (module `analytics.counts`) | 730 | 90 | the day |
