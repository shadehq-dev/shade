# Settings

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes. The site settings and the feature switch (decision 0032) are described in their own files' comments
(`server/settings.ts`, `server/features.ts`); this file starts with maintenance mode.

## Maintenance mode

What [Maintenance mode](https://docs.shadehq.dev/run/maintenance-mode) in the docs is made of in the code, and its tests
(decision 0041).

### Code

- **The switch**: `server/maintenance.sql.ts` (`maintenance`, one row: on, the message of at most 200 characters, since,
  by whom; migration `0042_settings_maintenance`), `server/maintenance.ts` (`readMaintenance`, `refreshMaintenance`,
  `getMaintenance`, `setMaintenanceMode`, `switchMaintenanceAsSystem`), `shared/maintenance.ts` (`MaintenanceInfo`,
  `MaintenanceMessage`, `SetMaintenanceInput`). Audited as `maintenance.on` (also a new message) and `maintenance.off`,
  announced on the `maintenance` channel.
- **What each container keeps**: `shade/kernel/maintenance.ts` (`setMaintenance`, `setMaintenanceForced` for
  `SHADE_MAINTENANCE=true`, `isMaintenanceOn`, `onMaintenanceChange`, `maintenanceRefusal`: 503 `UNAVAILABLE`, key
  `api.errors.maintenance`, the admin's message in `params.message`). Every container re-reads it on the channel and every
  5 seconds (`apps/api/src/bootstrap/follow.ts`).
- **Who**: the action `maintenance.manage` (`kernel/actions.ts`): the admin role only; never a custom role's
  (`features/team/shared/roles.ts`), a plugin's (`PLUGIN_FORBIDDEN_PREFIXES`), an automation token's or MCP's.
- **The gate**: `apps/api/src/http/middleware/maintenance.ts`: `maintenanceGate` (app-wide, `bootstrap/app.ts`),
  `refuseVisitors` (the user API, after CORS, `routes/user.ts`), `allowTeamMember` (the team's API, once the session is
  read, `http/middleware/auth.ts`). `http/errors.ts` sets `Retry-After: 120` and reports nothing.
- **Background work**: the scheduler skips due times (`kernel/schedules/scheduler.ts`), the queue consumer claims nothing
  (`kernel/queue/consumer.ts`), processes stop and start again (`apps/api/src/bootstrap/processes.ts`), rebuilds wait
  (`features/publishing/server/rebuild-trigger.ts`), open live streams and sockets end (`apps/api/src/server.ts`).
- **Health**: `checks.maintenance` in `apps/api/src/bootstrap/readiness.ts`; never unready for it.
- **Console**: `apps/api/src/console/maintenance.ts` (`node console/maintenance.mjs on|off [--message <text>]`), and the
  restore's refusal and switch (`apps/api/src/console/restore.ts`).
- **Admin**: `admin/components/MaintenanceSwitch.vue` (the Settings card), `apps/admin/app/components/MaintenanceBanner.vue`,
  `apps/admin/app/pages/maintenance.vue` ("back soon"), `apps/admin/app/composables/useMaintenance.ts`, and
  `features/team/admin/composables/useSession.ts` (the refusal at sign-in).
- **Frontends**: the islands' runtime says `closed` for a route call or a form sent while it is on
  (`packages/render/src/island.ts`, `packages/tree/src/events.ts`); `ShadeApiError.key` and `isMaintenance`
  (`shade/sdk/index.ts`).

### Tests

- `shade/test/kernel/maintenance.test.ts`, `shade/test/features/settings/server/maintenance.test.ts`
- `shade/test/kernel/schedules/scheduler.test.ts`, `shade/test/kernel/queue/consumer.test.ts`,
  `shade/test/features/publishing/server/rebuild-trigger.test.ts`
- `apps/api/test/http/middleware/maintenance.test.ts`, `apps/api/test/bootstrap/readiness.test.ts`,
  `apps/api/test/console/maintenance.test.ts`, `apps/api/test/console/restore.test.ts`, the access sweep
  (`apps/api/test/sweep/access-table.ts`)
- `packages/render/test/island.test.ts`
- `e2e/tests/maintenance.spec.ts`

## Usage limits

- The Usage card (decision 0045 point 9) is `features/limits`' (`UsageCard`), shown in `admin/pages/settings.vue` at `#usage` for `settings.read`.
