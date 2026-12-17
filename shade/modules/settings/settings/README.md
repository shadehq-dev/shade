# Settings

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

## Site settings

### Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the settings module’s actions
  `settings.read` and `settings.update` (both also the system’s, and both shared gates: every module’s settings are
  read and changed under them) and `maintenance.manage` (`defineModulePermissions`), gathered in
  `shade/exports/permissions.ts`.
- **The row**: `server/settings.sql.ts` (`settings`, one row, `id` 1, its `values` a `Record<string, unknown>`; no row
  reads as `DEFAULT_SETTINGS`) and
  `shared/settings.ts` (`SiteSettings`: the site's name, Site URL, time zone (`timeZone`, decision 0017 point 5), SEO defaults, languages and what differs per
  language; `PublishedSettings`, without the SEO defaults and translations; `UpdateSiteSettingsInput`; `settingsIn`).
- **The modules' cache** (`../cache/README.md`): a change clears its `site` tag after it committed.
- **Services**: `server/settings.ts`. `getSettings` (`settings.read`), `getPublicSettings` (the name, URL and languages
  for every team member with `content.read`), `updateSettings` (`settings.update`: a partial update, `defaultSeo` with
  any of its fields, merged onto the current values and checked as a whole, audited as `settings.update` with the changed paths, a rebuild requested after
  commit; `languages` and `translations`, each sent whole, are checked against the `baseUpdatedAt` the screen sends,
  the `updatedAt` `getSettings` gives, with CONFLICT `common.errors.changedMeanwhile`, which the Settings screen's
  cards show with `ChangedMeanwhileAlert` and a reload; a change of the default language takes the `settings.language`
  lock before it looks for content, which entry creation holds shared (`holdDefaultLanguage`), so a first entry being
  stored is waited for and then counted; a changed Site URL or time zone is announced on the `site` channel), `readSiteSettings` (server code and the
  content API). The API reads the row once per request (`withSettingsRead`, its request middleware; read and publish
  speed RP4): outside transactions every service that asks gets that read; a transaction reads the row itself, but
  for a read-only one that shares it (`shareSettingsRead`, the modules' read models); a change of the settings in the
  request forgets the read (`test/modules/settings/settings/server/settings.test.ts`, "read once per request").
- **Reading field by field** (`readSettings`): a missing field takes its default, and so does one that no longer fits
  (a time zone the runtime no longer knows), logged once; the others are kept. A save writes such a field back as it
  was stored unless it replaces it (`toStore`), so no default is ever saved that an admin has not seen.
- **Languages** (decision 0008): `Languages` in `shared/settings.ts` (a default and up to 20 others, each once, hidden
  until made visible), `readLanguages`, `getLanguages` and `publicLanguage` (the language a public read asks for:
  NOT_FOUND for a hidden or unknown one). The default language is fixed once there is content (`hasContent`, `modules/content/references`). Admin:
  `admin/composables/useLanguages.ts`.
- **The Site URL** (decision 0016 point 5): team members with Settings access change it (`settings.update`), everything
  else reads it. The API reads its origin once (`Runtime.siteOrigin()`) and keeps it until a change is announced on the
  `site` channel or the 60-second safety re-read, so a change on the `admin` container role reaches the `public` one's
  processes: CORS on the user API, the users' sign-in's trusted origins (Better Auth takes them as a function), the
  admin's Content-Security-Policy (`frame-src`) and the link in a confirmation email a team member resends. The
  `shade()` Astro integration takes Astro's `site` from `GET /api/v1/content/site` unless the site sets `site` itself.
  `SITE_URL` is not read. At start-up users' email links and the sign-in cookie belong to `SHADE_USER_URL` (else
  `SHADE_API_URL`), and the API warns on the container roles that serve visitors when its host is not the site's. A
  frontend's own variables keep their names: its `SHADE_API_URL` is the API as that frontend reaches it (for a site's
  build often `http://shade-api:4000`), `SHADE_USER_URL` where visitors' browsers reach the user API, `USER_API_URL`
  where the site's Caddy forwards them; `.env.example` and the deployment guide say which is which.
- The default social image is answered as a media user (`registerMediaUsers('settings', …)`, `modules/content/references`).
- **Admin**: the Settings screen is the admin app's (`apps/admin/app/pages/settings.vue`): it puts together the cards of
  several parts above settings, so it lives in the app, which assembles them; settings keeps its own cards
  (`admin/components/`), the About page (`admin/pages/about.vue`) and the texts (`settings.*`).

### Tests

- `shade/test/modules/settings/settings/server/settings.test.ts`: defaults, audit and rebuild only on a change, one SEO field
  alone, a stored field that no longer fits (the others kept, never saved over unseen), no build hook or Preview
  address any more, what every team member may read.
- `shade/test/modules/settings/settings/server/settings.languages.test.ts`: the languages, added and made visible, and the
  default fixed once there is content.

## Admin themes

The admin's look as data (decision 0012 point 12).

### Code

- **The schema, check and presets**: `modules/team/team/shared/appearance.ts` (`Theme`, `contrastFailures`, `resolveColours`, `PRESETS`,
  `resolveTheme`, `themeProperties`), shared by the server and the admin.
- **Services**: `server/settings.ts`. `getAppearance` (any signed-in team member: their own theme, the team's default and the
  one in use), `setOwnAppearance` (their own, stored in `team_members.appearance`, audited as `team.update`) and
  `setTeamAppearance` (`settings.update`; the team's default is the settings value `teamTheme`, which `updateSettings`
  never takes and the public settings leave out). Each save answers `getAppearance`'s shape.
- **API**: `GET` and `PUT /api/me/appearance`, `PUT /api/settings/appearance`.
- **Admin**: `apps/admin/app/composables/useAppearance.ts` puts the theme on the page as variables and data attributes
  (`layouts/default.vue`).

### Tests

- `shade/test/modules/team/team/shared/appearance.test.ts`: the contrast check, the presets, which theme applies and what the page takes.
- `shade/test/modules/settings/settings/server/settings.appearance.test.ts`: the levels, the permission, refusing low contrast, and
  that a settings update cannot write the team's theme.

## Module switch

What switching switchable modules off, pausing and resuming them is made of (decision 0003 points 20.5 and 20.6).

### Code

- **The table and the switch are the kernel's** (decision 0019 point 1.1): `shade/kernel/modules/module-switches.sql.ts`
  (`module_switches`, one row per switchable module switched off or on again, with its pause; a module without a row
  is on) and `shade/kernel/modules/module-switches.ts`: `moduleSwitchRows`, `refreshModuleSwitch` (at start, where a row whose
  name no module in `shade/exports/modules.ts` has stops the start, and on every re-read, which skips such a row with a
  warning, as `listModules` and the fault boundary's round do: an older container keeps serving beside a newer release), the helpers this part
  writes through (`lockModuleSwitch`, `moduleSwitchRow`, `writeModuleSwitch`), and `pauseModule` (the system only: the
  kernel's fault boundary, `kernel/modules/fault-boundary.ts`; audited as `modules.pause` through the audit part's
  writer).
- **Services**: `server/module-switches.ts`. `listModules` and `setModule` (`modules.manage`: admins; one switch at a time on
  an advisory lock, audited as `modules.enable` and `modules.disable`; switching off clears a pause, switching on
  again sets `resumedAt`, so the fault boundary counts only what fails from then on), `listOffModules`
  (any signed-in team member) and `resumeModule` (admins; `modules.resume`). Every change is announced on the
  `modules` channel.
- **What each container keeps**: `shade/kernel/module-switch.ts` (`setModuleSwitch`, `moduleState`, `isModuleOn`,
  `assertModuleOn`), re-read on the `modules` channel, every 60 seconds and after Redis comes back
  (`apps/api/src/bootstrap/follow.ts`).
- **Admin**: `admin/components/ModuleSwitches.vue` (the Settings card, `/settings#modules`, admins: a switch per
  module, asking before switching off, saying what stops and that the data stays).
- **Who may switch**: `modules.manage` is never part of a custom role, a module's, an automation token's or MCP's.
  VALIDATION for a module that has no switch, NOT_FOUND for an unknown name; a row for a module that has no
  switch is ignored, and asking for the state a module already has does nothing. Resuming:
  `POST /api/settings/modules/:name/resume`.
- **What off does** (each gate asks `isModuleOn`):
  - routes: `moduleOn(name)` (`apps/api/src/http/middleware/modules.ts`) at the head of the module's routes
    answers NOT_FOUND (`/api/webhooks`, `/api/payments` and the provider's webhook, the content API's data sources and
    search); a route asked for `text/event-stream` answers as usual instead of streaming while realtime is off;
  - the admin hides the module's sidebar entries and pages (`offModules` from `/api/packages/catalog/switches`);
  - schedules tagged with the module (`BackgroundSchedule.feature`, `ScheduledWork.feature`; today search's
    `search.reconcile`) skip their due times; retention's purge keeps running for the module's data;
  - queued jobs of a queue tagged with it (`QueueSettings.feature`: `events.deliver`, `webhooks.deliver`,
    `notify.send` and search's jobs) are neither sent by the relay nor claimed, so they wait and run when it is on
    again; jobs already running finish;
  - subscribers of the event bus with the module (`subscribe(…, { feature })`): an immediate one skips, a durable
    one's deliveries wait as the module's queued jobs do;
  - a module's call through a capability that names the module (`CapabilityDefinition.feature`) is refused by
    `requireCapability` with NOT_FOUND.
- **What paused does**: the same gates stop, but the routes and module calls answer UNAVAILABLE (503, key
  `settings.errors.modulePaused`), and the admin keeps the module's screens so an admin can resume it.

### Tests

- `shade/test/modules/settings/settings/server/module-switches.test.ts` (Postgres): switching off and on, audits and messages, admins
  only, resuming, and on again starting fresh.
- `shade/test/kernel/modules/module-switches.test.ts` (Postgres): reading the switch again, refusing an unknown module's
  row at start and skipping it with a warning afterwards, pausing as the system and never unaudited.
- `shade/test/kernel/module-switch.test.ts`, `apps/api/test/routes/modules.test.ts`, `shade/test/kernel/schedules/scheduler.test.ts`,
  `shade/test/kernel/queue/consumer.test.ts`, `shade/test/kernel/events.test.ts`,
  `shade/test/kernel/queue/queue.test.ts`, `e2e/tests/modules.spec.ts`.

## Maintenance mode

What [Maintenance mode](https://docs.shadehq.dev/run/maintenance-mode) in the docs is made of in the code, and its tests
(decision 0004 point 14).

### Code

- **The switch**: `server/maintenance.sql.ts` (`maintenance`, one row: on, the message of at most 200 characters, since,
  by whom), `server/maintenance.ts` (`readMaintenance`, `refreshMaintenance`,
  `getMaintenance`, `setMaintenanceMode`, `switchMaintenanceAsSystem`), `shared/maintenance.ts` (`MaintenanceInfo`,
  `MaintenanceMessage`, `SetMaintenanceInput`). Audited as `maintenance.on` (also a new message) and `maintenance.off`,
  announced on the `maintenance` channel.
- **What each container keeps**: `shade/kernel/maintenance.ts` (`setMaintenance`, `setMaintenanceForced` for
  `SHADE_MAINTENANCE=true`, `isMaintenanceOn`, `onMaintenanceChange`, `maintenanceRefusal`: 503 `UNAVAILABLE`, key
  `api.errors.maintenance`, the admin's message in `params.message`). Every container re-reads it on the channel and every
  5 seconds (`apps/api/src/bootstrap/follow.ts`).
- **Who**: the action `maintenance.manage` (`kernel/actions.ts`): the admin role only; never a custom role's
  (`modules/team/team/shared/roles.ts`), a module's, a token's or MCP's (class `admin`, `CEILINGS`).
- **The gate**: `apps/api/src/http/middleware/maintenance.ts`: `maintenanceGate` (app-wide, `bootstrap/app.ts`),
  `refuseVisitors` (the account API, after CORS, `routes/account.ts`), `allowTeamMember` (the team's API, once the session is
  read, `http/middleware/auth.ts`). `http/errors.ts` sets `Retry-After: 120` and reports nothing.
- **Background work**: the scheduler skips due times (`kernel/schedules/scheduler.ts`), the queue consumer claims nothing
  (`kernel/queue/consumer.ts`), processes stop and start again (`apps/api/src/bootstrap/processes.ts`), rebuilds wait
  (`modules/delivery/content-delivery/server/rebuild-trigger.ts`), open realtime streams and sockets end (`apps/api/src/server.ts`).
- **Health**: `checks.maintenance` in `apps/api/src/bootstrap/readiness.ts`; never unready for it.
- **Console**: `apps/api/src/console/maintenance.ts` (`node console/maintenance.mjs on|off [--message <text>]`, audited
  as `system: maintenance`; it needs `DATABASE_URL`, and `REDIS_URL` only to announce), and the restore's refusal and
  switch (`apps/api/src/console/restore.ts`): `restore --replace` asks Redis for the worker heartbeat first, refuses
  while one is younger than two minutes or Redis cannot be asked (unless `--worker-stopped`, which a fresh heartbeat
  overrides), and after its comparison with the manifest, also when it finds a difference, switches maintenance on in
  the restored database as `system: restore`, beside the erasures to redo. The docs' restore steps: set
  `SHADE_MAINTENANCE=true` on `admin` and `public`, stop the worker, restore, remove the variable, start everything.
- **`SHADE_MAINTENANCE=true`** is read only in `apps/api/src/config.ts`: the container skips start-up and metrics (no
  database, no Redis, no modules), answers the always-open routes and the admin's files, refuses everything else, and
  its `/health` leaves out the `redis` and `database` checks.
- **Always open**: `/health`, `/health/live`, `/.well-known/security.txt`, `/api/v1/openapi.json`, the admin's own files
  and reading uploads. The user API is refused after CORS, so a page reads the refusal and its preflight is answered;
  the islands' statuses are `closed` (`CALL_ROUTE_STATUSES`, `SEND_FORM_STATUSES`). At sign-in a signed-out team member
  still gets 401 from `/api/auth/me` and every sign-in route stays open; once the session is read, the team's API
  refuses those without `maintenance.manage`. Rebuilds are held per container: one is asked when it turns off if any
  was asked meanwhile.
- **Admin**: `admin/components/MaintenanceSwitch.vue` (the Settings card), `apps/admin/app/components/MaintenanceBanner.vue`,
  `apps/admin/app/pages/maintenance.vue` ("back soon"), `apps/admin/app/composables/useMaintenance.ts`, and
  `modules/team/team/admin/composables/useSession.ts` (the refusal at sign-in).
- **Frontends**: the islands' runtime says `closed` for a route call or a form sent while it is on
  (shade-frontend's `packages/render/src/island.ts`, shade-frontend's `packages/tree/src/events.ts`); `ShadeApiError.key` and `isMaintenance`
  (`shade/sdk/index.ts`).

### Tests

- `shade/test/kernel/maintenance.test.ts`, `shade/test/modules/operations/status/server/maintenance.test.ts`
- `shade/test/kernel/schedules/scheduler.test.ts`, `shade/test/kernel/queue/consumer.test.ts`,
  `shade/test/modules/delivery/content-delivery/server/rebuild-trigger.test.ts`
- `apps/api/test/http/middleware/maintenance.test.ts`, `apps/api/test/bootstrap/readiness.test.ts`,
  `apps/api/test/console/maintenance.test.ts`, `apps/api/test/console/restore.test.ts`, the access sweep
  (`apps/api/test/sweep/access-table.ts`)
- shade-frontend's `packages/render/test/island.test.ts`
- `e2e/tests/maintenance.spec.ts`

## Usage limits

- The Usage card (decision 0004 point 15.9) is `features/limits`' (`UsageCard`), shown on the Settings screen (`apps/admin/app/pages/settings.vue`) at `#usage` for `settings.read`.
