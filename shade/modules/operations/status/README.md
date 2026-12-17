# System status

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Why, and the rules: decision [0018 point 11.8](../../../../docs/decisions/0018-errors-alerts-and-security-testing.md). For the
team: the System status page in the guide. A part of the `operations` module, which asks backups for its last run; it has no tables and writes nothing. It asks each number of the part that owns it.

## Code

- `shade/modules/operations/status/shared/status.ts`: `SystemStatus` and `QueueStatus`, the collector's answer: the worker, the
  queues (waiting now, the oldest one's due time, given up in the last 7 days), the database and storage with the
  operator's limits, the last backup and today's emails. Nothing about content, people, settings or secrets.
- `shade/modules/operations/status/server/status.ts`: `getSystemStatus(ctx, { here, backups }, now?)` (`errors.read`, admins;
  the cache port on the context). One read, all at once, from:
  - the worker's heartbeat, `lastWorkerHeartbeat` (errors); running when one came in within two minutes, or always on
    the `all` container role (`here`);
  - `queueNames`, `queueBacklog` and `failedJobsByQueue` (queue): every queue defined here, and any other with a waiting
    or failed job, by name;
  - `usageForMetrics` (limits): the database size from the usage snapshot, and storage (media with their variants, and
    private files) counted live; SHADE never measures the host's disks (decision 0004 point 15.10);
  - `readBackupStatus` (backups): the last run, the last good one, and stale when no good one is younger than 26 hours (longer for a cron with longer gaps);
  - `emailsToday` (email): since midnight in the site's time zone, list mail too; a bounced or complained email was
    sent, so it counts in both.
- `apps/api`: `GET /api/status` (`http/controllers/status.ts`; `here` from `runsBackground`, `backups` when
  `SHADE_BACKUP_URL` is set).
- Admin: `admin/pages/status.vue` (`/status`, `errors.read`), in the settings area's Records and safety group (`admin/nav.ts`);
  texts in `admin/locales`, the sidebar's label as `app.nav.status`. Refresh reads again; nothing on it changes anything.

## Tests

- `shade/test/modules/operations/status/server/status.test.ts` (Postgres, the ports in memory): admins only; waiting jobs per
  queue with their oldest, jobs that gave up in the last 7 days and not before; the worker running, gone after two
  minutes, and on `all`; the database size and storage with and without limits; the last backup, stale after 26
  hours, and no target; today's emails in the site's time zone.
- `apps/api/test/sweep/access-table.ts`: `GET /api/status`; `shade/test/contract/service-access.ts`.
- `e2e/tests/status.spec.ts`: the page from the sidebar, its cards, Refresh, accessible, and the API's answer.
