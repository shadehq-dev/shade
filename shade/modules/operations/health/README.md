# Health

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The modules' health for an admin (decision 0003 point 20.6), and the outside services SHADE stopped calling for a while
(decision 0018 point 13.10): a part of the `operations` module. The round that measures each module and pauses one that
keeps failing is the kernel's fault boundary (`kernel/modules/fault-boundary.ts`, decision 0019 point 1.1), with the
thresholds it shares with the modules' health (`kernel/modules/measures.ts`); this part lists what it measures and shows
it. It has no tables. Each module's health stays in the module manager (`modules/packages/packages/server/health.ts`,
decision 0013 point 19). The Settings screen's switch and resume are the settings part's
(`modules/settings/settings/server/module-switches.ts`).

## Code

- **Module health** (`server/module-health.ts`): `listModuleHealth` (`packages.read`, `GET /api/modules/health`), every
  module's health as the kernel measures it (`measureModules`): its state, its problems (a part's failed schedule run,
  10 or more errors in this hour and the hour before, jobs that gave up this week, counted from the last resume) and
  when and why it was paused.
- **Outside services** (`server/outside-services.ts`): `listOutsideServices` (`packages.read`, `GET
  /api/outside-services`) and `retryOutsideService` (`modules.manage`, `POST /api/outside-services/retry`, audited
  `breakers.reset`, announced on `breakers` so every container calls `forgetOpenBreakers`; NOT_FOUND
  `health.outsideServices.errors.notOpen` for a breaker that closed meanwhile), on the kernel's `listBreakers` and
  `resetBreaker`.
- **Shared** (`shared/health.ts`): `ModuleHealth` (the kernel's type, `kernel/module-switch.ts`), `OutsideService`,
  `RetryOutsideServiceInput`.
- **Admin:** `ModuleHealthCard.vue` and `OutsideServicesCard.vue`, shown on the module manager's Modules page, which
  fetches both and refreshes them with the modules' health; a module's own breakers show on its `InstalledModuleHealthCard.vue`
  (prop `outside`) and never make it unhealthy. Texts under `health.moduleHealth` and `health.outsideServices`.
- **Controllers:** `apps/api/src/http/controllers/module-health.ts` and `outside-services.ts`.

## Tests

- `shade/test/modules/operations/health/server/module-health.test.ts` (Postgres): the list and its permission.
- `shade/test/kernel/modules/fault-boundary.test.ts`: the round itself (pausing, the alert, the query count).
- `shade/test/modules/operations/health/server/outside-services.test.ts`: the list, Try now, the permissions, NOT_FOUND.
- `e2e/tests/modules.spec.ts` (a paused module on the Modules page), `e2e/tests/outside-services.spec.ts`.
