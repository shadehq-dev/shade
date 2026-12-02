# Health

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Each core feature's health and fault boundary (decision 0003 point 20.6), and the outside services SHADE stopped calling
for a while (decision 0018 point 13.10). A feature of its own since 15 November 2026 (it was in the plugin manager;
decision 0002, batch S2), a module of its own until it moves into the kernel (decision 0019 point 1). It has no tables: it reads the module switches through settings,
failed jobs through the queue and errors through the error log, and keeps a stretch of trouble in Redis. Each plugin's
health stays in the plugin manager (`features/plugin-manager/server/health.ts`, decision 0013 point 19), which measures
with this feature's thresholds. The module switches stay in settings (`features/settings/server/module-switches.ts`).

## Code

- **Measures** (`server/measures.ts`, through the front door for the plugins' health): `HEALTH_CHECK_INTERVAL_MS` (a
  round every 5 minutes), `PLUGIN_ERRORS_UNHEALTHY` (10 errors in this hour and the hour before),
  `FAILED_JOBS_WINDOW_MS` (7 days), `PLUGIN_UNHEALTHY_ALERT_MS` (10 minutes before the alert), and
  `recordScheduleRun`, the scheduler's `onRun` on the worker, which keeps each schedule's last run in Redis under
  `schedule-run:<name>` (`scheduleRunKey`) for eight days.
- **Feature health** (`server/feature-health.ts`): `listFeatureHealth` (`plugins.read`, `GET /api/features/health`),
  `runFeatureHealth` (one round on the worker) and `featureHealthSchedule` (the `features.health` schedule every 5
  minutes as the system on one worker per due time). It counts a feature's schedules (a failed last run), its queued
  jobs (`failedJobsOfFeature`: any that gave up this week) and `featureErrorHours` (10 or more in this hour and the hour
  before) exactly as a plugin's are counted, only from the last resume on (`module_switches.resumed_at`), and pauses an
  switchable module past them (`pauseModule` in the settings part: stored in `module_switches`, audited
  `features.pause`, announced on `features`); a required feature is only listed, and raises the `feature-health` alert
  (registered in `server/alerts.ts`) after 10 minutes unhealthy. Routes' errors are not counted; a durable subscriber's delivery that gave up counts as a job of its feature's.
  Errors are attributed where they are recorded: the worker sets `error_log.feature` for a feature's schedules and
  queues. Browsers' reports are not counted either. The gauge `shade_feature_state{feature,state}` reports each
  feature's state.
- **Outside services** (`server/outside-services.ts`): `listOutsideServices` (`plugins.read`, `GET
  /api/outside-services`) and `retryOutsideService` (`features.manage`, `POST /api/outside-services/retry`, audited
  `breakers.reset`, announced on `breakers` so every container calls `forgetOpenBreakers`; NOT_FOUND
  `health.outsideServices.errors.notOpen` for a breaker that closed meanwhile), on the kernel's `listBreakers` and
  `resetBreaker`.
- **Shared** (`shared/health.ts`): `FeatureHealth`, `OutsideService`, `RetryOutsideServiceInput`.
- **Admin:** `FeatureHealthCard.vue` and `OutsideServicesCard.vue`, shown on the plugin manager's Plugins page, which
  fetches both and refreshes them with the plugins' health; a plugin's own breakers show on its `PluginHealthCard.vue`
  (prop `outside`) and never make it unhealthy. Texts under `health.featureHealth` and `health.outsideServices`.
- **Controllers:** `apps/api/src/http/controllers/feature-health.ts` and `outside-services.ts`.

## Tests

- `shade/test/features/health/server/feature-health.test.ts` (Postgres, the ports in memory): the list and its
  permission, pausing an switchable module on errors, a failed schedule run or failed jobs, counting only after a resume,
  a required feature reported and alerted once per stretch, the schedule.
- `shade/test/features/health/server/outside-services.test.ts`: the list, Try now, the permissions, NOT_FOUND.
- `shade/test/features/errors/server/alerts.test.ts`: the `feature-health` alert throttled, emailed and switchable.
- `e2e/tests/modules.spec.ts` (a paused feature on the Plugins page), `e2e/tests/outside-services.spec.ts`.
