# Data retention

Personal data is deleted automatically once it is older than a period: the email log, form submissions, the
audit log, analytics (visitor hashes and the daily counts), payments, uninstall backups, request protection's
counters, and the plugins' contact messages, appointments and orders. Admins
see and change the periods in **Settings → Data retention**. See [decision 0026](../decisions/0026-retention.md).

## What a user can do

- **Admins**: see every kind of data with its period, default and minimum, and change a period (never below the
  minimum). Fixed periods (recognising a visitor, request protection) are shown but can't be changed.
- **Admins**: check what the next clean-up would delete, per kind, and clean up now instead of waiting for the
  hourly job.
- Editors don't see the Settings screen.

| Action | Permission | Roles |
| --- | --- | --- |
| See the periods | `settings.read` | admin |
| Change a period | `settings.update` | admin |
| Check what the next clean-up deletes | `settings.read` | admin |
| Clean up now | `settings.update` | admin |

## Screens

**Settings → Data retention** (a card below the site settings, saved on its own with *Update retention*):
one number field per kind, in days, with "Default N days, at least M." under it. Toast *Retention saved*; a
period below the minimum shows the server's message under the field.

*Check what goes* puts a badge next to every kind: *Nothing to delete* or *N to delete*, by the saved periods.
*Clean up now* asks first ("Everything older than its period is deleted now … This cannot be undone.") and then
says how many records went.

## Rules and limits

| Kind | Key | Default | Minimum | Counted from |
| --- | --- | --- | --- | --- |
| Email log | `email-log` | 90 | 7 | sending |
| Form submissions | `form-submissions` | 365 | 30 | sending |
| Audit log | `audit-log` | 730 | 180 | the entry |
| Analytics: recognising a visitor | `analytics-visitors` | 1 (fixed) | — | the day (in the site's time zone) |
| Analytics: page views and referrers per day | `analytics` | 730 | 90 | the day (decision 24) |
| Appointments | `appointments.appointments` | 365 | 1 | the end of the appointment |
| Orders | `commerce.orders` | 2557 (7 years) | 2557 | the order (lines and reservations go with it) |
| Orders never paid | `commerce.unpaid-orders` | 90 | 30 | the order; only failed, expired or cancelled orders without a payment (decision 27) |
| Payments | `payments` | 2557 (7 years) | 2557 | the payment; only paid ones |
| Payments never paid | `unpaid-payments` | 90 | 30 | the payment; abandoned, failed or expired checkouts |
| Backups of uninstalled plugins | `plugin-backups` | 90 | 7 | the uninstall (decision 26) |
| Request protection: counters and stored answers | `request-protection` | 1 (fixed) | — | the rate-limit window or the stored checkout answer |
| Expired API tokens | `expired-tokens` | 90 | 1 | the day the token expired |
| Old versions of pages and entries | `versions` | 730 | 30 | the version (never the latest or the published one) |

- The job `retention.purge` runs every hour on the API's admin role (one process at a time). Each kind is
  cleaned up in its own transaction; a kind that fails is logged and the others still run.
- A plugin's kinds are cleaned up also while the plugin is switched off.
- Stored periods below a kind's minimum (for example after a plugin raised it) count as the minimum.
- *Check what goes* (`previewPurge`) runs every kind's clean-up in a transaction that is rolled back: the counts
  are exact and nothing is deleted. *Clean up now* is the same `purgeExpired` as the job, audited as the admin.

## Audit entries

| Action | When | Summary |
| --- | --- | --- |
| `settings.update` (target `service` `retention`) | a period changed | Changed how long data is kept (meta: old and new periods) |
| `retention.purge` (target `retention`, id the kind) | a clean-up deleted something | Deleted N records of <kind> older than D days (meta: count, days) |

The clean-up's entries are made by the system, named `retention.purge`, via `cli`.

## For developers

- Service: `shade/features/retention/server/retention.ts`: `registerRetention`, `getRetention`,
  `updateRetention`, `previewPurge`, `purgeExpired`, `RETENTION_JOB`, and the core kinds. Stored in `service_settings` row
  `retention` (`{ days: { <key>: n } }`).
- Plugins: the manifest's `retention` field (`shade/platform/plugins/define.ts`), registered by the loader with
  the plugin's name as key prefix. A kind has `key`, `label` (admin translation key), optional `help`,
  `defaultDays`, `minDays`, optional `fixed`, and `purge(db, before, now)` returning how many records went.
- The job runs with the plugin jobs (`startPluginJobs` in `shade/platform/plugins/loader.ts`, started in
  `apps/admin/server/app/runtime.ts`); jobs without a plugin are core jobs and always run.
- API: `GET /api/retention`, `PUT /api/retention` (`{ days: { <key>: n } }`), `GET /api/retention/preview` and
  `POST /api/retention/run` (both answer `{ <key>: count }`), `apps/admin/server/app/routes/admin/retention.ts`.
- Admin: `shade/features/retention/admin/components/RetentionSettings.vue`, used on the Settings page.

## Tests

- `shade/features/retention/server/retention.test.ts` (Postgres): the kinds with defaults; permissions,
  minimum, unknown and fixed kinds; old rows deleted and new ones kept for every core kind, with audit entries;
  a changed period applies; a failing kind doesn't stop the others; analytics counts, uninstall backups, paid and
  unpaid payments and request protection, counted first by the preview without deleting anything.
- The appointments and commerce service tests each check their kind (appointments a year after they ended, never upcoming ones; orders after seven years with their lines; orders
never paid after 90 days, never a paid or pending one).
- `shade/platform/plugins/loader.test.ts`: core jobs run while a switched-off plugin's jobs wait.
- `e2e/tests/retention.spec.ts`: the card shows the kinds (fixed ones disabled, plugin kinds listed), saves a
  period, and the API refuses one below the minimum; *Check what goes* and *Clean up now*.

## Open points

None known.
