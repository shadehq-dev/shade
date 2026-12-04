# Module manager

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

## Managing modules

What [Modules](https://docs.shadehq.dev/guide/plugins/managing) in the docs is made of in the code, and its tests.

### Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the modules module’s actions
  `packages.read` and `packages.manage` (both also the system’s) (`defineModulePermissions`), gathered in
  `shade/exports/permissions.ts`.
How to write a module (manifest, routes, settings, guards, migrations) is in
[Modules](https://docs.shadehq.dev/developers/plugins); the architecture is in
[Architecture](https://docs.shadehq.dev/developers/architecture). Map of the switching side:

- **Service:** `shade/features/packages/server/modules.ts`: `listInstalledModules`, `listEnabledModules`, `setModuleEnabled`,
  `switchInstalledModule`, `updateModuleSettings`, `getModuleSettings` (decrypted, server only, no permission check),
  `refreshInstalledModuleSwitch`. `updateModuleSettings` and an untrusted module's admin page (`saveUntrustedModulePage`) take
  the `baseUpdatedAt` their form loaded (`InstalledModuleInfo.settings.updatedAt`, `UntrustedModulePage.updatedAt`) and refuse a
  save over a newer one (CONFLICT `common.errors.changedMeanwhile`; the forms show `ChangedMeanwhileAlert`). The
  turn-off checks the module's guards again in the switch's transaction, the uninstall backs up under the `plugins`
  lock in its own transaction, a package's removal waits for an install in flight (`plugin-packages` first), and an
  untrusted install checks "Allow untrusted modules" again under the lock that its switch takes too.
- **Turn-off and uninstall:** `shade/features/packages/server/turn-off.ts`: `getModuleImpact`, `turnOffModule`,
  `exportModuleData`, `uninstallModule`, `listModuleBackups`, `getModuleBackup`, `deleteModuleBackup`. `uninstallModule`
  also removes what the module's own-data registrations keep for it (`registerModuleOwnedData`). Exporting a module's data
  and uninstalling or removing a module (trusted or untrusted) take a session only, never a token (the `personal`
  group of `apps/api/src/routes/api.ts`, decision 0010 point 14).
- **Shared types and inputs:** `shade/features/packages/shared/modules.ts` (`InstalledModuleInfo`, `ModuleImpact`,
  `TurnOffModuleInput`, `UpdateModuleSettingsInput`, `UninstallModuleInput`).
- **Tables:** `shade/features/packages/server/modules.sql.ts`: `plugins` (name, enabled, settings, secrets) and
  `module_backups` (module, version, rows, data).
- **Admin:** `shade/features/packages/admin/pages/plugins.vue`; components `ModuleSettingsForm.vue` (the fields under their `section` headings, on the page `plugin-settings/[name].vue` with the module's settings sections, in the settings area),
  `ModuleTurnOffModal.vue`, `ModuleUninstallModal.vue`; composable `useInstalledModuleSwitch.ts` (loads
  `/api/packages/catalog/enabled` into the shared switch; `useCan` re-checks when it changes).
  The approval, consent, turn-off and typed-confirm (uninstall, remove) dialogs cannot be closed while their request runs
  (`:dismissible="!busy"`, no close button, Cancel off), so their `done` is never lost and the list behind them reloads.
- **Kernel:** `shade/kernel/modules/define.ts` (the manifest type, `defineModule`), `loader.ts`
  (`validateModule`, and `moduleProblems`, its list without throwing, for the console's `plugin check`; `loadModules`, `activeMcpTools`, `matchModuleRoute`), `shade/kernel/schedules/scheduler.ts`
  (`Scheduler`, which runs the schedules on the worker container role), `switch.ts`
  (`setInstalledModuleSwitch`, `isInstalledModuleOn`, `setCollectionOwners`, `installedModuleOf`, `isAvailable`), `compat.ts` (`satisfiesVersion`, `isVersionRange`:
  the SHADE versions a module works with, its manifest's `shade`, decision 0011; `isRangeWithinMajor`: the ranges
  `requires` takes, an exact version, `^` or `~`, decision 0012) and `shade/kernel/version.ts`
  (`SHADE_VERSION`). A module's session route may declare `personal: true` (decision 0002 point 8): a signed-in
  team member's session only, never an automation token, as core's `personal` routes (decision 0010 point 14);
  the loader refuses it on any other route. The forms module's CSV export is its first user; file uploads on modules'
  public routes are not built. The SDK modules import is its own package, `@shadestack/module-sdk` (`shade/module-sdk/`).
  Server packages (decision 0011): `shade/features/packages/server/packages.ts`
  (`inspectModulePackage`, `installModulePackage`, `removeModulePackage`, `listModulePackages`, `requestRestart`,
  `latestRestartRequest`, `modulePackagesForStart`, `importedModules`, `unlistedCapabilities`), tables `module_packages`
  and `instance_restarts` (`packages.sql.ts`), the format and `SHARED_MODULES` in `shared/packages.ts`. Removing a
  package takes its team roles away and deactivates their members (`removeModuleRoles`, the team's front door; tested in
  `shade/test/features/packages/server/packages.test.ts`). Whether a
  module is trusted (decision 0011), its [trust](https://docs.shadehq.dev/developers/trust): `trustOf`, `trustClaimProblems` and
  `TRUST_CLAIM_KEYS` in `shade/kernel/modules/trust.ts`, the canonical JSON, signature check, package hash and key
  fingerprint in `shade/kernel/modules/signing.ts`, the instance's trust and each module's badge in
  `server/trust-info.ts` (`instanceTrust`, `moduleTrustView`; the badge reads `sandbox`, which only `untrustedModuleOf`
  sets: `validateModule` refuses it on a trusted module) with `TrustInfo` and `ModuleTrustView` in
  `shared/trust.ts`, the controller `apps/api/src/http/controllers/module-trust.ts`, the trust
  worked out at start in `runtime.moduleTrust()`, and in the admin `InstanceTrustCard.vue` and `ModuleTrustBadge.vue`
  (texts under `plugins.trust`). A trusted module's processes (decision 0013 point 12; [Processes](https://docs.shadehq.dev/developers/processes)):
  `server/process-status.ts` (`recordProcessStatus`, `listProcessStatus`, `requestProcessRestart`,
  `processRestartRequests`, `touchProcessStatus`, `purgeProcessStatus`, `processHealthOf`) and its table
  `module_process_status` (`process-status.sql.ts`), `ProcessStatusView` in `shared/processes.ts`, the controller
  `apps/api/src/http/controllers/module-processes.ts`, and in the admin `ModuleProcessesTable.vue` on each module's
  card (texts under `plugins.processes`). A process's long-lived connections (decision 0014 point 13; the `streams` of the `network` capability, `NetworkParamsSchema`):
  `server/connections.ts` (`moduleConnections`, `withProcessConnections`, `connectionVerdict`: `ctx.connections`, set on a process's own context only; the
  declared streams read at every attempt, refusals counted), the transports, limits and reconnecting in `shade/kernel/connections.ts` (the WebSocket client is `ws`, in `apps/api/src/threads/websocket-client.ts`), their states in `module_process_status.connections` and in `ModuleProcessesTable.vue` (tests:
  `shade/test/kernel/connections.test.ts`, `apps/api/test/threads/websocket-client.test.ts`, `shade/test/features/packages/server/connections.test.ts`). `server/module-socket.ts` is `moduleSocket(ctx, url)` (0014 point 13.6): a standard WebSocket over `ctx.connections`, no reconnect, each attempt counted against the module's limit for the host (`shade/test/features/packages/server/module-socket.test.ts`).
  Each module's health (the kernel's fault boundary, `kernel/modules/fault-boundary.ts`) and the outside services SHADE stopped calling are shown by the `health` part (`features/health`, its README); the Modules page shows its cards. Each module's health (decision 0013 point 19): `server/health.ts`
  (`listInstalledModuleHealth` and `installedModuleHealth`, `packages.read`; `runHealthChecks`, one round on the worker, and
  `installedModuleHealthSchedule`, the `packages.health` schedule every 5 minutes; the thresholds and `recordScheduleRun`, which
  keeps each schedule's last run in Redis under `schedule-run:<name>` for eight days, are the kernel's
  `kernel/modules/measures.ts`) and its table
  `module_health_checks` (`health.sql.ts`: the module's own check's last answer, `ok`, `outcome` `answered`, `timeout`
  or `failed`, a scrubbed note of at most 200 characters), `InstalledModuleHealth` and `HealthProblem` in `shared/health.ts`,
  the controller `apps/api/src/http/controllers/installed-module-health.ts` (`GET /api/packages/health`, `?plugin=`; `health` is
  a reserved module name), and in the admin `InstalledModuleHealthCard.vue` on the card of each module that is on, refreshed with
  the processes (texts under `packages.health`). Measured: a process `failed` or in `backoff` on a current worker, a
  schedule whose last run failed, and `PLUGIN_ERRORS_UNHEALTHY` (10) errors in this hour and the hour before
  (`moduleErrorCount` in the errors part: SHADE's own capture points only; a module route's error is recorded for its
  module), its webhook events that did not get through (`failedWebhooksOf` from the webhooks part, a `webhooks`
  problem). The module's own `health`
  check runs as the module's own actor with `HEALTH_CHECK_TIMEOUT_MS` (10 s); an untrusted module's goes through
  `SandboxHost.health` (`GET /__shade/health`). A module unhealthy for `PLUGIN_UNHEALTHY_ALERT_MS` (10 minutes) raises
  `package-health` through `raiseAlert`, once per stretch (kept in Redis under `plugin-unhealthy:<name>`). What a
  module may do (decision 0011), its [capabilities](https://docs.shadehq.dev/developers/capabilities): `shade/kernel/modules/capabilities/` (`index.ts` is its front door)
  (types, `registerCapability`, `resolveCapabilities`, `derivedCapabilities`, `capabilitiesBeyond`,
  `validateCapabilities`, `asksForMore`, `capabilityRefusal`), each feature part's `capabilityLines` (`manifest-parts.ts`), the definitions each
  feature registers (`server/capability-definitions.ts` for those without a provider of their own), the schemas and
  the consent's view model in `shared/capabilities.ts`, the states, the optional switch and the refusals in
  `server/capabilities.ts` (`capabilityStates`, `setOptionalCapability`, `assertCapability`, `needCapability`,
  `hasCapability`; table `module_capabilities`; a module's run state, the declaration, its rows and an admin's outbound limit, read in one statement and kept for the request or job step, forgotten by the module manager's writes through `forgetCapabilityStates`; decision 0019 point 8.3), a sandbox package's in `server/sandbox-capabilities.ts`. Written by
  `shade-module build`, shown and consented to on install (`accepted`), checked again at start. A package built
  before the declaration, with signed `abilities` instead, is refused.
  In the API: `plugin-packages.ts` (unpack, import, refuse a package whose code needs more than it declares), `package-imports.ts` (the shared modules, a `module.registerHooks` resolve hook),
  `shared-modules/`, the restart check in `server.ts`, the controller `http/controllers/module-packages.ts`
  (`/api/packages/packages`, `/api/packages/packages/restart`). The admin panel is
  `admin/components/ModulePackagesPanel.vue`.
- **The one install screen** (decision 0011 point 12, batch B4b of 0002): `admin/components/ModuleInstallModal.vue`,
  for a server package (`ModulePackagesPanel.vue`), an approval (`ModuleApprovalModal.vue`, which adds its checks and
  signing in again through the `checks` and `confirm` slots) and a sandbox package (`ModuleUntrustedPanel.vue`). Each
  path's answer is read as one `InstallConsent` (`shared/install.ts`: `packageInstallConsent`,
  `sandboxInstallConsent`, `acceptedCapabilities`, `optionalSwitches`; tested in
  `test/features/packages/shared/install.test.ts`). Where the module becomes trusted (a signed server package,
  an approval) the admin types its name; a sandbox package is confirmed with a checkbox (`plugin-install-accept`). Test
  ids `plugin-install-*` (e2e `plugins-packages`, `plugins-approvals`, `plugins-untrusted`); texts under
  `packages.install`.
- **What changed, on an update** (batch UP1): a package's optional, signed `changelog` (`shared/changelog.ts`:
  `ModuleChangelog`, at most 30 versions of 4000 characters; in server and sandbox packages), written by
  `shade-module build` from the module's CHANGELOG.md (`changelogFromMarkdown`, `module-sdk/tools/package.ts`). The
  summary (`summaryOf`) and the sandbox consent carry the versions after the installed one up to the new one
  (`changelogBetween`), and the install screen shows them on an update (`plugin-install-changelog`). Tested in
  `test/features/packages/shared/changelog.test.ts` and `module-sdk/test/tools/package.test.ts`.
- **For the update preview** (batch UP1): `installedPackagesForPlan(db)` gives each installed server package's
  version, `shade` range, `requires` and `contractAfter` (`features/upgrades`).
  A package's admin screens and site part (see *Writing a module*): `modulePackagesAdmin`,
  `modulePackageFile` and `modulePackagesSite` in `packages.ts` with the names and paths in `shared/admin-host.ts`;
  the routes `GET /api/packages/packages/admin`, `GET /api/packages/packages/:name/:version/*` and
  `GET /api/v1/content/module-sites`; in the admin `app/module-host.ts`, `composables/useModulePackages.ts` (called by
  `middleware/auth.global.ts`), the sidebar in `layouts/default.vue` and the component map in
  `modules/shade-installed-modules.ts`; on the site shade-frontend's `packages/astro/src/integrations/plugin-sites.ts` and
  `site/src/installed.ts`; the compiler `shade/module-sdk/tools/admin.ts`.
  Packaging: `shade/module-sdk/tools/package.ts` and the `shade-module` command (`tools/cli.ts`,
  `bin/shade-module.mjs`): build and sign a module's package, `format: 2` (see *Writing a module*).
  `dev.ts`: development mode (`devModuleFolders`, `devModulesRefusal`, `loadDevModules`, `withDevModules`), module
  folders from `SHADE_DEV_MODULES` loaded as if installed, replacing server packages of the same name;
  `loadModules` takes every module's folder through `moduleDirs`.
- **A module acting as itself** (decision 0011): `moduleActor` and `SYSTEM_ACTOR_ID` in `shade/kernel/actor.ts`
  (`Role` is `TeamRole` plus `plugin`); in `shade/kernel/permissions.ts` the grants of each module's actor
  (`setModuleGrants`, `clearModuleGrants`, `moduleGrantsOf`, checked by `can`), what can never be granted
  (`CEILINGS.package`: classes `admin`, `never-package`, `in-person`, `reauth`; `media.upload` and `rebuild.request` are
  `never-ai` but not `never-package`; a collection of personal data may be `never-package`; checked with `mayHold`), what a use may be (`moduleUseProblem`) and `assertSignedIn` for services any
  signed-in user may call. The manifest's `uses` (`InstalledModuleUse`, `define.ts`) is checked by `validateModule`, another
  module's collection by the collections feature part's `validateAll` (`features/entries/server/manifest.ts`), and granted
  by `registerCatalog` once every action is registered; the `Scheduler` gives a module's schedule its actor, the
  dispatcher (`apps/api/src/http/controllers/modules.ts`) its public and user routes, `asModule`
  (`kernel/context.ts`) its payment handlers and the events it hears, and `forModule` another module's checks for it its own actor; a data
  source asks for it with the SDK's `actAsModule(ctx)` (`shade/module-sdk/server.ts`). `forModule` and
  `asModule` record each context they make in a `WeakMap` with its module; `moduleOfContext` reads it (the
  nearest along the prototypes), and `actAsModule` and `getModuleSettings` go by it, never by a `ctx.plugin` the
  module's code set; the `Scheduler` makes a schedule's context with `asModule`. Personal data sources, guards,
  `onEnable`, `onDisable` and `onUninstall` get the caller's context made for the module (`forModule`: the caller's
  rights, the module's database handle and kv). A module actor's refusal carries the module
  (`refusedModule`, `kernel/errors.ts`): the API records it per module (`recordPermissionRefusal`, counted and audited once an hour,
  `apps/api/src/http/errors.ts`), never for the accounts' alert, and the `package-refusals` rule alerts at 10 within an
  hour (see [Errors and alerts](../errors/README.md)). `uses` is signed in the package beside its
  capabilities (`packageUses`); the consent words each grant with `moduleUseText` (with words of their own for
  `collections.website-pages.publish` and `collections.website-pages.delete`, under `uses.pages`) and `moduleGrantableCoreActions`
  (`shared/packages.ts`, read from the registry), its texts under `plugins.packages.consent.uses`. Each capability is worded under
  `plugins.capabilities.describe`. The SDK's content services are exported
  by `shade/module-sdk/server.ts` (entries from `features/entries/server`, media from media's front door).
- **Updates (batch UP2, decision 0004 point 6):** `server/package-versions.ts`. A signed server package whose `shade`
  range only fits a later SHADE (`onlyLaterThan`, `kernel/modules/compat.ts`) is staged with its consent in
  `module_staged_packages`, beside an installed version (`packages.errors.stagedNotInstalled` without one);
  `switchInStagedPackages` switches it in at the start of a SHADE it fits, after core's migrations, or drops it with
  the reason. Installing, switching or removing a module drops its staged package. `installModulePackages` installs up
  to five (`MAX_PACKAGES_AT_ONCE`) in one transaction (`POST /api/packages/packages/batch`, checked first by
  `/batch/check`), what they require of each other counted; the admin shows one consent screen per package
  (`ModuleInstallModal`'s `step`). Installing or switching keeps the replaced version with its capability states
  (`keepReplaced`, `module_previous_packages`); `keptPackageSwitch` and `switchToKeptPackage`
  (`GET`/`POST /api/packages/packages/:name/kept`, `packages.manage`) go back or forward to it under the rule in `keptProblem`:
  the kept package still checks out and its requirements hold, no applied migration stamp is missing from its journal
  (`packageJournal`), and no data migration of the module ran since the running version was installed
  (`moduleDataMigrationsRunSince`). The states are restored when they fit exactly, otherwise the consent is asked
  again; audited as `packages.switch-version`. Sandbox packages are later work.
- **No catalog:** SHADE ships no module (decision 0011). `shade/test/testing/fixtures/modules` holds core's fixture
  modules for its tests; `scripts/installed-module-names.mjs` keeps core from naming a module (see *Writing a module*).
- **Startup:** `apps/api/src/bootstrap/runtime.ts` loads the server packages once (`loadModules`, with any `SHADE_DEV_MODULES` folders in development): validation,
  a module whose `shade` range doesn't include `SHADE_VERSION` stops the start, naming both;
  per-module migrations (admin role only, with `MIGRATE_ON_START`; each module has its own history table
  `__drizzle_migrations_<name>`), permissions, data sources, payment handlers, routes, MCP tools, the events they hear and
  schedules. Loading is all-or-nothing: what a module declares twice (data sources, collections, retention
  kinds, personal data sources, schedules) and collection tables outside its namespace are refused while validating, and
  should registering still fail, the modules loaded before are registered again (`registerCatalog`); untrusted
  modules likewise (`setUntrustedModules` swaps the route table only after every feature part took them). A name the switch
  does not know is off (`isInstalledModuleOn`), so nothing of a module that failed to load stays reachable. It then reads the switch, and re-reads it when another
  process announces a change (the `plugins` message) and every 60 seconds (`Runtime.follow()`;
  [Redis and the ports](https://docs.shadehq.dev/developers/redis#messages-replacing-polling)). Schedules run on the worker container role only: core's as the system actor (decision 0010 point 16), a module's
  as its own actor (decision 0011).
- **Admin build:** `apps/admin/modules/shade-installed-modules.ts` mounts every module's admin pages and locales and passes
  sidebar entries, module names, collections and permissions to the SPA as public runtime config.
- **An instance's export** (decision 0007 point 11.4): `server/export-data.ts`, `exportedModules`, `moduleSettingsWithoutSecrets`, `moduleTables` (rows by `ctid`, a page at a time) and `moduleOwnedRows`, which `exportModuleData` shares. No actor: `instance-export` checks first. Tested in `shade/test/features/instance-export/server/export.test.ts`.
- **API routes** (`apps/api/src/http/controllers/module-catalog.ts`, under `/api/packages/catalog`):

  | Method and path | Does |
  | --- | --- |
  | `GET /` | The catalog with state; each module's settings values with their defaults filled in (`withDefaults`), secrets left out |
  | `GET /enabled` | Names of modules that are on (any signed-in user) |
  | `PUT /:name/enabled` | Switch on or off (off = the guided turn-off's path) |
  | `PUT /:name/settings` | Save settings |
  | `GET /:name/impact` | The impact report |
  | `POST /:name/turn-off` | The guided turn-off |
  | `GET /:name/export` | Download the data as JSON (`no-store`) |
  | `POST /:name/uninstall` | Uninstall with a backup |
  | `GET /backups`, `GET /backups/:id`, `DELETE /backups/:id` | List, download, delete backups |

  Beside them, `GET /api/packages/trust` (`packages.read`): the instance's trust, for the trust card and the bar's badge
  (`http/controllers/module-trust.ts`), with approvals on or off and the approved packages. While the operator switched
  approvals on (`SHADE_PACKAGE_APPROVAL`), `/api/packages/approvals` (`http/controllers/module-approvals.ts`, `packages.manage`):
  upload, list, review, a passkey challenge, signing in again, approve, discard and revoke; see
  [Trust: the approval flow](https://docs.shadehq.dev/developers/trust#the-approval-flow).

  The modules' own routes are dispatched by `apps/api/src/http/controllers/modules.ts` under `/api/packages/<name>/*`
  (session or token, acting as the editor or token) and `/api/v1/account/<name>/*` (public and visitor, acting as
  the module's own actor, decision 0011).
- **Audit actions:** `packages.enable`, `packages.disable` (with the turn-off choices), `packages.settings`,
  `packages.export`, `packages.uninstall` (with the backup id), for approvals `packages.approval-requested`,
  `packages.approve-reauthenticated`, `packages.approve-failed`, `packages.approve`, `packages.approval-discarded` and
  `packages.revoke` (decision 0011 point 6), `packages.backup.download`, `packages.backup.delete`, and
  `redirects.manage` for the item-page redirects. See [Audit log](https://docs.shadehq.dev/guide/people-and-security/audit).

- **Admin places** (decision 0012): the manifest's `admin` part is the module manager's feature part
  (`shade/features/packages/server/manifest.ts`), checked with `ModuleAdminPart`
  (`shared/admin-parts.ts`: the types, `sidebarEntriesOf`, `sidebarGroupOf`, `adminFilesOf`, `adminPartsView`).
  A sidebar entry or group may name the main sidebar's section it is listed in (`section`, core's `NAV_SECTIONS`;
  `sidebarEntriesOf` hands a group's section to its entries); neither names the Inbox, and an entry in the
  settings area takes no section (`adminSidebarProblems`). What waits is an inbox source instead (`admin.inbox`,
  `ModuleInboxSource`: a count route, an items route answering `ModuleInboxItems`, and the module's screen;
  `adminInboxProblems` checks the paths, the action and repeated ids), counted in the sidebar's one Inbox row and
  listed on the Inbox screen, which keeps only items of the right shape that open one of the module's pages
  (`inboxItemsOf`). What the admin's search finds is a search source (`admin.search`, `ModuleSearchSource`: a route
  asked with `?q=` answering `ModuleSearchItems`; `adminSearchProblems` checks the route, the action and repeated ids):
  the palette asks each for at most `SEARCH_SOURCE_LIMIT` items, leaves one out that answers after
  `SEARCH_SOURCE_TIMEOUT_MS`, and keeps only items that open one of the module's pages (`searchItemsOf`). A sidebar
  entry's `keywords` are words search finds it by, not shown.
  `modulePackagesAdmin` adds `sidebarGroup`, `widgets`, `panels`, `listActions` (experimental, batch E5: a button on
  every collection's list that opens one of the module's pages with `?collection=<slug>`; a link, never a component,
  so not one of the places an install lists), `entryActions` and `entryChips` (experimental, batch E4: a component
  next to the entry editor's Publish or in its status row, `ModuleEntrySlot`, on the collections it names or every
  collection with drafts), `entryColumns` (experimental, batch E4: a badge column in the entry list from one of the
  module's routes, with an optional filter; data, no component) and, for `packages.manage` holders only, `settings`,
  each with its module's URL; `shade-module build` compiles every screen part (`adminFilesOf`). The entry slots are
  places an install lists (`entryActions`, `entryChips`, `entryColumns` by id). `moduleHasAdminPart`
  (`server/admin-parts.ts`) tells the error log which parts exist. In the admin: `useModuleParts`
  (`apps/admin/app/composables`), `ModulePart` (the error boundary and Suspense), `ModuleWidgets` (the dashboard,
  `app/pages/index.vue`), `ModulePanels` and `ModuleEntrySlots` (the entry editor, `features/entries/admin/pages/collections/[slug]/[id].vue`;
  `compact` on `ModulePart` for a slot that fails), `entryColumnsFor` (the entry list, `[slug]/index.vue`),
  the Settings tabs (`apps/admin/app/pages/settings.vue`, `?tab=<plugin>-<id>`), the modules' sidebar groups
  (`app/layouts/default.vue`). Development modules' parts: `modules/shade-installed-modules.ts` (`moduleParts` in the runtime
  config, `#build/shade-dev-module-parts.mjs`). The host's components: `ADMIN_HOST_COMPONENTS`
  (`shared/admin-host.ts`), `AdminTopBar` (`apps/admin/app/components/AdminTopBar.vue`, every screen's top bar: where
  the screen is from `topBarOf`, or the `parent` a page names, search, what waits from the nav's `waiting`, the site
  through `useSiteLink`, also in the phone menu's foot; `apps/admin/test/checks/top-bar.test.ts` refuses `UDashboardNavbar` anywhere else and a panel
  without it, and `shade-module build` refuses the same in a module, full-screen pages apart: `topBarProblems`), `FieldForm` (`apps/admin/app/components/field/FieldForm.vue`, which `EntryForm` uses) and
  the admin patterns (`apps/admin/app/components/patterns`, experimental, decision 0012 point 16; shown in the
  gallery, `apps/admin/gallery`). A module's settings form draws its toggles as `SettingRow`s (`FieldRenderer`); the shop's orders screen is
  built from `ListDetail`, `StatusBadge`, `KeyValue` and `Timeline`.
  `adminPathProblem` (`shared/admin-parts.ts`) keeps pages, sidebar links and badges free of `.`/`..` segments, `//`,
  backslashes and `%`, and `locales` is a folder inside the module's. `moduleHasAdminPart` knows the parts of modules
  that are on only.
  The places' shapes (decision 0012 point 12), each part a `.vue` file compiled into `admin-dist/`: pages under
  `/plugins/<name>/`, a `fullScreen` page in the admin's `full-screen` layout; sidebar entries under
  `<camelName>.plugin.title` or `sidebar: { group: { label, icon, section }, entries }`, an entry's or group's
  `section` for a section of the main sidebar, `area: 'settings'` for the settings area's Modules group; `widgets` `{ id, label, file, requires, description?, size?, sizes?, inDefault?, settings? }`;
  `panels` `{ id, label, file, requires, collections }`, given the entry read-only (`ModulePanelProps`) and emitting
  `changed` so the editor reloads it (unless it has unsaved changes, whose save then meets the usual conflict);
  `settings` sections `{ id, label, file }` (`ModuleSettingsProps`) on `/plugin-settings/<name>`, after
  `settings.fields`, saving through session routes that start with `assertModuleAdmin(ctx)` or through
  `PUT /api/packages/catalog/<name>/settings`. The SDK exports the types from the shared part: `ModuleAdmin`,
  `ModuleWidget`, `ModulePanel`, `ModuleSettingsSection`, `ModuleSidebarGroup`, `ModuleWidgetSize`, `ModulePanelProps`
  and `ModuleSettingsProps`; a manifest with an unknown `admin` key does not load.
  The admin patterns (decision 0012 point 16) and their first screens: `PageHeader`, `StatCard` in a `StatRow`,
  `RankList`, `BarChart` (with "Show as a table"), `CopyField` and `SectionLabel` (analytics' report); `SettingRow`
  (every toggle field in `FieldRenderer`) and `ConnectionCard` (the newsletter's Brevo); `StatusBadge`, `ListDetail`,
  `Timeline` and `KeyValue` (the shop's orders); `ContactPanelList` (contact panels on the People screen, stable from
  the start). The fixture `slot-probe` tests the admin places.
- **The module's own markup** (decision 0012): `ModuleScope` (`apps/admin/app/components/module/ModuleScope.vue`)
  wraps a module's pages (in `app/layouts/default.vue`, by the route's `meta.plugin`) and each part (`ModulePart`) in
  `data-shade-plugin="<name>"` (`PLUGIN_ROOT_ATTRIBUTE`), and points Nuxt UI's portal at the module's own container
  (`modulePortal`, `modulePortalId`, `apps/admin/app/utils/module-parts.ts`); the host's `useOverlay` wraps what a
  module opens the same way (`useModuleOverlay`, `app/module-host.ts`). `shade-module build` scopes the package's
  stylesheet to it (`shade/module-sdk/tools/scope-css.ts`: `scopeStylesheet`, `topLevelRules`, `moduleRootSelector`),
  and refuses what cannot be scoped (`ownStylesheetProblems`: `@scope`, `@import`, a global name without the module's
  prefix, any other global at-rule, in the module's own CSS; Tailwind's output, passed apart by `tools/admin.ts`, is
  exempt). The prefixes (decision 0012 point 18): `@keyframes`, `@counter-style` and `@font-face` names start with
  `<name>-`, `@property`, `@font-palette-values` and `@position-try` names with `--<name>-`, and every `font-family` in
  an `@font-face` carries it (a browser uses the last one). Layer order statements stay; the admin's stylesheet loads
  first; dark mode is Tailwind's `dark:` variant. Packages built before scoping keep an unscoped stylesheet until built
  again. Core's settings stay on one "Site" tab (decision 0012: reorganized later, as the need shows).
- **Where a package shows, on the consent** (decision 0012): `ModuleAdminPlaces`, `adminPlacesOf`,
  `adminPlacesBeyond` (`shared/admin-parts.ts`); the package's `adminPlaces` (written by `shade-module build`,
  signed), `ModulePackageSummary.adminPlaces` and `newAdminPlaces`, shown on the install screen
  (`plugin-install-places`), and `unlistedAdminPlaces` (`server/packages.ts`), which `apps/api/src/plugin-packages.ts`
  checks at start (left out with reason `capabilities`);
  in the declaration the `adminPlaces` capability lists them too, for information.
- **Settings sections' routes:** `assertModuleAdmin(ctx)` in `@shadestack/module-sdk/server` (`packages.manage`).
- **Modules that build on other modules** (decision 0012): `shade/kernel/modules/requires.ts` (`requiredModules`,
  `requiresShapeProblems`, `requirementProblems`, `orderByRequirements`, `withRequirementsMet`, `modulesRequiring`);
  the manifest's `requires` (`{ name: range }`) and `shares` (`{ collections }`) in `define.ts`, checked by
  `validateModule` (`sharesProblems`) and the collections feature part (a shared collection must be the module's own; a use of
  another module's collection only when it requires that module and the collection is shared,
  `foreignCollectionUses`); `loadModules` refuses unmet requirements and cycles and loads in their order;
  `setModuleRequirements` and `isInstalledModuleOn` in `switch.ts` (off while a required module is off; `listEnabledModules`
  says the same); `enabledDependents` (`server/modules.ts`) refuses switching off (`switchInstalledModule`), uninstalling
  (`uninstallModule`) and removing (`removeModulePackage`). The package carries `requires` (written by `shade-module
  build`, signed); `requirementsOf` in `server/packages.ts` checks it against the installed modules on install, both
  ways, and fills the summary's `requires` and `sharedUses`; `sharedCollections` is a capability. At start
  `runtime.ts` leaves out what `withRequirementsMet` refuses (reason `requires`). The consent shows them on
  the install screen (`plugin-install-requires`, texts under `packages.install.requires`).
- **The SDK's contract** (decision 0012): `shade/module-sdk/contract.json` and `contract.ts` (`SDK_CONTRACT`,
  `deprecatedUses`, `deprecationWarningsOf`, `experimentalPartsOf`, `experimentalNoticeOf`, `sdkImportsOf`, `lastRelease`: the
  `@shadestack/module-sdk/contract` entry) and `contract-guards.ts` (SHADE's own release guards, not an entry point:
  `contractProblems`, `releasedContractProblems`, `changelogOf`; `earliestRemoval` is in
  `contract-versions.ts`), and an entry's `experimental: true` (decision 0012 point 6), `CHANGELOG.md`
  (`pnpm sdk:changelog`, `tools/changelog.ts`), the names SHADE offers in `tools/contract-names.ts` and
  `tools/exports.ts` (TypeScript). Deprecation warnings: `moduleDeprecationWarnings` in
  `apps/api/src/plugin-packages.ts` (logged at start), `buildWarnings` in `tools/package.ts` (`shade-module build`).
  Experimental parts' notices: `moduleExperimentalNotices` (an `info` line at start) and the build's `onNotice`.
  Publishing: `scripts/release-packages.mjs` (`pnpm release:packages`, a dry run unless `--publish`, to npm's public
  registry (`NPM_REGISTRY`) unless `--registry` names another, `releaseOptions`; `stagePlans` stages each package as
  its folder, the SDK importing core through `@shadestack/core` and `INTERNAL_EXPORT`, and refuses one whose
  `publishConfig.access` isn't `public`; `packedProblems` and `packedSecretProblems` check the tarballs, and
  `publishProblems` refuses `--publish` to npm outside GitHub Actions or without provenance); the release gates
  (`scripts/release-gates.mjs`, `pnpm release:gates`) run it among every check a release must pass; `shade-module init`'s module depends on
  the workspace's SDK (`workspace:^`, `tools/template.ts`). The entry points the contract holds are the SDK's
  `package.json` exports (`sdkEntryFiles`). At start a package whose manifest requires other modules than its signed
  `requires` is left out (`importModulePackages`); the shared-collection rule is `sharedUseProblems` in
  `kernel/modules/requires.ts`, used by the collections feature part (refuses the set) and `withRequirementsMet` (leaves the
  module out). The uninstall dialog names the modules that build on it while they are off (`InstalledModuleInfo.builtOnBy`).
- **More of `requires`** (decision 0012 point 10): `isRangeWithinMajor` (`kernel/modules/compat.ts`) and
  `requiresRangeProblem` (`kernel/modules/requires.ts`, at load, build and install) refuse a range beyond one major,
  naming both modules; the refusals read like `Modules "hen" → "egg" → "hen" require each other in a cycle` and
  `Module "reader" requires "shelf" ^1.0.0, but "shelf" is 2.0.0`; switching off a provider is CONFLICT under
  `packages.manage`. The fixtures `shelf`, `reader` and `needs-probe` (`e2e/fixtures/make-requires-packages.ts`) test it.
- **The SDK's surface** (decision 0012 points 1 to 5, 19 and 31 to 34). Entry points `/shared`, `/server`, `/site`,
  `/testing`, `/test-database` and `/contract` (`shade/module-sdk/package.json` `exports`); the website module's SDK
  (`@shadestack/module-website/sdk` and `/sdk/testing`: the tree and style builders, starter helpers, `NodeTree`,
  `TreeNode`, the binding types and `checkComponent`). In place of core's tables (`server.ts`): `teamMemberReference`,
  `accountReference`, `isSitePath`, `getPaymentById` (also in a transaction), `collectionReferences` (`media`),
  `findDataSource`, `dataSourceParameterIssues`, `findMediaTypes`, the content services (`listEntries`, `getEntry`,
  `createEntry`, `saveEntry`, `publishEntry`, `unpublishEntry`, `deleteEntry`, `listMedia`, `getMedia`, `uploadMedia`),
  `actAsModule`, `ownedBy`, `inScope` and `assignAccountRole`; tests take `tables` and `moduleContext` from `/testing`.
  `getModuleSettings` goes by `moduleOfContext`; core's own code uses `readModuleSettings` (`server/modules.ts`), not
  in the SDK. `recordAudit` and `SYSTEM_ACTOR_ID` stay in the SDK; `audit_log.actor_module` names the module. The
  contract's kinds: each entry's exports, the manifest's parts (`manifest`) and the admin host's `ADMIN_HOST_IMPORTS`,
  `ADMIN_VUE_IMPORTS` and `ADMIN_HOST_COMPONENTS` (`shared/admin-host.ts`); `/contract` also exports `SdkContract`,
  `ContractName` and `deprecatedHostNamesIn`. Reviewed for 0.1.0 (25 November 2026): `TEST_DATABASE_URL` and the release
  guards internal; kept as toolbox the withdrawal right, opening hours' `withoutPast`, `toTranslation`,
  `sendEmailInLanguages`, `PeekedCode`, `RedeemedCode`, `DataMigrationBatch`, `DataMigrationInput`,
  `UnsubscribeBulkInput` and `CapabilityNeed`. The rest of the surface: the manifest part `read` (read models under
  `/api/v1/content/<plugin>/…`, the `content` capability), `paths` with `paths.addresses.moved`, `createPreviewToken`,
  `readPreviewToken`, the `rebuild` target and `requestRebuild` (the `rebuild` capability, `rebuild.request` in the
  module actor's `uses`), `saveChecks`, `publishChecks`, `publishPrechecks` (`entry.prechecked`), `mediaUsers`,
  `adminFrames`, `accepts`, `packages.module.switched`, a collection's `linkable` and `templates`, `threadTasks` and
  `runThreadTask`, `versionsAwaitingPublish`, `previewLinkFor`, a site part's `head` (`site/index.ts`, an Astro component
  in every page's `<head>` while the module is on), `crossOrigin: true` on a public route
  (`Cross-Origin-Resource-Policy: cross-origin`), `callAccountRoute` (`@shadestack/client/account`, `/api/v1/account/*`, the site
  context's `userApiUrl`); the json field's `fieldChecks` with `changes`, `jsonValueType`, `JsonValueType`, `data` in a
  check's context and `setCustomRoles` (testing); `AnswerType` (server, plain data); the error helpers (`notFound`,
  `forbidden`, `unauthorized`, `conflict`, `validation`) taking `{ key, params }` (`MessageKey`, `<plugin>.errors.…`,
  checked by `checkModuleTexts`); `svgToPng(svg, { width, height })` (checked by `checkSvg`, drawn with sharp; the
  website's social image the first user). `PublishedSiteData` has no `theme` or `fontFaces`; navigation and footer
  (`NavigationContent`, `FooterContent`, `NavigationItem`) are the website module's `shared/layout.ts`, given as keys
  of the site data (`read.site`). Gone before 0.1.0, with release notes: `createRedirect`, `getPublicPage`,
  `listPublicPages` and `listPublicRedirects` (a module's tests use `readModuleModel(ctx, '/website/pages')`,
  `/website/pages/by-slug`, `/website/redirects`) and core's page hooks (`onPageSave`, `onPublish`, …; a module hears
  `entries.entry.saved`, `.published`, `.unpublished` and `.deleted`). No editor engine: `NO_ENGINE`
  (`eslint.config.mjs`) refuses `@shadestack/tree`, `styles`, `expressions`, `render`, `interactions` and `a11y` in
  `shade/`. Core never names the module: the AI's page tools come through the `mcp` part, the layout through `read`,
  redirects follow `packages.module.switched`; the architecture test refuses a part of core named `pages`, `layout`,
  `theme`, `redirects` or `deploys`, and `scripts/installed-module-names.mjs` flags `website` only as `website-…`, `website_…`,
  `website.…` and `plugins/website`.
- **Experimental names** (decision 0012 point 6; `experimental: true` in `contract.json`, the list `sdk.test.ts` holds
  it to), each until a second, different module uses it. Manifest parts: `consent`, `contractAfter`, `dataMigrations`,
  `processes`, `searchText`, `on`, `emits`, `shares`, `requires`, `export`, `sandbox`, `payments` and `oauth`. Exports,
  with their first user: `previewLinkFor`; `emit` with `ShadeEvent`, `EventSubject`, `EventPrincipal`,
  `ModuleEventDeclaration`, `ModuleEventListener`, `ModuleSubscription`, `ModuleEventHandlers`, `EventPayloads` and
  `EventPayload`, while the event bus is built; `conditionsOf` and `EntriesCondition` (decision 0010 point 8), until a
  module filters by it; `verifyByFetchingBack` with `ModuleRouteWebhook`, `WebhookScheme`, `FetchBackOptions` and
  `FetchBackVerdict` (core's Mollie webhook and the `webhook-probe` fixture); `oauthFetch`, `oauthAccessToken`,
  `oauthAccounts`, `ModuleOAuthProvider` and `OAuthAccount` (the `oauth-probe` fixture); `listPublishedSummaries` and
  `PublishedSummary`; the money type (`Money`, `Rounding`, `AllocateOptions`, `money`, `isMoney`, `currencyDigits`,
  `addMoney`, `subtractMoney`, `negateMoney`, `sumMoney`, `multiplyMoney`, `compareMoney`, `isZeroMoney`, `scaleMoney`,
  `allocateMoney`, `rateTenths`, `vatInGross`, `netOfGross`, `vatOnNet`, `formatMoney`, `parseMoney`; commerce);
  `findVisitorSocket` (for the editor's `listenSocket` and `sendSocket`; appointments' Free times); `notifyChoices`,
  `chooseNotificationMethods` and `NotificationMethodChoice` (appointments' reminders); bulk mail
  (`requestBulkSubscription`, `confirmBulkSubscription`, `unsubscribeBulk`, `sendBulkEmail`, `importBulkSubscribers`
  and their input and result types; the `newsletter-probe` fixture); `hasPublicAddress` and a route's `personal: true`
  (session routes only; the forms module's address check and CSV export); the build hooks (`callBuildHook`,
  `listBuildHooks`, `reportBuildHooks`, `BuildHookDelivery`, `BuildHookStatus`, `BuildReportStatus`,
  `ReportBuildHookInput`, `BuildHookBurst`, `BuildHookResult`; the website module); `svgToPng`; `defineModuleCalls`
  and `callModule` (until a second pair); the keys `profile` (commerce) and a role's `default` (appointments) inside the
  part `accounts`, which the notice doesn't name (it names whole parts) but the changelog lists; each admin pattern.
  Stable since 18 November 2026, the forms module the second user: `emailTemplates`, `composeModuleEmail`,
  `ModuleEmailTemplate`, `SpamCheckFields`, `isSpam` and `SPAM_CHECK_RATE_LIMIT`. The changelog lists them under
  "Experimental".
- **The SDK's release** (decision 0012 points 6 to 9): `pnpm release:packages` takes the newest version with a `date`
  in the contract's `releases`, reads `contract.json` from its tag (`v<version>`, `git show`) and runs
  `releasedContractProblems`; the same run compares the API's snapshot. `compat.test.ts` and the release script check
  that the SDK, core and `@shadestack/svg` carry SHADE's version. Staging rewrites each relative import of another
  published package's file into that package, by its `exports`, else `@shadestack/core/internal/<path>`
  (`INTERNAL_EXPORT`), and copies in the test database's scripts. The SDK's tarball holds its own files; a module with a
  site part installs `@shadestack/astro` itself. `sdk.test.ts` reads every entry point with TypeScript (about five
  seconds). A module made against npm and then put in the SHADE workspace needs an `overrides` entry,
  `'@shadestack/module-sdk': 'workspace:*'`, which the workspace sets when such a module joins (not set today). The
  website module's own line is released by its `pnpm release` (`scripts/release.ts`, the `Release` workflow); the
  adapters' by shade-frontend's `pnpm release:packages --publish --adapter <name>` (`next`, `nuxt`, `sveltekit`), each
  with `packages/<adapter>/CHANGELOG.md` and `versioning: 'own'`, and its framework matrix is `pnpm test:frameworks`
  (`scripts/framework-matrix.mjs`, with the browser tests `render-frameworks.spec.ts`, `render-deferred.spec.ts` and
  `render-preview.spec.ts`, the lines `current`, `next`, each older major and an exact version).
- **Contributions** (decision 0012 points 21, 26 and 27): `shade/kernel/modules/contributions.ts`
  (`MAX_CONTRIBUTION_BYTES` 256 KB, `contributionShapeProblems`, `contributionsAmong`), the manifest's `contributes`
  (`{ <plugin>: { <key>: data } }`) and `accepts` (`{ <key>: schema }`); a receiver reads with
  `moduleContributions(name, key)` and learns what was left out with `contributionIssues` (`kernel/modules/loader.ts`).
  A starter's pick is `{ source, parameter, prop, label }`: the website editor puts the chosen item as the starter's
  source property default `{ source, parameters: { [parameter]: id } }` and names it `<starter>-<item title slug>`; the
  forms module's Form starter (data source `forms.forms`) is the first. Commerce, appointments and analytics write
  their starters with `@shadestack/module-website/sdk` as an optional peer (`server/starters.ts`). Commerce's order
  panels (`accepts: { orderPanels }`) are the example of a receiver of panels.
- **Calls** (decision 0012 point 25): the manifest part `provides` (`defineModuleCalls(contract, handlers)`,
  `providesShapeProblems`, `shade/kernel/modules/calls.ts`) and `callModule(ctx, plugin, contract, name, input)`
  (`kernel/modules/loader.ts`), both sides checking input and answer; the handler runs with the caller's context made
  the offering module's (`forModule`). The payments module publishes its contract from
  `@shadestack/module-payments/shared`. Headless helpers (point 29) are `@shadestack/<plugin>-client` in each module's
  repository; the website editor's starters keep the same state in the browser (`shade.kept.*`).
- **OAuth2 client** (decision 0002 point 9.9, batch C2; experimental): `server/oauth.ts`: `startOAuth` and
  `finishOAuth` (an admin connects an account: the authorization code flow with PKCE, the state bound to the session,
  the one redirect address `oauthRedirectUri`, refusals audited `protection.oauth-refused` once per module a minute),
  `oauthAccessToken`, `oauthFetch` and `oauthAccounts` (the SDK's: the module's token, refreshed a minute before it
  ends by one container under the lease `oauth-refresh:<grant>`, the refresh token claimed in the row
  (`refreshing_until`) and the provider called with no transaction open, others waiting for the new token; a refused refresh token marks the account broken, audited `packages.oauth.refresh-failed`),
  `listOAuthAccounts` and `disconnectOAuth` (`packages.manage`), `takeOAuthGrantsForUninstall` (the uninstall takes
  the accounts in its transaction, never backed up, and revokes them at the providers once it committed; failures
  audited `packages.oauth.revoke-failed`), `resealOAuthTokens` and `countOldOAuthTokens` (`rotate-secrets`). The
  protocol parts (PKCE, the authorization address, the token answers) are `shade/kernel/protection/oauth.ts`. The
  manifest part `oauth` (`ModuleOAuthProvider`, `shared/oauth.ts`) is checked in `server/manifest.ts`: https
  endpoints, the token and revocation endpoints on hosts the `network` capability names, the client id a setting and
  the client secret a secret setting, no parameter SHADE sets itself; trusted modules only. Tables (`server/oauth.sql.ts`):
  `module_oauth_grants` (tokens sealed) and `module_oauth_states` (connections started, ten minutes). API
  (`apps/api/src/http/controllers/module-oauth.ts`, `/api/packages/oauth`, session only): `POST
  /:plugin/:provider/start`, `GET /callback`, `GET /:plugin`, `DELETE /:plugin/:provider/:account`. How the flow
  holds (decision 0002 point 9.9): PKCE is `S256` only and the verifier is sealed and never leaves the server; the
  `state` is kept as a keyed hash, bound to the admin's session and team member, taken once and good for ten minutes;
  the redirect address is `<SHADE_ADMIN_URL or SHADE_API_URL>/api/packages/oauth/callback`, made from the
  configuration, never the request, the same in the authorization request and the code exchange, and the callback
  leads back only to a path on the admin; every refused callback is one 403 that never says why. SHADE calls the
  token and revocation endpoints itself, through the kernel's outbound gate, to exactly their origin with no
  redirect; `oauthFetch` is `moduleFetch` with the bearer token and never follows a redirect to another origin. The
  new tokens are written only while the row's claim is still this refresh's, so a provider that rotates refresh
  tokens never sees one twice, even when the lease is lost mid-call; a provider that does not answer is audited once a
  minute and the call is UNAVAILABLE. Tokens are revoked at the provider (RFC 7009) once an uninstall has committed or
  an admin disconnects the account, and are never in a backup, an export or an answer, so a module needs no
  `onUninstall` or `onSecretsRotated` for them. Experimental until a second, different module uses it; one manual
  check against Google (read-only) is still to be made before it is called done. Tested in
  `shade/test/kernel/protection/oauth.test.ts`, `shade/test/features/packages/server/oauth.test.ts` and, end to
  end with the `oauth-probe` fixture and a mock authorization server (`apps/api/test/testing/oauth-server.ts`),
  `apps/api/test/http/controllers/module-oauth.test.ts`. No admin screen yet: the first module that connects accounts
  brings its own button (a settings section calling the start route).
- **Rotating `APP_SECRET`** (decision 0007 point 12): `server/secrets-rotation.ts`: `rotateSecrets` (`settings.update`,
  as the system from `apps/api/src/console/rotate-secrets.ts`; audited `secrets.rotate`) seals again, in batches, the
  modules' secret settings here, the providers' secrets (`resealProviderSecrets`), the webhook signing secrets
  (`resealWebhookSecrets`), the team's two-factor secrets (`resealTwoFactorSecrets`) and modules' OAuth2 tokens
  (`resealOAuthTokens`), then runs each trusted module's
  `onSecretsRotated` as the module; the kernel's `resealRows` and `countOldSealed` (`kernel/vault.ts`) do the batches.
  A run that leaves nothing records its key id (`provider_settings` row `secrets-rotation`, through `writeCoreSettings`).
  `secretsRotationStatus` (`errors.read`, `GET /api/health/secrets`, `shared/secrets-rotation.ts`) counts what is left
  and says whether that run was with the current key (`finished`);
  `admin/components/SecretsRotationAlert.vue` warns on Settings while `APP_SECRET_PREVIOUS` is set (texts under
  `packages.secretsRotation`).
- **Keys and the vault** (decision 0007 point 12.1): `APP_SECRET_PREVIOUS` holds the earlier secrets, newest first,
  comma-separated, each at least 32 characters and never `APP_SECRET` itself (refused at start, without repeating
  them). A key id is 8 hex characters of HKDF-SHA-256 over the secret for the purpose `shade:key-id` alone
  (`secretKeyId`, `kernel/vault.ts`). A value is sealed as `v2.<key id>.<iv>.<tag>.<data>`; a `v1` value
  (`v1.<iv>.<tag>.<data>`) opens by trying the keys in order, current first, and `rotate-secrets` turns it into `v2`.
  The vault (`ctx.vault`) has `keyId`, `isCurrent(value)` (from the prefix, without opening it), `reseal(value)` and
  `hashMatches(value, hash)` (a keyed hash checked in constant time against the current and the previous keys).
- **What a rotation does** (point 12.2): webhook receivers and the objections' hashes notice nothing (the signing
  secret and the key are the same). A module's OAuth2 connection started and not yet finished (`module_oauth_states`)
  keeps its sealed verifier for ten minutes at most, opened with the previous key, and is not sealed again. The team's
  Better Auth gets versioned secrets (`teamAuthSecrets`, each version its key id as a number, current first); values
  from before versions (bare hex) open with the oldest secret given. Better Auth signs its cookies with the current
  secret alone, so everyone signs in again once. An account's confirmation link (a JWT signed with a key derived from
  `APP_SECRET`) sent in the hour before stops working; password reset links are random tokens and keep working. Preview
  tokens (`shade:preview-tokens`) are read with the previous keys too, for their 10 minutes. The appointments module's
  cancel and confirm links check with `hashMatches`. Stored IP hashes (sign-ins, form submissions, downloads, exports,
  orders, bookings) and the analytics module's daily visitor hash are one-way: the same address hashes differently
  after, and a returning visitor counts twice that day. The rate limits' client key (`shade:client-key`) changes, so
  counters start over. API and service tokens and approval tickets are SHA-256 without a key. A module's uninstall
  backup is not sealed again: restoring one from before a rotation needs the old secret as previous, then
  `rotate-secrets`.
- **The command** (point 12.3): `node console/rotate-secrets.mjs [--batch-size <n>]` (100 rows by default), as
  `system: rotate-secrets`; a row saved meanwhile is skipped (a second run takes the rest); exit code 0 when everything
  is sealed with `APP_SECRET`, 2 when something is left (keep `APP_SECRET_PREVIOUS`), 1 when refused or failed. It loads
  the trusted modules without migrating, so it is built with the server and shares its modules. `onSecretsRotated(ctx)`
  resolves to how many values the module sealed again. The operations guide has the steps (shade-docs
  `content/2.run/`, "Rotating APP_SECRET").
- **Status** (point 12.5): `finished` is true when the last run that left nothing was with the current key; modules'
  own tables are not counted, so `finished` is what covers them. The warning shows the count while there is one, else,
  until `rotate-secrets` has finished, that it is still to run, else that the old secret can go.

### Tests

- Updates (batch UP2): `shade/test/features/packages/server/package-versions.test.ts` (staging and its switch at
  start or drop, several packages at once and all-or-none, the kept version back and forward and each refusal, consent
  when the states can't be restored), `shade/test/kernel/modules/compat.test.ts` (`onlyLaterThan`) and
  `apps/api/test/bootstrap/migrations.test.ts` (waiting for the staged packages).
- Rotating `APP_SECRET` (decision 0007 point 12): `shade/test/features/packages/server/secrets-rotation.test.ts`
  (Postgres: every store and a module's own table sealed again once, in batches, audited; what no key opens left and
  counted; the status count; admins only), `shade/test/kernel/vault.test.ts` (key ids, `v1`, previous keys, `reseal`,
  `hashMatches`, `resealRows`), `apps/api/test/console/rotate-secrets.test.ts` (the command's report and exit codes),
  `apps/api/test/config.test.ts` (`APP_SECRET_PREVIOUS`), e2e `health.spec.ts` ("warns on Settings while
  APP_SECRET_PREVIOUS is set, with what is left to seal again").
- Processes (decision 0013 point 12): see [Processes: tests](https://docs.shadehq.dev/developers/processes#tests). The Modules page's table:
  e2e `plugins-processes.spec.ts` ("shows an admin a module's processes with their state, restarts and last error,
  and restarts a failed one"), with the failed process's health on the card; its routes in
  `apps/api/test/sweep/access.test.ts` (`packages.read` and `packages.manage`).
- Health (decision 0013 point 19). `shade/test/features/packages/server/health.test.ts` (Postgres): health built from
  processes, schedules' last runs and errors for a trusted and an untrusted module (browser reports not counted);
  a check with no answer in time, one that throws and one that answers something else, each unhealthy, its error
  scrubbed; the own check beside what SHADE measured, a module that is off not checked, `packages.read` required; the
  alert after 10 minutes unhealthy, once per stretch, never quoting the module's note.
  `shade/test/kernel/schedules/scheduler.test.ts`: "says how each run ended, for the module's health, and not the due times
  it skipped". `shade/test/kernel/modules/loader.test.ts`: the `health` part for trusted and untrusted modules.
  `untrusted.test.ts`: the sandbox asked only when the package says `health: true`. `apps/api/test/sandbox/host.test.ts`:
  the answer read, one that is not JSON refused. `apps/api/test/http/errors.test.ts`: a module route's error recorded as
  the module's.
- Trust (decision 0011; [Trust](https://docs.shadehq.dev/developers/trust#tests)). `shade/test/kernel/modules/trust.test.ts`: `trustOf` and the
  refused claims; `packages.test.ts`: each package's trust at start, a package claiming trust refused and left out;
  `shade/test/features/packages/server/trust-info.test.ts` (Postgres): the instance's trust and each module's badge, admins only;
  `apps/api/test/sweep/access.test.ts`: `GET /api/packages/trust` for admins only; e2e `plugins-packages.spec.ts` and
  `plugins-untrusted.spec.ts`: the bar's badge, the trust card and the badges.
- Admin places (decision 0012). `shade/test/features/packages/server/admin-parts.test.ts`: the feature part takes widgets,
  panels, settings sections, list actions (links to the module's own pages only), entry actions, chips and columns (on
  core's or its own collections, a column's route one of the module's) and a sidebar group, its entries in a section; refuses an unknown key at every level, a settings section with
  `requires`, a widget or panel without one, ids that aren't kebab-case or repeat, unknown sizes, files outside the
  module's folder, another module's or undeclared or unknown actions, panels beside another module's collection or the
  pages, pages and entries outside `/plugins/<name>/`; lists every problem and registers nothing; refuses admin parts
  in untrusted modules; adds no ability; hands every signed-in editor widgets and panels, settings sections only to
  admins. `shade/module-sdk/test/tools/package.test.ts`: widgets, panels and settings sections compiled like pages, forms
  from the host's `FieldForm`. `apps/admin/test/app/module-host.test.ts`: the admin has every `ADMIN_HOST_COMPONENTS`
  name and every field kind's editor is on the list. `e2e/tests/slots.spec.ts` with the `slot-probe` fixture (installed
  switched off, switched on by the spec): the dashboard's widgets for an admin, a throwing widget leaving the
  dashboard working with its error in the log, the sidebar group, the panel reading the entry read-only and renaming
  it through the API, the settings tab, a module page's form from the host's field components, an editor seeing only
  the widget for everyone and no panel, a custom role that may read Settings seeing the panel but never the module's
  tab (and refused saving its settings, and its section's own route), nothing shown once the module is off; a panel
  that throws while it renders and a settings section that throws once mounted, each contained with its error in the
  log (`panel broken`, `settings broken`, reported by a browser) and a notice without the error's text; the package's
  stylesheet inside the module's markup only (`hidden md:block` shown on a wide screen and in the widget's modal, in
  the module's portal container; on the module's page, inside the layout's scope, and in a modal the page opens with
  `useOverlay().create(…)`, inside the module's scope; its unscoped `body` style not on the dashboard or the pages
  list; `hidden` on a narrow screen); axe on the dashboard (with the modal open), the entry editor, Settings and the module page. Also:
  `admin-parts.test.ts` refuses paths a browser resolves elsewhere and a `locales` folder outside the module's, and
  takes no reports for a module that is off; `scope-css.test.ts` (every style rule under the root at its
  specificity, in its layer; prefixed keyframes, fonts and properties, Tailwind's own and layer order kept; `@scope`
  and `@import` refused, nested and escaped too; unprefixed global names and other global at-rules refused, naming the
  module; strings and escapes); `package.test.ts` (the stylesheet scoped, `md:block` after `hidden` in the utilities
  layer; a page's `@keyframes spin` or `@font-face` of another family refused, its prefixed keyframes and Tailwind's
  `animate-spin` built);
  `packages.test.ts` (`adminPlaces` written and listed for information, nothing asked again;
  `unlistedAdminPlaces`); `apps/api/test/installed/module-packages.test.ts` (a package showing in unlisted places left out);
  `shade/module-sdk/test/server.test.ts` (`assertModuleAdmin` lets admins only through).

- Modules that build on other modules and the SDK's contract (decision 0012). `shade/test/kernel/modules/loader.test.ts`:
  `requires` as a list, an unknown name, an unreadable range or itself refused; `shares` of what isn't its own, or of
  anything but collections, refused; a missing or out-of-range required module refused naming both, a cycle refused;
  required modules loaded first; off while a required module is off; a required module's shared collection granted,
  one it doesn't share or of a module not required refused; at start, unmet modules left out with those building on
  them; untrusted modules may have neither. `plugins.test.ts`: refusals naming who needs the module, counted off while
  its requirement is off (the admin's list too), uninstall and package removal refused while a module that is on needs
  it. `packages.test.ts`: install refused before the required module, when it would close a cycle of requirements
  (which the next start would leave out whole), out of range, with a range not within one major
  version (`*`, `>=1.0.0`, `>=1.0.0 <3.0.0`, `^1.0.0 || ^2.0.0`), or using a collection it doesn't
  share, or a collection of an installed module it doesn't require; the summary's `requires` and `sharedUses`; an
  update that uses more of a shared collection, or a provider that shares more, asks again; an update of the provider
  outside a dependant's range, or that stops sharing what a dependant uses, refused; whose collection it is from what
  modules share; a module named `constructor`; the audit's `requires` and `sharedUses`. `loader.test.ts` also: at start
  a module granted a collection no longer shared (or of a module it doesn't require) left out, with those building on
  it; `requires` read by its own entries. `compat.test.ts`: a pre-release before its release; `isRangeWithinMajor` accepting an exact version, `^` (within the
  minor for 0.x) and `~`, and refusing `*`, `x`, open ends and ranges across major versions, which `shade` still takes.
  `loader.test.ts`: each refused `requires` range named with both modules and the rule. `package.test.ts`:
  `requires` written and signed; deprecation warnings at build, naming the module. `contract.test.ts`: the contract's
  rules (unlisted names, kinds, removal without or too soon after a deprecation, from 1.0 only in a major version,
  `@deprecated` tags, an entry point gone, a deprecation before the name or never released before the removal),
  `sdkImportsOf`, the warnings and the changelog; `sdk.test.ts`: the SDK keeps its contract, its entry points are its
  `package.json` exports, its runtime values match it, and `CHANGELOG.md` is what the contract says.
  `apps/api/test/installed/module-packages.test.ts`: the warnings at start, and a package whose manifest requires other modules
  than it signed left out. `test/scripts/release-packages.test.ts`: staging (the files reached; the SDK as its folder,
  core imported through core's package by its exports or `internal/`, a repository script copied in; core staged with
  what the SDK imports; an SDK tarball refused when it holds core's files, lacks the dependency on core at SHADE's exact
  version, or imports what core doesn't give; SHADE's own SDK without core's files; dependencies, refusals (a package
  that isn't public among them), tarball listing, https only, npm's registry unless another is given, a dry run unless
  `--publish`); `pnpm release:packages --dry-run` stages and checks SHADE's own. `template.test.ts`: `init` depends on
  the workspace's SDK and writes no `.npmrc`. `plugins.test.ts`: `builtOnBy`. e2e
  `plugins-packages.spec.ts`: a package needing an absent module left out with its reason; a package refused before
  the module it builds on, then its consent naming both modules and the shared collections it uses.
- `shade/test/features/packages/server/modules.test.ts` (Postgres): the catalog listing with "needs setup"; secrets
  encrypted and never returned, kept when left out; switching in the order requirements allow (CONFLICT
  otherwise), required settings locked while on, audit entries; editors refused, unknown names NOT_FOUND.
- `shade/test/features/packages/server/packages.test.ts` (Postgres): only a trusted signature installs (unsigned,
  an unknown key, a tampered file and a path leaving the package are refused), the SHADE range, imports beyond the
  shared modules; install, update, the waiting-for-restart status, removal, the restart request; at start only
  packages whose key is still trusted load, and each one left out says why (`reason`: invalid, signature, shade,
  modules; the API adds capabilities, requires and load: a plugin.mjs that throws when imported or is another
  module, left out without stopping the start), which `listModulePackages` shows for that version without asking
  a restart. The consent (decision 0011): the summary is generated from the capabilities and marks what is new, an
  install without consent to them is refused, an update that asks for more asks again and the consent for the
  version before does not cover it, an unknown capability is refused, and what was agreed is recorded per
  capability; without a database, `unlistedCapabilities` finds what a manifest needs beyond its declaration. `shade/test/features/packages/server/capabilities.test.ts` (Postgres): what a skipped capability gives is refused with the reason and
  counted for the module, an optional one switches on without asking again, a trusted module is judged at run time
  by the declaration of the version that runs (not an update waiting for a restart; only the stored package's
  `capabilities` are read, never the whole file), and readme-cards installs untrusted with
  its process capability skipped. `shade/test/kernel/modules/capabilities.test.ts`: trust, optional and skipped, the
  matrix of need and trust, each capability's `untrusted` (false, true, only or limits) and the parts it allows an untrusted module (`untrustedPartProblems`), what an update asks again, the data declarations, and the manifest's
  `services` refused. `shade/test/features/packages/shared/packages.test.ts`: the format and its paths. Without a database:
  what the admin is told of a loaded package (pages with module URLs, sidebar, actions, texts, stylesheet), only its
  compiled files of the running version served, its site and shared sources for the build.
- `apps/api/test/installed/module-packages.test.ts`: a package whose `plugin.mjs` needs more than its signed capabilities
  declare, shows in more places or requires other modules than its signed list says is not loaded (reason
  `capabilities`). `shade/module-sdk/test/tools/package.test.ts`:
  `build` writes the capabilities and uses, and changing them after signing breaks the signature; it refuses a
  manifest whose parts need a capability it does not declare, naming it, and writes the packages it bundles.
- A module acting as itself (decision 0011). `shade/test/kernel/modules/loader.test.ts`: a module's actor holds
  exactly its `uses` and nothing another module declared, the grants go when the catalog loads without them, admins'
  actions and MCP's forbidden list but uploading media and publishing and deleting pages can
  never be granted, those three can, another module's actions and
  collections, undeclared own actions, repeats and unknown actions are refused (the last two at load, keeping the
  modules loaded before), `permissions.grants` cannot grant to the `plugin` role, an untrusted module may not have
  `uses`, a module's schedule gets its own actor although the factory gives the system actor (in a context core made
  for the module, on the job's transaction), and another module's hook acts as that module. `shade/test/kernel/permissions.test.ts`:
  nothing by default, the refusal names the module, no account can have the `plugin` role.
  `shade/module-sdk/test/server.content.test.ts` (Postgres): the content services refuse a module's actor without the grant and
  allow it with, audit every write as `package:<name>` (with `actorModule`), validate as for an editor, upload media
  and publish and delete pages as the module only with those grants, let a data source read with the module's own
  grants through `actAsModule` and nothing more, keep an editor in a module's code to their own rights, and run another module's hook as that
  module (refused without its own grant, audited with its own name); `actAsModule` refuses a context naming another
  module through its prototype (`Object.create(ctx, { plugin: … })`) or as a copy, and any copy or made-up context,
  and takes one derived from core's. `plugins.test.ts`: `getModuleSettings` refuses another module's settings to a
  context derived from a module's with `ctx.plugin` set to that module or removed. `payments.test.ts`: a payment handler runs as
  its module, also for the statuses passed on when it is switched on again. `team.test.ts`, `plugins.test.ts`, `packages.test.ts`, `reviews.test.ts`: services for any signed-in
  user refuse a module's actor. `apps/api/test/http/errors.test.ts`: a module actor's refusal is counted for the module, never for an account. `apps/api/test/http/controllers/modules.actor.test.ts` (Postgres, the real app, the `content-probe`
  fixture): a public and a user route run as the module's actor, a create is audited with its name, a publish it
  did not declare answers 403, and its job runs as the module, not as admin. `packages.test.ts`: `build` writes
  `uses`, a signed list without a grant the manifest declares is caught, and an update that asks for a new grant asks
  again. `shade/test/features/packages/server/packages.uses-words.test.ts`: every grant has its words in English and Dutch, and every reason a package is left out,
  those of `media.update` and `content.read` say all they allow, and those of `media.upload`, `collections.website-pages.publish`,
  `collections.website-pages.delete` are pinned.
- `apps/api/test/installed/package-imports.test.ts`: in a child process, a package outside the repository gets the API's own
  SDK, zod and drizzle, in the source and in a real production build; without the hooks it can't resolve them.
- `e2e/tests/modules-packages.spec.ts`: a package seeded before start runs from the production build, and its admin
  page loads at runtime from its sidebar entry and from a direct link: its texts, its own component, a Nuxt UI button
  and toast, its Tailwind class and scoped style; a version that adds a user route and two grants (0.0.3) says it asks for more and
  marks the route (its `http` and `accounts` lines) and the grants *New*, each grant in plain words with its name; uploading an update shows the trusted consent with its capabilities, then
  *After a restart*, the restart notice, and removal; a package changed after signing (`tampered-probe`, seeded by
  `e2e/server.ts`) is *Not running* with the reason, in English and in Dutch. The packages are made from
  `shade/test/testing/fixtures/modules/package-probe` by `e2e/fixtures/make-packages.ts`, signed with a key that is not
  kept (`e2e/fixtures/trusted-keys.ts`).
- `site/e2e/site.spec.ts`: the same package's head part, fetched by the site build and rendered in every page's head.
- shade-frontend's `packages/astro/test/integrations/plugin-sites.test.ts`: fetching the site parts with the token (none from an older
  API), writing each into its own emptied folder, never outside it, and the virtual module.
- `apps/admin/test/app/module-host.test.ts`: the admin's host provides exactly the names pages are compiled against;
  `shade/module-sdk/test/tools/admin-theme.test.ts`: the SDK's copy of the admin theme equals the admin's.
- `shade/module-sdk/test/tools/template.test.ts`: `shade-module init` writes a module that loads in development mode,
  validates, packages and has its texts in both languages; it refuses a name a module may not have and an existing
  folder.
- `shade/module-sdk/test/tools/package.test.ts` and `cli.test.ts`: packaging appointments into one file (bundled
  `plugin.mjs` with the SDK, zod and drizzle left to the instance; migrations, compiled admin pages with no imports
  left and their stylesheet, texts, site and shared sources; no `.vue` sources, no tests), importing the unpacked
  manifest, refusing a module without `shade` or with collections, and signing with a
  fresh key through `shade-module keys`, `build` and `sign` (key from the environment, as CI).
- `shade/test/kernel/modules/dev.test.ts`: reading `SHADE_DEV_MODULES`, refusing it in production, loading a fixture
  module from its folder, refusing a missing folder, replacing an installed module of the same name.
  `loader.test.ts` (Postgres) runs a module's migrations from its own folder, and refuses collections without their
  generated tables.
- `shade/test/kernel/modules/compat.test.ts`: version ranges (caret before and after 1.0, tilde, exact, comparisons,
  alternatives) and that `SHADE_VERSION` equals both packages' versions. `loader.test.ts` also refuses an unreadable
  `shade` range and a module made for another SHADE version.
- `shade/test/kernel/modules/loader.test.ts`: manifest validation (names, prefixes, MCP tool safety, routes,
  collections), duplicate names, registration of actions and retention kinds, safe-for-ai tools only, schedule names,
  all-or-nothing loading, refusing a module without migrations, route matching, and schedules
  (intervals, no overlap, the cross-process lock, error reporting).
- `shade-plugin-appointments` `test/server/turn-off.test.ts` (Postgres): export, then uninstall
  with a backup; its user roles taken with it; a blocking guard.
- `shade-plugin-commerce` `test/server/turn-off.test.ts` (Postgres): item-page redirects while off, removed when back on;
  uninstall with its collections, backed up first.
- `e2e/tests/installed-modules.spec.ts` (Playwright): switching core's fixture module, installed as a package, on (sidebar
  **Probe** appears, its signed-in route answers 200 from the table its own migration made) and off through the
  dialog (impact report, the route answers 404 again, its admin page says it is switched off); a module's capabilities
  on its card (`ModuleCapabilitiesList.vue`, `event-probe`): required and active, and its optional email switched on
  and off by an admin.
- Core's fixture module is `shade/test/testing/fixtures/modules/package-probe` (`dev-probe`): a table with its own
  migration, a public and a signed-in route, an admin page with texts and Dutch labels, a sidebar entry and a site
  head part. `e2e/fixtures/make-packages.ts` builds the e2e packages from it; the packaging tests build it too.
- A module's own browser tests: `e2e/modules.ts` (`SHADE_E2E_MODULES`: package, sign with a key made for the run,
  install before start; a module's `e2e/site-seed.ts`) and `e2e/module-config.ts` (`moduleE2eConfig`,
  `moduleSiteE2eConfig`), see *Writing a module*.
- `shade/module-sdk/test/tools/texts.test.ts`: collecting definition texts and server messages; `checkModuleTexts` passes
  for the fixture and a new module from the template and names what is missing or left over in a broken copy.

**To decide**:
how clients get modules (for example installed separately per client, with code clients can change), revisiting the
switchable catalog and the one image for every client.

## Untrusted modules

Untrusted modules run in the sandbox (decision 0011): `workerd`, Cloudflare's open-source Workers runtime, as a
child process of the API. What admins see is in the guide, [Untrusted modules](https://docs.shadehq.dev/guide/plugins/untrusted).

How an untrusted module is written and signed: [Untrusted modules](https://docs.shadehq.dev/developers/untrusted) in the
developer docs.

### Code

- **Shared**: `shade/features/packages/shared/untrusted.ts`:
  - `SandboxPackageFile`, the sandbox package's schema with every rule above, and its parts (`SandboxRoute`,
    `SandboxBlock`, `SandboxAdminPage`, `SandboxSettingField`);
  - `SANDBOX_FORMAT_VERSION` (2, the only version read: `on`, the catalog events it hears, at most
    `MAX_SANDBOX_EVENTS`; a file without it is refused) and the sandbox's names for what a declaration gives beyond kv
    (`SANDBOX_CAPABILITIES`, `SandboxCapability`: `content:read`, `email:send`, `kv`, `network:request`, as the
    consent, the Modules screen and the audit list them); its declaration is read by `server/sandbox-capabilities.ts` (`sandboxCapabilitiesOf`);
  - `ModuleConsent`, `UntrustedModuleInfo` (`InstalledModuleInfo.untrusted`), `UntrustedModuleSettings` (`allowUntrusted`), and
    the inputs.
- **Tables**: `shade/features/packages/server/untrusted.sql.ts` (were `uploaded_plugins` and `plugin_uploads` in
  `uploads.sql.ts` until naming pull request 5):
  - `untrusted_modules`: the manifest and code;
  - its kv is every module's table, `module_kv` (`features/kv`), deleted when it is removed with the rest core keeps
    for it (`moduleOwnedData()`, as `uninstallModule` does: planned notifications, queued jobs…);
  - `untrusted_module_settings`: the admin's switch, one row, off by default.

  Created by `0000_baseline`, renamed by `0016_plugin_manager_untrusted_tables_renamed`.
- **Admin pages** (decision 0011): `shade/features/packages/server/module-pages.ts`:
  - `listUntrustedModulePages` (modules that are on);
  - `getUntrustedModulePage` and `saveUntrustedModulePage` (checked with `buildEntrySchema` over the page's fields,
    unknown values dropped; audit `packages.page`). All need `packages.manage`;
  - API: `GET /api/packages/untrusted/pages`, `GET` and `PUT /api/packages/untrusted/:name/pages/:slug`;
  - admin: `admin/pages/plugin-pages/[name]/[slug].vue` (`FieldRenderer`), and sidebar links after *Modules* in
    `apps/admin/app/layouts/default.vue`.
- **Signatures**: `shade/features/packages/server/signatures.ts`: `canonicalJson`, `signatureOf` (trusted,
  unknown or unsigned; VALIDATION when a trusted key's signature does not match), `parseTrustedKeys` (read by
  `apps/api/src/config.ts`, passed to services as `ctx.trustedModuleKeys`), `generateModuleKeys`, `signModuleFile` (both kinds
  of package). `checkSandboxPackage` and `installSandboxPackage` check the file as uploaded (before defaults are
  filled in) and let a trusted signature through while untrusted modules are off; `untrusted_modules.signed_by`
  keeps the key,
  and the consent's `losesSignature` warns about an update without it. Console: `apps/api/src/console/module-keys.ts`
  and `sign-plugin.ts`.
- **Service**: `shade/features/packages/server/untrusted.ts`:
  - settings: `getUntrustedModuleSettings`, `updateUntrustedModuleSettings`;
  - the upload flow: `checkSandboxPackage` (the consent), `installSandboxPackage` (the typed name), `removeUntrustedModule`, `exportUntrustedModuleData`;
    a name taken by a server package, installed or waiting for approval though not running before a restart, is
    refused (under the `plugin-packages` and `plugins` locks, in that order), and so is the reverse: `summaryOf` and
    `submitForApproval` read `untrusted_modules`, not the process's catalog;
  - catalog and sandbox wiring: `untrustedModuleOf`, which turns a stored module into a catalog entry whose routes go to the sandbox, and whose `on` events (each subscribed in its ids view, decision 0014) go to `SandboxCaller.event`, `POST /__shade/events/<name>`, an entry's only for a collection with a public API;
    and whose `schedules` (decision 0011 point 20: the package's `{ name, intervalMinutes }` or `{ name, cron, timeZone? }`, at most 5, none more often than every 15 minutes, `sandboxScheduleProblems` at upload and at every load, `MAX_SANDBOX_SCHEDULES` again in the `schedule` capability's `untrusted`) each run `SandboxCaller.schedule`, `POST /__shade/schedules/<name>`, skipped while an optional `schedule` capability is off; `untrustedSchedules()` in the loader names them `<plugin>.<name>`, and the worker's `followUntrustedSchedules` (apps/api/src/bootstrap/worker.ts) adds and removes them on the `Scheduler` (`start`, `remove`) at each reload of the untrusted modules (`followUntrustedModules`, its stages `switched` and `synced`). Tests: `untrusted.test.ts` ("a sandbox package's schedules", "shows its schedules on the consent…"), `apps/api/test/sandbox/host.test.ts` ("runs a schedule as the module itself…") and, end to end with the `ticker` fixture (`apps/api/test/testing/fixtures`), `apps/api/test/flows/sandbox-schedules.test.ts`;
  - the bridge: `sandboxCall` (first: installed, else NOT_FOUND, and on in Postgres, else FORBIDDEN counted as
    `package.off`, so a module switched off is unreachable before its sandbox stops it; `kv.get|set|delete|list|increment` through `moduleKv` as the module itself, its refusals counted for the module; `settings.get`, `content.*`, `email.admins`, `live.send`, `notify.admins`, `notify.cancel`; each call starts with a capability check, `needCapability` or kv's own: the capability declared, allowed and, when optional, switched on, else FORBIDDEN, counted for the module; content read as the `ai` role) and `allowedHostsOf` (the `network` capability's hosts while it is active and the module is on).
- **Catalog**: `setUntrustedModules` in `shade/kernel/modules/loader.ts` adds untrusted modules to the catalog, the
  route table and the event subscriptions at runtime (`isUntrustedModule` tells them apart). What an untrusted module may have is
  `validateModule`'s for an untrusted module: its parts by their capabilities (`untrustedPartProblems` in
  `kernel/modules/capabilities/judge.ts`, decision 0011 point 7): the open parts (`UNTRUSTED_OPEN_PARTS`: who it is,
  its declaration, sandbox, settings, health and contributions), and a part whose every capability allows
  untrusted modules within its limits (each definition's `untrusted`); any other part, and one giving no lines
  (only `server` may), is refused, so a part added later stays closed until its capabilities allow it. `installedModules()` returns trusted and untrusted modules together, so the
  switch, settings and the Modules screen treat them alike. `uninstallModule` refuses them, because removing is
  their path.
- **Sandbox** (`apps/api/src/sandbox/`):
  - `host.ts`, `SandboxHost`: one `workerd serve` process per module (decision 0011). `configOf` writes its
    configuration (the module's worker, its gate worker, its port on 127.0.0.1 behind an inbound worker that answers
    403 to any request without the process's secret, so other processes on the server cannot call the module as
    an editor; the secret is taken off before the module sees the request; and `v8Flags` with
    `--max-old-space-size` from `SANDBOX_MEMORY_MB`). It waits until the module answers and calls its routes and
    events with a time limit. `sync` starts and stops processes as modules are switched, and restarts one whose code
    changed. Syncs run one at a time; each answers where its time went (`SyncTiming`: waiting behind earlier syncs,
    stopping processes, starting each module). A stop sends SIGTERM, then SIGKILL after 3 seconds (a module stuck in
    its own code ignores the first). A process that stops by itself after it answered is a crash (`onCrash`, the
    error log): it is not started again until its code changes or it is switched off and on. One that never answered
    is a failed start, logged once per outage (until a sync succeeds) and tried again at the next sync. Its health answer is read up to 4 KB
    (`readCapped`) and no further; a route of a module that is not running answers 503 `UNAVAILABLE`.
  - The watchdog (`check`, every 5 seconds): `procSampler` reads each process's CPU time and resident memory from
    `/proc` (Linux; elsewhere it returns null and nothing is checked). `overLimit` stops a module whose CPU averaged
    over a minute is above `SANDBOX_CPU_PERCENT` of one core, or whose resident memory is above twice the heap cap.
    `onLimit` then calls `stopUntrustedModule` (`untrusted.ts`), which switches it off for every process, keeps
    `untrusted_modules.stopped_reason` and audits `packages.limit`. Switching it on clears the
    reason; the Modules screen shows it (`packages.untrusted.stopped`).
  - `workers.ts`: the gate worker (the module's `SHADE` binding and `globalOutbound`, adding the module's token) and
    the `shade` module (`connect(env)`: `kv`, `settings`, `content`, `email`).
  - `bridge.ts`: `/rpc` (the calls) and `/egress` (its `fetch`, https to listed hosts, 10 s, 5 MB), 600 calls a
    minute per module. SHADE's own failure on a call answers 503 `UNAVAILABLE`; an outside host that fails answers
    502 `BAD_GATEWAY` (504 past 10 seconds), never a 4xx the module would take for its own mistake.
- **Runtime**: `reloadUntrustedModules` in `apps/api/src/bootstrap/runtime.ts` runs at start, after each change in
  that process (before the answer: the routes that install, remove or switch a module carry `reloadsSandbox`,
  `apps/api/src/http/middleware/sandbox.ts`), when another process announces one (the `plugins` and `sandbox` messages: a switch, a module
  installed, updated or removed, one the watchdog stopped). In case a message was lost, every 5 seconds each process
  compares the untrusted modules' switch and versions (`untrustedSwitchState`, one query) and reloads only when they
  changed, so a stop or switch reaches every process within 5 seconds
  ([Redis and the ports](https://docs.shadehq.dev/developers/redis#messages-replacing-polling)). It re-reads the untrusted modules when they changed, refreshes the switch and syncs the sandbox.
  The caller names what it does (`ReloadCause`, with the time of its own steps, such as saving the switch). A reload
  that takes longer than 2 seconds logs one warning with each step's time, slowest first (`slowReloadWarning` in
  `host.ts`), for example `[sandbox] switching greeter on took 10.0 s: waiting for earlier syncs 9.8 s, …`.
- **API** (`apps/api/src/routes/api.ts`, `http/controllers/untrusted-modules.ts`), under `/api/packages/untrusted` (a
  reserved module name):
  - `GET` and `PUT /settings` (`{ allowUntrusted }`);
  - `POST /check` and `POST /` (the sandbox package, up to 1 MB, with its own size limit);
  - `POST /:name/remove`;
  - `GET /:name/export`.

  Switching a module on or off reloads the sandbox at once.
- **Admin**: `ModuleUntrustedPanel.vue` (the switch, the warning, the upload), the install screen
  (`ModuleInstallModal.vue`) and `ModuleRemoveModal.vue`. The Modules page marks untrusted modules (*Untrusted*) and offers *Remove* instead of *Uninstall*.
- **Image**: `workerd` is installed next to the bundle like sharp (`apps/api/scripts/build.mjs`,
  `apps/api/Dockerfile`). It needs glibc and the system's CA certificates, so the image is Debian slim with
  `ca-certificates`. `SHADE_WORKERD_PATH` starts another binary instead, at the same version: the native install's,
  patched for the Nix store (decision 0005 point 5; `flake.nix`).

### Tests

- `shade/test/features/packages/server/untrusted.test.ts`:
  - the file's rules;
  - uploads refused until untrusted modules are allowed, and the consent with what changed;
  - install after the typed name, switched off, then switched and set up like a trusted module;
  - the built-in name refused;
  - every bridge call checked against the capabilities;
  - `shade/test/features/packages/server/capabilities.test.ts`: a skipped capability refused with the reason and counted, the optional switch, and
    a required capability only trusted modules have refusing the upload in one sentence;
  - removing with its kv and settings, and `uninstallModule` refusing; its planned notifications forgotten with it;
  - the name of a server package installed or waiting for approval refused;
  - no bridge call answered while it is off;
  - format version 2 only, a file without it refused; `on`: its consent lines, an immediate-only event refused, its
    events in the ids view, an entry's only for a collection with a public API;
  - `stopUntrustedModule`: switched off with the reason and `packages.limit`, cleared by switching it on;
  - a signed sandbox package installed while untrusted modules are off, a changed file refused, an unknown key counting as unsigned,
    and an unsigned update warned about.
- `untrusted.test.ts` also: an admin page listed only while the module is on, saving checked against its fields
  (unknown values dropped), the values readable through the module's `kv.get`, `packages.page` audited, and
  editors refused.
- `e2e/tests/modules-untrusted.spec.ts` also: an installed module's page opened from the sidebar, saving refused
  without its required field, then saved and found in the module's exported data.
- `shade/test/features/packages/server/signatures.test.ts`: canonical JSON, signing and checking, a changed file or
  another key refused, the configuration's format.
- `apps/api/test/sandbox/host.test.ts` (Postgres and real workerd):
  - a module with its kv, settings and the editor who called;
  - "gives an untrusted module kv.increment only with the kv capability, atomically": twenty increments at once all
    count, and a package without `kv` is refused, counted for it;
  - no environment and only workerd's virtual file system;
  - capabilities it lacks answer FORBIDDEN, and `fetch` only reaches its own host over https;
  - the events it hears, and stopping it;
  - the binary `SHADE_WORKERD_PATH` names started instead of the package's (a missing one leaves the module out);
  - one process per module, only the new one started, and a sync queued behind another reporting how long it
    waited;
  - the watchdog stopping the module that used a whole core for a minute (with a fake sampler, so it runs on any
    system);
  - `slowReloadWarning`: nothing for a quick reload, the slow steps slowest first otherwise;
  - the heap cap in the configuration, and `overLimit` for CPU and memory.
- `e2e/tests/modules-untrusted.spec.ts`: allow, upload the fixture `e2e/fixtures/greeter.shade-plugin.json`, consent,
  install, set up, switch on, a visitor's requests answered from the sandbox with its count, stopped like the
  watchdog does (the reason on its card, cleared by switching it on), switch off and remove. Then, with untrusted modules off,
  an unsigned file refused and `e2e/fixtures/greeter-signed.shade-plugin.json` (signed with the test key that
  `e2e/server.ts` trusts) installed, with *Signed by shade-tests* on the consent and *Untrusted* on its card's trust badge,
  with *Signed by shade-tests.* in its popover (the first module's badge reads *Untrusted*, its accessible name says
  what that means). Its code still calls
  `shade.storage`: the file is signed, so it is signed again with the capabilities build; the test never runs it.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Module switches and settings changes are serialised with a Postgres advisory lock, so two admins cannot switch a
  module and its requirement off at the same time.
- Module secrets are sealed with the vault (AES-256-GCM, key derived from `APP_SECRET`) and stored apart from the other
  settings (the `plugins` table's secrets); the API never returns them; the audit entry `packages.settings` names the
  changed settings, never their values; export and backups leave secrets out. After a save that changed something,
  `packages.module.settings-changed` (`{ plugin, changed }`, names only) is written with it, which modules
  hear in `on` (decision 0014); a switch writes `packages.module.switched` (`ITEM_PATHS_PER_EVENT` 300 item paths an
  event), never heard by the module of its own switch-off (its declaration's `notHeardBy`);
  tested in `shade/test/features/packages/server/turn-off.test.ts`.
- Errors in a module's `onEnable`/`onDisable` are logged; the switch still happens.
- Guards and the three hooks run on a context made for their module, the second guard check and `onUninstall` on the
  same transaction under the module's owner; core's own statements after them run as core again. Tested under
  row-level security in `shade/test/features/packages/server/hook-context.test.ts`.
- The plain API call `PUT /api/packages/catalog/<name>/enabled {enabled: false}` takes the guided turn-off's path, with
  its guards. Switching off never asks for the typed name (the data is kept); uninstalling does.
- Turn-off redirects are temporary (302), marked `source: plugin`, removed when the module is switched on again; a
  redirect from a path to itself is skipped; the target must be a site path starting with `/` (max 500 characters).
- `uninstallModule` is refused with CONFLICT while the module is on or a module that is on requires it, and with
  VALIDATION unless the name is typed; saving settings while the module is on must leave them complete (VALIDATION
  otherwise).
- What "off" means, enforced by the module switch (`shade/kernel/modules/switch.ts`): routes under
  `/api/packages/<name>` and `/api/v1/account/<name>` answer 404 like unknown routes; schedules skip their ticks, its subscriptions'
  deliveries wait, MCP tools are left out of the tool list; its permissions are refused (`can` returns false), admins too;
  sidebar entries and collections disappear (following from the refused permissions); its admin pages answer "This
  module is switched off." (a 404 in the admin's route middleware, `meta.plugin` set by `modules/shade-installed-modules.ts`);
  its data sources answer NOT_FOUND; its collections have no item pages; payment status changes are not passed to it.
  The site rebuilds after a switch when the module has a head part, collections or public or user routes.
- Uninstall's backup is stored in `module_backups` as JSON (settings without secrets, every row of its tables, every
  entry of its collections, the calendars it owns with their bookings); its tables are emptied but stay, so switching
  it on later starts fresh.
- `requires` (decision 0012) is supported and tested with fixture modules; no official module uses it yet. Secret
  settings are named in the manifest's `settings.secrets`; the website module keeps its build hook address there.

## Module routes' cache headers and cross-origin answers (decision 0013 points 11 and 18)
- A public route may say `crossOrigin: true` (`ModuleRoute`, `shade/kernel/modules/define.ts`): its answer gets
  `Cross-Origin-Resource-Policy: cross-origin` (`apps/api/src/bootstrap/app.ts`), so a script such as analytics' can be
  loaded from other sites (capability `http`).
- A public `GET` route may declare `cache: { maxAgeSeconds, staleWhileRevalidateSeconds? }`, whole seconds up to a day
  (`ModuleRoute.cache`, and a sandbox package's route). The loader and the sandbox package's schema refuse it on any
  other route; it is part of the route's `http` line (decision 0011).
- `apps/api/src/http/module-answers.ts`, from the app's security middleware, sets `Cache-Control` on every module
  route's answer once it is final: `public, max-age=…, stale-while-revalidate=…` only on a 200 answer to a `GET` of such
  a route that sets no cookie; `no-store` on everything else (user, session and token routes, errors and refusals,
  other statuses, answers that set a cookie). There is no `private` cache.
- The module's own `Cache-Control`, `Expires`, `Pragma`, `Surrogate-Control`, `X-Accel-Expires`, the CDNs' cache headers
  and tags are dropped, and its `Content-Security-Policy` and `X-Content-Type-Options` replaced: an SVG answer
  (`image/svg+xml`) gets `SVG_ANSWER_CSP` (`default-src 'none'; style-src 'unsafe-inline'; img-src data:;
  frame-ancestors 'none'; sandbox`), every other answer `API_ANSWER_CSP`, all with `nosniff`. An untrusted module may
  answer `image/svg+xml` beside JSON and plain text (never HTML).
- Tests: `apps/api/test/http/module-answers.test.ts`, `apps/api/test/http/controllers/plugins.user-routes.test.ts`,
  `shade/test/kernel/modules/loader.test.ts`, `shade/test/features/packages/shared/untrusted.test.ts`; e2e
  `plugins-untrusted.spec.ts`.

## Calls out: the limit per module and host (decision 0011 point 13, batch C5)
- `kernel/outbound-limit.ts` counts every call a module makes through `guardedFetch` (`moduleFetch`, the sandbox's `/egress`) per module and host, 120 a minute, on the instance's counters; over it the call is refused at once (`OutboundFailure` reason `throttled` with `retryAt`; a 429 with `Retry-After` for an untrusted module), before the breaker and never counted in `module_refusals`.
- `outbound-limits.ts`: `outboundLimitOf` and `outboundLimitIn` (the latter from the request's kept run state, which `moduleFetch` uses; the lowest of the default, the module's `network.callsPerMinute` and an admin's row in `module_outbound_limits`), `listOutboundCalls` (`packages.read`) and `setOutboundLimit` (`packages.manage`, audited `packages.outbound-limit`, never above the default). The Modules page shows it beside the breakers (`OutboundCallsCard.vue`, texts under `packages.outbound`; `GET`/`PUT /api/packages/outbound`).
- `network.ts`: `providerUrl(ctx, name)` and the operator's providers (`SHADE_PROVIDER_URLS`, `ctx.providerUrls`, by `<plugin>.<provider>`; decision 0013 point 3): the origin the environment gives one of a module's own providers may be called by that module alone, over http and inside the network too (`networkVerdict`'s `providers`), never from a setting. Tests: `test/features/packages/server/network.test.ts`.

## The first-run step from a module catalogue (decision 0011 point 10, batch RL1)
- The operator may set `SHADE_MODULE_CATALOGUE` to a folder in the image: module packages, one `<name>.json` each, and `purposes.json` (`shared/catalogue.ts`: `PurposesFile`, each purpose with its texts in English and optionally Dutch, the packages it preselects and whether it is ticked at first; `offered`, the packages listed whatever the purpose). Core names no module: the catalogue does.
- `server/catalogue.ts`: `readModuleCatalogue` reads the folder, with no outside call (null when unset, missing or without a package; an error naming the file when the operator built it wrong) and gives each package the path a manual upload of it takes (`CataloguePackage.path`: `sandbox` for a sandbox package; `package` for a server package a trusted key signed, or none signed while approvals are off, whose check then refuses it as the upload's does; `approval` while approvals are on). `moduleSetupCatalogue` (`packages.manage`) gives it while the step is to come: no row in `module_setup` (`server/catalogue.sql.ts`) and no package or untrusted module installed. `cataloguePackageFile` gives one file as it is, only by a name the folder lists. `finishModuleSetup` writes the row once, audited `packages.setup`, skipped or gone through.
- API (`apps/api/src/http/controllers/module-setup.ts`, browser sessions only): `GET /api/packages/setup`, `GET /api/packages/setup/packages/:name`, `POST /api/packages/setup/finish`; `setup` is a reserved module name.
- Admin: the dashboard leads an admin to `/setup` (`admin/pages/setup.vue`) while the step is to come. Purposes preselect packages (`preselectedModules`), the admin may change them, and each chosen package goes in `installOrder` (after the chosen ones it requires) through the upload's own routes and `ModuleInstallModal`; one no trusted key signed goes to approval while approvals are on. Closing the install screen leaves that package out; the results list says what happened to each. Texts under `packages.setup`.
- The workspace's release job (`scripts/plugin-catalogue`) builds the official modules with `shade-module build --release` (a call past `moduleFetch` is an error there), signs the packages, flavours and sample content with a release key it asks for at run time, writes the signed index and revocation list and copies the signed files into a checkout of the catalogue repository for the maintainer to push. `--dry-run` signs with a throwaway test key, for tests and CI.
- Tests: `test/features/packages/server/catalogue.test.ts`, `test/features/packages/shared/catalogue.test.ts`; e2e `plugin-setup.spec.ts`.

## Details from decision 0011
What decision 0011 (trusted and untrusted modules) said about the code before it was brought into the short shape, on
27 November 2026, and this README did not yet say.

- **Server package** (format 2): `<name>-<version>.shade-plugin.json`, made by `shade-module build`: its server code as one
  bundled ES module (`plugin.mjs`), its SQL migrations, its collections' generated tables, its admin screens compiled to
  ES modules with a scoped stylesheet, its site and shared sources, its texts in both languages (`labels.nl.json`,
  `errors.nl.json`, its admin texts, the name of its email source) and its declaration, all covered by the signature.
  The reasons a package is left out at start: `invalid`, `signature`, `approval` (an approval that no longer holds),
  `shade`, `modules`, `capabilities`, `requires`.
- **Reserved names**: `reservedNames()` in `shade/kernel/modules/loader.ts`: every module's name and part, every
  declared action namespace (the kernel's and the modules'), and `RESERVED_WORDS`: `collections` (the collections'
  namespace), URL prefixes and core tables' first words, among them the areas under `/api/packages` (`catalog`,
  `packages`, `untrusted`, `capabilities`, `trust`, `approvals`, `processes`, `health`, `setup`). `analytics` left it when analytics became a module.
- **Core's fixture modules** (`shade/test/testing/fixtures/modules`): `content-probe`, `dev-probe`, `entry-probe`,
  `lead-probe`, `loader-test`, `package-probe`, `process-probe`, `slot-probe`, `task-probe`, `test-consent`,
  `user-probe`. `scripts/installed-module-names.mjs` is an ESLint rule for code and a check of every other file, with the official
  modules' names and those in the workspace's `plugins/` folder; `website` is flagged only as the module names itself
  (`website-…`, `website_…`, `website.…`, `plugins/website`). A module's browser tests: `SHADE_E2E_MODULES` names the
  modules to install, `@shadestack/e2e/module-config` gives its Playwright config, and `checkModuleTexts` (the SDK's
  testing entry) checks its texts. The official modules' repositories: `shadehq-dev/shade-plugin-website`,
  `shade-plugin-commerce`, `shade-plugin-appointments`, `shade-plugin-analytics`, …
- **Trusted keys and signing**: `SHADE_TRUSTED_MODULE_KEYS` holds `name=<Ed25519 public key>` entries, separated by
  commas or lines. A package carries `signature: { key, value }`, an Ed25519 signature of the file without its
  `signature` as canonical JSON (keys sorted), checked with Node's own crypto. Tools: `plugin-keys` and
  `sign-plugin <file> <private key>` in the API's console, and `shade-module sign` (key from
  `SHADE_MODULE_SIGNING_KEY`). `GET /api/packages/trust` (`packages.read`) gives the keys by name and fingerprint (the
  first 8 characters of each key's SHA-256).
- **Approvals** (`server/approvals.ts`): `SHADE_PACKAGE_APPROVAL` is read only by `apps/api/src/config.ts`. A package
  waits in `module_package_pending` (one version per name); the ticket from signing in again is 32 random bytes, kept
  in the cache only as their SHA-256; the checks shown are `shade-module build`'s, `importedModules`, the declaration and
  the `bundled` packages against the shipped advisory list (`advisories.ts`, brought up to date by hand before each
  release until a release step does it). An approval is a row of `module_approvals` (hash, approver, time, checks), and
  the package is installed with `module_packages.approval_id` and no signature.
- **Sandbox package** (format 1): `<name>.shade-plugin.json` with `name`, `version`, `description`, `author`, its
  declaration, `settings` with `secrets`, `routes` (`{ method, path, auth: 'public' | 'session', rateLimit }`),
  `formatVersion: 2`, `on`, `schedules`, `adminPages`, `contributes` and `code` (one ES module in the Workers format,
  `export default { fetch(request, env) }`). Its public routes are under `/api/v1/account/<name>/…` (the record said
  `/api/v1/user/<name>/…`), its session routes under `/api/packages/<name>/…` with the team member's id and role.
  Calls into it time out after 10 seconds; a bridge call is at most 1 MB.
- **The bridge's realtime and notify calls**: `realtime.send { topic }` (`shade.realtime.send(topic)` in the `shade`
  module; a route says `realtime: 'order:{id}'`), `notify.admins { subject, text, at?, key? }`, one notification per
  active admin (at most 50) under `<key>:<admin id>`, and `notify.cancel { key }` (`cancelNotificationsUnder`), with
  `shade.notify.toAdmins(subject, text, { at, key })` and `shade.notify.cancel(key)`. Each counts against the bridge's
  rate limit per module (`sandbox.calls`). A failed schedule run is in the error log with source `job`, the module and
  the schedule as its scope; a sandbox process that stops by itself, with source `sandbox`.
- **Lifecycle**: switching is serialised by the Postgres advisory lock `shade:plugins`. Settings are in
  `packages.settings`, secrets in `plugins.secrets`, sealed with AES-256-GCM under a key derived from `APP_SECRET`
  through HKDF (`shade/kernel/vault.ts`, `ctx.vault`); a secret left out of a save is kept, `null` clears it. The hooks
  are `onEnable`, `onDisable` and `onUninstall` (after the backup, before the data goes; throwing stops the uninstall).
  What core keeps for a module is registered with `registerModuleOwnedData` (`shade/kernel/modules/owned-data.ts`): its
  kv, private files, holds and time rules, planned notifications, unfinished queued jobs and who has its account roles;
  its webhook deliveries are kept, purged by their retention.
- **Optional capabilities**: switched with `module_capabilities`, audited `packages.capability`; what one gives while it
  is off is refused by `requireCapability` (trusted modules' providers) and `needCapability` (the bridge).
- **The module actor**: `{ id: SYSTEM_ACTOR_ID, role: 'package', name: 'package:<name>', plugin: name }` from
  `moduleActor(name)` (`shade/kernel/actor.ts`); the `plugin` role holds nothing by default (`ROLE_PERMISSIONS`) and `setModuleGrants` gives it its
  `uses`. Public and account routes get it from the dispatcher (`apps/api/src/http/controllers/modules.ts`). Which
  module a context is for is a module-level `WeakMap` that `forModule` and `asModule` (`shade/kernel/context.ts`) fill
  and `moduleOfContext` reads along the prototypes. Core reads settings with `readModuleSettings`, which is not in the
  SDK. The never-grantable classes are under `CEILINGS.package` (a program's under `CEILINGS.program`).
- **Consent words of `uses`** (`moduleUseText`, pinned by `packages.uses-words.test.ts`), under "Acts on its own, in
  its background work, its data sources and its routes for users and for anyone, and may then …": for example
  `media.update` "Change media in the library: replace and crop its files, and edit alt text, focal point and name",
  `media.upload` "Upload images, PDF files and fonts to the media library", `rebuild.request` "Ask for a new build of
  the site and the other frontends after a change of its own", and a shared collection's verb names its owner ("Read
  Shelf items, drafts included (shared by the shelf module)").
- **The capabilities' parameters and earlier names**, as the record listed them (what an untrusted module may have
  of each is in the record's point 11).

  | Capability | What it lets the module do | Allowed for | Parameters | Was |
  | --- | --- | --- | --- | --- |
  | `http` | routes anyone can call; routes for users too, with `users` | both (untrusted: public and session routes only) | each route, its auth and its rate limit, and a public `GET` route's cache (`cache: { maxAgeSeconds, staleWhileRevalidateSeconds? }`, in its line: `GET /card.svg (public, cached 300 s, stale 60 s)`) | `publicRoutes` |
  | `schedule` | timed work, by interval or cron expression ([0013](../../../docs/decisions/0013-capabilities-shade-gives-plugins.md) points 10 and 13) | trusted (untrusted: to be built, decision 0011 point 20) | each schedule; its interval, or a cron expression with its time zone (the site's when none is given) | `jobs` |
  | `kv` | its own key-value storage with atomic counters, in Postgres; keys for one user, found, exported and erased with their account ([0013](../../../docs/decisions/0013-capabilities-shade-gives-plugins.md) point 14) | both (untrusted: nothing about a person) | `maxKeys` (default 10 000, at most 100 000), `maxValueBytes` (default 256 KB, at most 1 MB), and what it keeps (`data`) | untrusted modules' kv, the bridge's `kv.*` (was `storage.*`) |
  | `cache` | its own cache of values it can rebuild, in Redis, cleared when the content they depend on changes ([0007](../../../docs/decisions/0007-postgres-and-redis.md) point 3) | trusted (untrusted keep kv with `ttlMs`) | `maxKeys` (default 1000, at most 10 000), `maxValueBytes` (default 64 KB, at most 1 MB) | — |
  | `queue` | a job queue with retries and dead letters, for its `jobs` ([0007](../../../docs/decisions/0007-postgres-and-redis.md) point 8) | trusted | each queue's `retries`, `backoffMs`, `concurrency` and `timeoutMs`; `data` | — |
  | `process` | long-running work on the worker container role, each in a worker thread (manifest part `processes`, [0013](../../../docs/decisions/0013-capabilities-shade-gives-plugins.md) point 12); the worker runs what the signed declaration says | trusted | each process's mode (`singleton` or `per-instance`), `memoryMb` (default 64) and `maxRestarts` (default 10) | `services` (supervised services) |
  | `network` | call these hosts over https (decision 0011 point 13); with `streams`, keep long-lived connections out of a process: WebSockets (`wss://`) and https streams ([0014](../../../docs/decisions/0014-one-event-bus-and-realtime.md) point 13; was the `connections` capability, [0002](../../../docs/decisions/0002-what-belongs-in-core.md) point 9.5) | both; `streams` trusted only | the host names (`*.example.com` for trusted modules only); `fromSettings`, settings whose address it may call (trusted only); `streams`, the hosts with their protocol (`wss://feed.example.com`, `https://*.example.com`), each a `stream …` line, worded apart on the consent | `network:request` and `network.hosts` (untrusted) |
  | `files` | private file storage, in Postgres ([0013](../../../docs/decisions/0013-capabilities-shade-gives-plugins.md) point 17) | trusted (decision 0011 point 21.3) | `maxBytes`, `data` (what it keeps, its retention) | — |
  | `webhooks` | outgoing signed webhooks with a delivery log ([0013](../../../docs/decisions/0013-capabilities-shade-gives-plugins.md) point 16) | trusted (decision 0011 point 21.4) | the events it sends | — |
  | `events` | hear other modules' events, through `on` ([0014](../../../docs/decisions/0014-one-event-bus-and-realtime.md) point 12) | trusted | the events it hears (`hears commerce.order.paid`) | — |
  | `realtime` (was `live`, [0002](../../../docs/decisions/0002-what-belongs-in-core.md) point 9.1) | two channels, worded apart on the consent since they are trusted differently: updates to browsers (server-sent events, [0014](../../../docs/decisions/0014-one-event-bus-and-realtime.md) point 11) and a trusted module's two-way connections with visitors (the manifest part `realtime: { sockets }`, [0014](../../../docs/decisions/0014-one-event-bus-and-realtime.md) point 15) | both (untrusted: updates of its public `GET` routes, no sockets; decision 0011 point 21.1) | the routes with `realtime` (`GET /order-status`), each socket (`socket /rooms/:room (user)`) | — |
  | `notify` | notifications, at once or at a set time ([0013](../../../docs/decisions/0013-capabilities-shade-gives-plugins.md) point 20) | both (untrusted: to the instance's admins only; decision 0011 point 21.2) | channels (`email`) | — |
  | `email` | send email through the email provider; addresses that bounced or complained are held back ([0013](../../../docs/decisions/0013-capabilities-shade-gives-plugins.md) points 4 and 22) | both (untrusted: to the instance's admins only) | — | `email:send` (untrusted); the manifest's `services: ['email']` |
  | `programs` (was `services`) | call the client's programs through the host with `callProgram`, by name ([0006](../../../docs/decisions/0006-programs-and-shade-desk.md) point 2) | trusted | the names (`{ names: ['price-model'] }`), each a line | — |
  | `users` | user roles and their abilities ([0014](../../../docs/decisions/0014-one-event-bus-and-realtime.md)), routes for users knowing who they are, tables referring to user accounts, a profile table, roles modules requiring it may check | trusted | roles, scopes, abilities (`can`), `canGive`, each user route with the ability it needs, the tables, the profile table, the shared roles | `visitorRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`; `services: ['visitor-accounts']` |
  | `content` | read published content and modules' read models; for a trusted module also serve read models under `/api/v1/content/<plugin>` and keys of the site data | both (untrusted: reading only) | paths, keys | `content:read` (untrusted), `readRoutes` |
  | `rebuild` | take part in every rebuild of the frontends | trusted | — | `rebuilds` |

  The declaration's other entries:

  | Entry | What it lets the module do | Allowed for | Parameters | Was |
  | --- | --- | --- | --- | --- |
  | `adminPages` | admin pages described with fields, admins only | untrusted | the pages | listed from the sandbox package |
  | `personalData` | personal data sources | trusted | the sources, retention | `personalData` |
  | `allowedSources` | outside addresses its site parts and admin screens load from (manifest part `allowedSources`) | trusted | `<site\|admin> <kind> <source>` | `outsideSources` |
  | `sharedCollections` | collections modules requiring it may be granted | trusted | the collections | `sharedCollections` |
  | `adminPlaces` | where it shows in the admin, for information | trusted | widgets, panels, settings sections | `adminPlaces` |
