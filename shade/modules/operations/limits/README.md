# Usage limits

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Why, and the rules: decision [0004 point 15](../../../../docs/decisions/0004-an-instance.md). For operators: the
`SHADE_LIMIT_*` variables in the docs' run pages; for the team: the Usage card in the guide's Settings page.

## Code

- `shade/modules/operations/limits/shared/limits.ts`: `LIMIT_NAMES` (`storage`, `database`, `entries`, `team-members`, `accounts`,
  `emails-per-day`, `queued-jobs`, `api-requests`), `LIMITS_IN_MB`, and the Usage card's `LimitUsage` and
  `UsageOverview`.
- `shade/modules/operations/limits/server/limit-usage.sql.ts`: `limit_usage` (limit, period, used, taken at, alerted; key limit
  and period). Period `''` is the worker's snapshot of a limit, an hour
  (`2026-11-11T14`, UTC) is that hour's API requests (kept 62 days), `alert` the levels alerted on the last day of
  alerts (`2026-11-11:80,100`).
- `shade/modules/operations/limits/server/limits.ts` (the `operations` module):
  - `setLimits` (from `apps/api/src/config.ts` at start; no argument clears them, for tests) and `limitMax` (bytes for
    storage and the database);
  - `registerUsageCount(limit, part, count, periodStart?)`: each owning part's count, in its `server/limit-counts.ts`
    (media and files for storage; entries, team, accounts, email and queue); email's `periodStart` is midnight in the
    site's time zone;
  - `assertRoom(db, limit, adding)`: `CONFLICT` with `limits.errors.<limit>` past the maximum. Storage, team members
    and accounts are counted live under an advisory lock per limit (pass the write's transaction); the others read the
    snapshot, or count live while it is stale (older than two rounds, or taken before email's day began). `hasRoom`
    answers without refusing (email, accounts). `assertTeamRoom(db, actor)`: the database limit, for
    the team's roles only;
  - `countRequest(counters)`: one hit per content or account API request on the counters port, under
    `<REDIS_PREFIX>usage:requests:<hour>` (UTC), kept 3 hours; the snapshot writes each hour's count as a row, keeping
    the larger count so taking it twice never counts twice, and the month is those rows added up by UTC month;
  - `takeUsageSnapshot`: the database size (`pg_database_size`), entries (over every collection's main table), emails
    today (`sent`, `retrying`, `bounced` or `complained`), queued jobs (`queue_outbox` on its partial index) and the
    last two hours' requests; run by the core schedule `limits.snapshot` (`server/schedule.ts`, every 5 minutes);
  - `getUsage(ctx)` (`settings.read`) for the Usage card, `usageForMetrics` for the gauges, `limitsToAlert` for the
    `limits` alert rule (`modules/errors/errors/server/alerts.ts`): each level once a day, and 80% not after 100% that day;
  - `assertTeamRoom` takes the team's roles from `TeamRole` (`kernel/actor.ts`).
- Where it is asked: `modules/media/media/server/media.ts` (uploads, replacements and crops: storage and
  `assertTeamRoom`), `modules/files/files/server/files.ts` (`put`: storage), `modules/content/entries/server/collections.ts`
  (`create`: entries and `assertTeamRoom`), `modules/team/team/server/team.ts` (created or made active again: team members
  and `assertTeamRoom`), `modules/accounts/accounts/server/auth.ts` (Better Auth's `user.create.before` refuses early, 409
  `LIMIT_USERS`; its transaction ends before the insert, so `account.create.before` counts again with the new user in
  it, under the lock, and deletes and refuses a sign-up past the limit before its email goes),
  `modules/email/email/server/email.ts` (over the day: logged `limited`, not sent; `LIMIT_EXEMPT`, core's own sources `alerts`,
  `test`, `invitation`, `password-reset`, `email-change`, `accounts`, `backups` and `plugins` (the approval mail, never
  a module's own), and mail with a link always go; a planned `notify` ends `skipped` with `limited`), `kernel/queue/module-jobs.ts` (a module's `enqueueJob`, through the room check port `RoomCheck` this part sets with `setRoomCheck`).
- `apps/api`: `config.ts` (`SHADE_LIMIT_STORAGE_MB`, `SHADE_LIMIT_DATABASE_MB`, `SHADE_LIMIT_ENTRIES`,
  `SHADE_LIMIT_TEAM_MEMBERS`, `SHADE_LIMIT_ACCOUNTS`, `SHADE_LIMIT_EMAILS_PER_DAY`, `SHADE_LIMIT_QUEUED_JOBS`,
  `SHADE_LIMIT_API_REQUESTS_PER_MONTH`: a whole number from 1, or empty for none), `server.ts` (`setLimits`), `http/middleware/usage.ts` (`countRequests` on
  the content and user routes), `GET /api/settings/usage` (`http/controllers/settings.ts`), the gauges
  `shade_limit_used` and `shade_limit_max` (`metrics/collectors.ts`).
- Admin: `admin/components/UsageCard.vue` (Settings, `#usage`), `admin/components/LimitsBanner.vue` (both layouts, at
  80% and 100%, for `settings.read`, asked every 5 minutes), texts in `admin/locales`.

## Tests

- `shade/test/modules/operations/limits/server/limits.test.ts` (Postgres): maxima in bytes and empty ones ignored; nothing refused
  without a limit; team members counted exactly, deactivating makes room and reactivating past it is refused; the
  three team members added at once for the last room; the snapshot read for counted limits, counted live when it is
  older than two rounds, and emails counted live after midnight in the site's time zone; the database limit for the
  team only; the snapshot with requests per hour counted once and old hours pruned, at the 62-day edge; the Usage
  card's levels and its permission; alerts once a day per level, also when the use moves between 80% and 100%.
- `shade/test/modules/media/media/server/media.test.ts`: an upload past the storage limit refused, deleting makes room.
- `shade/test/modules/email/email/server/email.test.ts`: mail over the day's limit logged `limited`, SHADE's own sent.
- `shade/test/modules/accounts/accounts/server/accounts.test.ts`: a sign-up past the accounts limit gets 409 with the key; of two
  sign-ups at once for the last room, one stays and only it gets an email.
- `apps/api/test/config.test.ts`: the variables, and a limit that is not a whole number from 1 refused at start.
- `apps/api/test/sweep/access-table.ts`: `GET /api/settings/usage`; `shade/test/contract/service-access.ts`.
- `e2e/tests/usage.spec.ts`: the Usage card with the test server's two limits, read only and accessible.
