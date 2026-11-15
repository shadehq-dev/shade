# Data retention

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Data retention](https://docs.shadehq.dev/guide/users-and-security/retention) in the docs is made of in the code, and its tests.

## Code

- Service: `shade/features/retention/server/retention.ts`: `registerRetention`, `getRetention`, `updateRetention`,
  `previewPurge`, `purgeExpired`, `RETENTION_SCHEDULE`, and the kinds of the audit log and the kernel's request
  protection. Every other part registers its kinds in its own `server/kept-data.ts` (cleanup step 5): email, forms,
  users (tokens and their calls, `token-requests`; team members' sign-ins), visitors (their sign-ins), payments, entries (old versions; finished
  imports, `entry-imports`, 30 days), the trash (`trash`, 30 days, in `trash/server/trash.ts`, which deletes expired
  entries and then media), the plugin
  manager (backups); plugins through their manifest's `retention`. Stored in its own table `retention_periods`
  (`server/retention.sql.ts`, one row per kind with its days, migration 0062; the `provider_settings` row `retention`
  until migration 0063), saved under the `retention-periods` lock and audited on the target `retention`.
- Plugins: the manifest's `retention` field (`shade/kernel/plugins/define.ts`), registered by the loader with
  the plugin's name as key prefix. A kind has `key`, `label` (admin translation key), optional `help`,
  `defaultDays`, `minDays`, optional `fixed`, and `purge(db, before, now)` returning how many records went.
- The job runs with the plugins' schedules on the worker container role (the kernel's `Scheduler`, started in
  `apps/api/src/bootstrap/worker.ts`; [The worker container role](https://docs.shadehq.dev/developers/worker)), hourly at the top of the hour;
  those without a plugin are core jobs and always run.
- A capability's data under a plugin's retention kind (`registerCapabilityPurge`): the keys of a plugin whose kv names
  a kind (`capabilities.kv.data.retention`) not written within its period, and the files of one whose `files` does,
  go with retention's own purge and are counted by its preview, audited `retention.purge` with the capability. Such a
  kind needs no `purge` of its own. kv's own schedule (`KV_PURGE_SCHEDULE`, `kv.purge`, every 15 minutes) only deletes
  expired keys ([kv](https://docs.shadehq.dev/developers/kv)).
- API: `GET /api/retention`, `PATCH /api/retention` (`{ days: { <key>: n } }`, the kinds sent), `GET /api/retention/preview` and
  `POST /api/retention/run` (both answer `{ <key>: count }`), `apps/api/src/http/controllers/retention.ts`.
- Admin: `shade/features/retention/admin/components/RetentionSettings.vue`, used on the Settings page: the kinds grouped
  by `plugin` (a plugin kind's view names its plugin, set when the manifest registers it), SHADE's own first.

## Tests

- `shade/test/features/retention/server/retention.test.ts` (Postgres): the kinds with defaults; permissions,
  minimum, unknown and fixed kinds; old rows deleted and new ones kept for every core kind, with audit entries;
  a changed period applies; a failing kind doesn't stop the others; uninstall backups, paid and
  unpaid payments and request protection, counted first by the preview without deleting anything.
- `shade/test/features/trash/server/trash.test.ts`: the `trash` kind after its period, an admin's period, and what
  something in the trash still uses kept.
- The appointments and commerce service tests each check their kind (appointments a year after they ended, never
  upcoming ones; orders after seven years with their lines; orders
never paid after 90 days, never a paid or pending one).
- `shade/test/kernel/plugins/loader.test.ts`: core jobs run while a switched-off plugin's schedules wait.
- `shade/test/features/kv/server/kv.test.ts`: "purges by the declared retention kind", following the admin's period.
- `e2e/tests/retention.spec.ts`: the card shows the kinds (fixed ones disabled, plugin kinds listed), saves a
  period, and the API refuses one below the minimum; *Check what goes* and *Clean up now*.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The schedule runs as the job `retention.purge`, every hour on the worker container role, one run at a time across
  workers. Each kind is cleaned up in its own transaction; a kind that fails is logged and the others still run.
  `previewPurge` (*Check what goes*) runs every kind's purge in a transaction that is rolled back, so counts are exact
  and nothing is deleted; *Clean up now* is the same `purgeExpired` as the job, audited as the admin. The job's audit
  entries are made by the system actor, named `retention.purge`, via `cli`.
