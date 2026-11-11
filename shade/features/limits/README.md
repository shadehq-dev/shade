# Usage limits

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Why, and the rules: decision [0045](../../../docs/decisions/0045-usage-limits-per-instance.md). For operators: the
`SHADE_LIMIT_*` variables in the docs' run pages; for the team: the Usage card in the guide's Settings page.

## Code

- `shade/features/limits/shared/limits.ts`: `LIMIT_NAMES` (`storage`, `database`, `entries`, `team-members`, `users`,
  `emails-per-day`, `queued-jobs`, `api-requests`), `LIMITS_IN_MB`, and the Usage card's `LimitUsage` and
  `UsageOverview`.
- `shade/features/limits/server/limit-usage.sql.ts`: `limit_usage` (limit, period, used, taken at, alerted; key limit
  and period), migration `0044_limits_usage`. Period `''` is the worker's snapshot of a limit, an hour
  (`2026-11-11T14`, UTC) is that hour's API requests (kept 62 days), `alert` the last level alerted that day.
- `shade/features/limits/server/limits.ts` (foundation):
  - `setLimits` (from `apps/api/src/config.ts` at start; no argument clears them, for tests) and `limitMax` (bytes for
    storage and the database);
  - `registerUsageCount(limit, part, count)`: each owning part's count, in its `server/limit-counts.ts` (media and
    files for storage; entries, team, users, email and queue);
  - `assertRoom(db, limit, adding)`: `CONFLICT` with `limits.errors.<limit>` past the maximum. Storage, team members
    and users are counted live under an advisory lock per limit (pass the write's transaction); the others read the
    snapshot. `hasRoom` answers without refusing (email, users). `assertTeamRoom(db, actor)`: the database limit, for
    the team's roles only;
  - `countRequest(counters)`: one hit per content or user API request, per UTC hour, on the counters port;
  - `takeUsageSnapshot`: the database size (`pg_database_size`), entries, emails today, queued jobs and the last two
    hours' requests; run by the core schedule `limits.snapshot` (`server/schedule.ts`, every 5 minutes);
  - `getUsage(ctx)` (`settings.read`) for the Usage card, `usageForMetrics` for the gauges, `limitsToAlert` for the
    `limits` alert rule (`features/errors/server/alerts.ts`).
- Where it is asked: `features/media/server/media.ts` (uploads, replacements and crops: storage and
  `assertTeamRoom`), `features/files/server/files.ts` (`put`: storage), `features/entries/server/collections.ts`
  (`create`: entries and `assertTeamRoom`), `features/team/server/team.ts` (created or made active again: team members
  and `assertTeamRoom`), `features/users/server/auth.ts` (Better Auth's `user.create.before`: 409 `LIMIT_USERS`),
  `features/email/server/email.ts` (over the day: logged `limited`, not sent; `LIMIT_EXEMPT` and mail with a link
  always go), `features/queue/server/plugin-jobs.ts` (a plugin's `enqueueJob`).
- `apps/api`: `config.ts` (`SHADE_LIMIT_*`), `server.ts` (`setLimits`), `http/middleware/usage.ts` (`countRequests` on
  the content and user routes), `GET /api/settings/usage` (`http/controllers/settings.ts`), the gauges
  `shade_limit_used` and `shade_limit_max` (`metrics/collectors.ts`).
- Admin: `admin/components/UsageCard.vue` (Settings, `#usage`), `admin/components/LimitsBanner.vue` (both layouts, at
  80% and 100%, for `settings.read`), texts in `admin/locales`.

## Tests

- `shade/test/features/limits/server/limits.test.ts` (Postgres): maxima in bytes and empty ones ignored; nothing refused
  without a limit; team members counted exactly, deactivating makes room and reactivating past it is refused; the
  snapshot read for counted limits; the database limit for the team only; the snapshot with requests per hour counted
  once and old hours pruned; the Usage card's levels and its permission; alerts once a day per level.
- `shade/test/features/media/server/media.test.ts`: an upload past the storage limit refused, deleting makes room.
- `shade/test/features/email/server/email.test.ts`: mail over the day's limit logged `limited`, SHADE's own sent.
- `shade/test/features/users/server/users.test.ts`: a sign-up past the users limit gets 409 with the key.
- `apps/api/test/config.test.ts`: the variables, and a limit that is not a whole number from 1 refused at start.
- `apps/api/test/sweep/access-table.ts`: `GET /api/settings/usage`; `shade/test/contract/service-access.ts`.
- `e2e/tests/usage.spec.ts`: the Usage card with the test server's two limits, read only and accessible.
