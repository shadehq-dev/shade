# Core: layout, kernel and modules, front doors and names

Where the shape of `@shadestack/core` (folder `shade/`) lives in the code. Keep it true in the same pull request as
the code it describes. Decision 0003 says why core is built this way; this page holds the files, lists and names it
decides, as built. The architecture test that holds the code to it is described in `scripts/architecture/README.md`.

## Layout (decision 0003 point 3)

- **Features**: one folder per core feature under `shade/features/` with up to three parts: `shared/` (types and input
  schemas, safe in the browser), `server/` (tables as `*.sql.ts`, the service), `admin/` (screens and components), and
  its feature manifest, `feature.ts`, at the root of the folder. The `site/` parts left core with the site.
- **Modules**: a ported module has a folder of its own, `shade/modules/<module>/`, holding its parts as subfolders
  (`shade/modules/team/team/…`, RS9a; `contacts` and `content` since RS9c/d); the part-to-module map is read from that folder, and `shade/exports/modules.ts`
  keeps naming the parts for the architecture test.
- **Business**: the business module's parts in `shade/modules/business/` (RS10a), laid out as a module's parts are: codes, country, fiscal-records, holds, lifecycle, locations, mailing-lists, money, numbering, tax, terms and time-rules. The `country` part holds the country contract and registry (decision 0019 point 2.5, RS10b): the EU's defaults while no country module is on, and `shade/modules/country-nl/` (`country-nl`, switched) registers the Netherlands' rules when on. `business` is switched (`switch: true`): off is refused while it holds fiscal records within their retention period, and while an installed module that is on requires it.
- **Fields**: one folder per field kind under `shade/modules/content/fields/` (the content module's `fields` part,
  RS9d), holding everything that kind needs; entries look kinds up, never switch over them.
- **Kernel**: `shade/kernel/` (was `shade/platform/`): the service context, errors, permissions, the database client,
  the module loader, languages, the vault and the ports.
- **Migrations**: one Drizzle config reads every `*.sql.ts`; the migrations are in `shade/kernel/db/migrations`
  (`kernel/db/migrations/README.md`). Core's history started again with one baseline, `0000_baseline`.
- **Tests**: in `shade/test/`, mirroring the source.
- **Beside core**: `apps/api` (`apps/api/README.md`), `apps/admin`, and the published packages in `packages/`. `svg`
  (`@shadestack/svg`) is a package of its own without dependencies, the SVG upload allow-list, so core's media library
  needs no node tree for it. The frontend kit's packages (`tree`, `expressions`, `styles`, `interactions`, `a11y`,
  `render`, `client`, `astro`, `next`, `nuxt`, `sveltekit`) are in `shadehq-dev/shade-frontend`.

## Folder rules (decision 0003 point 4)

Checked by lint (`eslint.config.mjs`, `no-restricted-imports`): `shared/` imports nothing from `server/` or `admin/`;
`admin/` never imports `server/`; a feature uses another only through its front door; core never imports a module, and
modules use core only through the module SDK. Every package is linted.

## The kernel and the modules (decision 0003 point 5, decision 0019 points 1 to 3)

The layers went on 2 December 2026 (decision 0019 point 1). `scripts/architecture/map.ts` is the map: the kernel, its
runtime library, every part with its folder and what it is for, and the entry points. `shade/exports/modules.ts` says
which module each part belongs to (`defineModule({ name, parts, always })`, `kernel/module.ts`, pure data the
architecture test reads statically, like `feature.ts`).

- **kernel** (was platform): the service context, errors, permissions, the database client and migrations, the module
  loader and the manifest's core parts, the vault, and the ports (leases, queue, messages, counters, cache, files,
  rebuild, mail, thread tasks) as interfaces only. Beside the module loader, the parts that run background work:
  `Scheduler` (`kernel/schedules/scheduler.ts`), `ProcessSupervisor` (`kernel/processes/supervisor.ts`) and
  `QueueConsumer` (`kernel/queue/consumer.ts`), with the jobs it runs: core's queues, the outbox and its relay and
  modules' jobs (`kernel/queue/`), and the data-migration runner (`kernel/upgrades/data-migration-runner.ts`); their
  screens and admin actions are the `operations` module's (`features/queue`, `features/data-migrations`). Where the
  kernel needs a module's answer it asks a port the module sets, such as the room check before a module's job
  (`RoomCheck`, set by limits). Thread tasks (`ThreadTasks`, `ctx.threadTasks`, `runThreadTask`) run
  trusted modules' code in a worker thread with a budget, made by the API (`apps/api/src/threads/task-threads.ts`);
  they replaced the thread checks. The kernel imports no module.
- **The runtime library**: the kernel's files every module may use and that load only each other, such as `errors.ts`,
  `log.ts` and `time.ts` (`RUNTIME_LIBRARY` in `map.ts`). A list, not a folder: a move would rewrite hundreds of
  imports and the module SDK's paths.
- **The modules**: `shade/exports/modules.ts` lists each module, its parts and whether it is always on or switched;
  `content`, for one, holds entries, fields, paths and the other content parts, and `business` the business parts.
  The part bound for the kernel moved on 3 December 2026: the event bus (`events`) is the kernel's
  (`kernel/events/`), and the jobs (`queue`, `data-migrations`) moved on 2 December 2026, as did the module switch,
  the fault boundary and provider readiness (`kernel/modules/`, `kernel/providers/`; the health screens stay in
  `operations`). Switched means switchable per instance in the target shape; today's switch still covers
  only the switchable modules (`modules/settings/settings/README.md`, "Module switch").
- **Always on needing switched**: `ALWAYS_NEEDS_SWITCHED` in `map.ts` lists each pair with its reason, such as
  backups → files. A switched module stays loaded while off, so these are safe; each is inverted when its modules are
  ported, and the list only shrinks.
- **entry points**: `exports`, `module-sdk` and `sdk`, in no module; no module imports one.

Modules may need each other both ways: the test keeps the rule against runtime cycles between files and has none
between modules, since modules start in one order the kernel sets.

## Front doors (decision 0003 point 6)

A part is entered through `index.ts`, `shared/index.ts` or `server/index.ts`, and only one its `feature.ts` lists in
`needs`. The kernel's files are all front doors; the entry points that assemble (`exports`, `module-sdk`) may reach
anywhere. Runtime cycles the map allows are listed in
`INTENDED_CYCLES` (none at present, since the Astro block renderer that rendered nested blocks left core). Front doors
added to empty the door baseline: the fields' server half (`fields/server/index.ts`) and the textarea's `linesOf`
exported from `fields/index.ts`; consent's `shared/index.ts` and `server/index.ts`; `updateMedia` from
`media/server/index.ts`; `actorOf` from `team/server/index.ts`, in its own file `team/server/actor.ts`, since exporting
it from `team.ts` closed an import cycle through the front door.

## Inverting a dependency (decision 0003 point 7)

- **Registries**: the `references` registry (in the kernel since RS5f, `kernel/references`; `features/references` from 15
  November 2026, `usage` from 6 to 15 November 2026) holds the "who uses this?" questions (`findMediaUsers`, `hasContent`)
  beside the references index it reads; entries registers the answers for every collection, modules' included. The
  counters registry is the kernel's too since RS5h (`kernel/counters`): the `counters` table and the kinds' recounts,
  reconciled daily; the limits' screens stay in `operations` (`features/limits`). A module
  that keeps media ids outside its collections' fields answers through its manifest's `mediaUsers` part
  (`shade/modules/media/media/server/manifest.ts`). The paths registry, save and publish checks, the provider registry
  and the manifest's feature parts follow the same pattern.
- **Ports** on the service context, each implemented by a driver: `rebuild` (was `deploy`), `files` (was `storage`),
  `mail` and `threadTasks`.
- **Manifest parts**: the manifest is the `defineModule` object of a module's `module.ts`. Its keys are **core parts**,
  which the kernel handles itself (`CORE_PARTS`, `kernel/modules/define.ts`), and **feature parts**, each declared by
  its feature with how it is checked and registered (its `server/manifest.ts`, a `ManifestPart`, registered in
  `kernel/modules/manifest-parts.ts` and listed in `shade/exports/manifest-parts.ts`; called "slots" until naming pull
  request 3). Types the kernel must name are declared by the part that owns them, by module augmentation of
  `ShadeModule`. The admin's module parts (`admin`) are the module manager's feature part.

## Feature manifests and tables (decision 0003 point 20)

- **`feature.ts`**: `export default defineFeature({ needs, tables, referenceable? })` (`kernel/feature.ts`:
  pure data, no `node:*` import; `fields/feature.ts` for the fields). `needs` lists the parts whose front doors it
  imports (not the kernel); `tables` the tables it owns, by exported name; `referenceable` those another part's
  `*.sql.ts` may point a foreign key at. Whether a module can be switched off is in the module list, not here
  (`switch: true` in `shade/exports/modules.ts`; the switch: `modules/settings/settings/README.md`, "Module switch";
  `shade/exports/register-modules.ts` hands the list to the kernel). The kernel has none; its tables are listed by `TABLE_OWNERS` and the map.
- **Owners**: a table belongs to the part whose `*.sql.ts` declares it (`scripts/architecture/tables.ts`), except that
  `TABLE_OWNERS` in `map.ts` gives `teamMembers` and `teamRoles` to the team although
  `kernel/identity/identity.sql.ts` declares them. `idempotency_keys` stays the kernel's
  (`kernel/protection/protection.ts`; retention's purge calls `purgeIdempotencyKeys`). The team's referenceable tables:
  `teamMembers`, `teamRoles`, `teamGroups`, `apiTokens` (its `feature.ts`).
- **The gatherer**: `shade/exports/tables-all.ts` (`TABLE_GATHERERS` in `map.ts`) gathers every table for the module SDK, the apps
  and the tests, never for core's parts.
- **What other parts ask instead of joining**: the owners' services take a database and no actor (every caller checked
  first) and sit in files `exports/core.ts` does not export:
  - team (`modules/team/team/server/directory.ts`): `teamMembersOf`, `teamMemberNames` (batched), `activeAdmins`,
    `aiTeamMemberIds`, `apiTokenPrefixes`. A list that showed names reads its own rows, asks for the names once and
    merges them in memory;
  - audit (`modules/audit/audit/server/search.ts`): `countAuditEntries`, `findAuditEntries`, `findAuditSubjects` with an
    `AuditFilter`; `purgeAuditLog` is retention's. Alert rules pass filters (`audited({ action: [...] })`), not SQL;
  - media (`mediaBriefsOf`), entries (`entryBriefs(db, slug, ids?)`) and kv (`readAdminKvValue`, `writeAdminKvValue`);
  - errors cannot use the team (the team uses errors): errors defines what it asks (`TeamPeople`,
    `modules/errors/errors/server/team-people.ts`) and the team registers it at load (`modules/team/team/server/alerts.ts`).
- **Two sides**: the team and accounts parts never import each other (`SEPARATE_PARTS` in `map.ts`). The password
  hashing is `kernel/passwords.ts`, and the names of the admins who gave an account its roles are put in by the API's
  controller. Ids carry their side (`TeamMemberId`, `AccountId`, `GroupId`, `OrganisationId` in
  `kernel/identity/ids.ts`; the accounts' role services take an `AccountId`), and `pnpm lint` runs the word check
  (`scripts/words.mjs`).

## Earlier names (decision 0003 point 18)

Every earlier code name and the pull request that changed it. The current names are in `AGENTS.md` and the glossary
(shade-docs `content/1.start/3.glossary.md`). Until 0.1.0 a rename is made in place, without an alias.

The names of 21 October 2026, against the old records: `@shadecms/shade` is `@shadestack/core`, the content API is
`/api/v1/content`, the website's parts left core, and the container roles are in decision 0006. The layers were named
again: the lowest is the **kernel** (was platform), the module manager and AI sit in **management** (was the
capabilities layer), and the foundation is grouped into people, records and providers. The old `features/services`
became the capability registry, `features/capabilities`, and then the provider registry, `features/providers` (item 15
below); the client services it held next are programs since 15 November 2026, `shade/modules/programs/programs`. `PUBLIC_URL`
is replaced by `SHADE_API_URL` and `SHADE_ADMIN_URL`. The other names: **manifest parts** with **core parts** and
**feature parts** (was "slots" and "kernel parts"), **ports** and **drivers**, the **content API** (was "read API"),
the **team** (was "editors"), **users** (was "visitor accounts", since renamed accounts, below), **container role** in
full. On 2 December 2026 the layers (kernel, foundation, business, content, content-delivery, management, entry) gave
way to the kernel, its runtime library and the modules (decision 0019 point 1): the map's `LAYERS` and each part's
`layer` and `uses` are gone, and what a part may use is its `feature.ts` needs. The same day the jobs moved into the
kernel (decision 0019 point 1.1), with no name changed: `modules/operations/queue/server/{queue.sql,queue,plugin-jobs}.ts` →
`kernel/queue/`, `modules/operations/data-migrations/server/data-migrations.sql.ts` → `kernel/upgrades/`, its `tasks.ts` →
`kernel/upgrades/data-migration-runner.ts`; the modules `queue` and `data-migrations` left the module list, and their
parts (the screens and admin actions) joined `operations`.

### The naming pull requests

The names reached the code in small pull requests, in this order, each leaving typecheck and tests green and each with
its docs PR:

1. the records and the glossary;
2. platform → kernel (`shade/platform/` → `shade/kernel/`), and the layer map (point 5);
3. manifest parts: slots → feature parts, kernel parts → core parts (the code names in the table below), `jobs` →
   `schedules`, `contentSecurity` → `allowedSources`;
4. capabilities and trust: trusted and untrusted, sandbox and server packages, the sandbox bridge's `storage.*` →
   `kv.*` (done: the names nothing stores or signs); the `capabilities` declaration's names and the manifest's
   `services` key gone came with building the declaration ([0011](../docs/decisions/0011-trusted-and-untrusted-modules.md)), since
   they change signed package fields and behaviour (below the table; done with the capabilities pull request);
5. the module host tables (done);
6. the team (done, with 7);
7. users (both steps of the swap with the team's names, in one release; done, with 6: one migration,
   `0011_users_team_and_users_renamed`, renames the team's table first and then the users', and rewrites the action
   names stored in custom roles and the audit log in the same order);
8. tokens (`scope` → `kind`; done);
9. rebuild and build (`deploy.*` → `rebuild.*`, `build.report`, build hooks, the website module's setting
   `deployWebhookUrl` → `buildHookUrl`; done);
10. addresses, and `Published*`, `content.read`, paths and `allowedSources` where not done yet (done:
    `content.read` and `Published*`, then the addresses with the admin on a subdomain of the API's domain);
11. ports (`files`, `ThreadChecks`; done);
12. context helpers (`asModule` → `forModule`, then `asModuleItself` → `asModule`, in one PR; done);
13. `features/services` folded into the capability registry (done: `features/capabilities`, its table
    `capability_settings`, migration 0020);
14. a docs sweep (done);
15. features named for what they hold (done: `features/references` → `features/usage`, `features/capabilities` →
    `features/providers` with the table `provider_settings` (migration 0031), and preview signs its own tokens in
    `features/preview/server`).

### Code names

Settled with Dimitri on 21 October 2026, then renamed by later pull requests:

| Before | Now | Pull request |
| --- | --- | --- |
| `shade/platform/` | `shade/kernel/` | 2 (done) |
| `KERNEL_PARTS` | `CORE_PARTS` | 3 (done) |
| `ModuleSlot` | `ManifestPart` | 3 (done) |
| `plugin-slot.ts` (in each feature) | `manifest.ts` | 3 (done) |
| `platform/plugins/slots.ts` | `kernel/modules/manifest-parts.ts` | 3 (done) |
| `shade/exports/plugin-slots.ts` | `shade/exports/manifest-parts.ts` | 3 (done) |
| the sandbox bridge's `storage.*` (and the `shade` module's `storage`) | `kv.*` (`kv`) | 4 (done) |
| `modules/packages/packages/shared/uploads.ts`, `server/uploads.ts`, `controllers/uploaded-plugins.ts`, `ModuleUploadPanel.vue`, e2e `plugins-uploaded.spec.ts` | `untrusted.ts`, `untrusted.ts`, `untrusted-plugins.ts`, `ModuleUntrustedPanel.vue`, `plugins-untrusted.spec.ts` | 4 (done) |
| `setUploadedModules`, `isUploadedModule`, `UPLOADED_CORE_PARTS`, a feature part's `uploaded` | `setUntrustedModules`, `isUntrustedModule`, `UNTRUSTED_CORE_PARTS`, `untrusted` (the last two gone with [0002](../docs/decisions/0002-what-belongs-in-core.md): `UNTRUSTED_OPEN_PARTS` and `untrustedPartProblems`) | 4 (done) |
| a capability definition's `allowedFor` and `trustProblems` | `untrusted` | [0002](../docs/decisions/0002-what-belongs-in-core.md) (done) |
| `uploadedModuleOf`, `stopUploadedModule`, `removeUploadedModule`, `reloadUploadedModules` and the other `*Uploaded*` services; `UploadedModuleInfo` and `InstalledModuleInfo.uploaded` | `untrustedModuleOf`, `stopUntrustedModule`, `removeUntrustedModule`, `reloadUntrustedModules`, `*Untrusted*`; `UntrustedModuleInfo`, `InstalledModuleInfo.untrusted` | 4 (done) |
| `ModuleFile` (format 1), `checkModuleFile`, `installModuleFile`, `UploadCapability` and the other `Upload*` schemas | `SandboxPackageFile`, `checkSandboxPackage`, `installSandboxPackage`, `SandboxCapability`, `Sandbox*` | 4 (done) |
| `getUploadSettings`, `UploadSettings` and its `allowUploads`; the server package install's `acceptFullAccess` | `getUntrustedModuleSettings`, `UntrustedModuleSettings`, `allowUntrusted`; `acceptTrusted` | 4 (done) |
| `shade/modules/accounts/accounts/` (the team), `server/users.ts`, `users.sql.ts`, `admin/pages/users.vue`, `UserFormModal.vue`, `UserPasswordModal.vue`; `apps/api/src/http/controllers/users.ts`; e2e `users.spec.ts`, `users-account.spec.ts` | `shade/modules/team/team/`, `server/team.ts`, `team.sql.ts`, `admin/pages/team.vue`, `TeamMemberFormModal.vue`, `TeamMemberPasswordModal.vue`; `controllers/team.ts`; `team.spec.ts`, `team-account.spec.ts` | 6 (done) |
| the team's table `users` (`users` in Drizzle; its constraints and every foreign key to it) | `team_members` (`teamMembers`); `auth_*` keep their `user_id` columns (Better Auth's `userId`) | 6 (done) |
| the team's actions and audit actions `users.*` (`users.read`, `users.manage`, `users.login`…); audit target `user` | `team.*`; `team-member` | 6 (done) |
| the admin API `/api/users/…` and the admin's `/users` screen (Users, NL Gebruikers) | `/api/team/…` and `/team` (Team, NL Team) | 6 (done) |
| `UserRole`, `User`, `UserSummary`, `UserName`, `CreateUserInput`, `UpdateUserInput`, `UserListQuery`; `createUser`, `listUsers`, `updateUser`, `deleteUser`, `getCurrentUser`; `createEditorAuth`, `EditorAuth`, `editorAuthPath`; the hash lines `editors` and `visitors` | `TeamRole`, `TeamMember`, `TeamMemberSummary`, `TeamMemberName`, `CreateTeamMemberInput`, `UpdateTeamMemberInput`, `TeamListQuery`; `createTeamMember`, `listTeamMembers`, `updateTeamMember`, `deleteTeamMember`, `getCurrentTeamMember`; `createTeamAuth`, `TeamAuth`, `teamAuthPath`; `team` and `users` | 6 (done) |
| the SDK's `userReference` (a team member's column) | `teamMemberReference` | 6 (done) |
| `shade/features/visitors/` (`server/visitors.ts`, `visitors.sql.ts`, `groups.ts`, `shared/visitors.ts`, `shared/groups.ts`, `admin/pages/visitors.vue`, `VisitorGroupsModal.vue`), `kernel/modules/visitor-groups.ts`, `controllers/visitors.ts` | `shade/modules/accounts/accounts/` (`users.ts`, `users.sql.ts`, `roles.ts`, `shared/users.ts`, `shared/roles.ts`, `admin/pages/users.vue`, `UserRolesModal.vue`), `kernel/modules/user-roles.ts`, `controllers/users.ts` | 7 (done) |
| the tables `visitors`, `visitor_sessions`, `visitor_accounts`, `visitor_verifications`, `visitor_memberships`; columns `visitor_id`, `group_name`, `given_by_user`, `given_by_visitor` | `users`, `user_sessions`, `user_accounts`, `user_verifications`, `user_memberships`; `user_id`, `role`, `given_by_team_member`, `given_by_user` | 7 (done) |
| actions and audit actions `visitors.groups`, `visitors.*`; audit target `visitor` | `users.roles`, `users.*`; `user` | 7 (done) |
| the admin API `/api/visitors/…` (`/groups`, `/:id/groups`, `/:id/groups/:membership`) and the admin's `/visitors` screen | `/api/users/…` (`/roles`, `/:id/roles`, `/:id/roles/:membership`) and `/users` | 7 (done) |
| the manifest part `visitorGroups` (`{ <group>: { abilities, includes, scope, assigns } }`); `shares.visitorGroups` | `users` (`{ roles: { <role>: { default, can, includes, scope } }, profile }`; `default` and `profile` refused at load until built); `shares.userRoles` | 7 (done) |
| route auth `'visitor'`, `{ visitor: ability }`; a rate limit's `key: 'visitor'`; `request.visitor` with `groups` | `'user'`, `{ user: ability }`; `key: 'user'`; `request.user` with `roles` | 7 (done) |
| `ModuleVisitor`, `ModuleVisitorGroup`, `ModuleVisitorGroupDefinition`, `ModuleVisitorGroups`; `assignVisitorGroup`, `visitorReference`, `visitorRouteContext` | `ModuleUser`, `ModuleUserRole`, `ModuleUserRoleDefinition`, `ModuleUserRoles` (and new `ModuleUsers`, `ModuleUserProfile`); `assignUserRole`, `userReference`, `userRouteContext` | 7 (done) |
| `visitorGroupsFor`, `assignVisitorGroupAs`, `giveVisitorGroup`, `takeVisitorGroup`, `listVisitorGroupOptions`, `listVisitorMemberships`, `bindRequestVisitor`, `requestVisitorOf`, `resolveVisitorSession`, `confirmVisitorAddress`, `createVisitorAuth`, `listVisitors` and the other `*Visitor*` services | `userRolesFor`, `assignUserRoleAs`, `giveUserRole`, `takeUserRole`, `listUserRoleOptions`, `listUserMemberships`, `bindRequestUser`, `requestUserOf`, `resolveUserSession`, `confirmUserAddress`, `createUserAuth`, `listUsers`, `*User*` | 7 (done) |
| the capability setting `visitor-accounts`; privacy kinds `visitor-account`, `visitor-groups`; the alert rule `visitor-groups`; the retention key `expired-visitor-sessions`; the OpenAPI scheme `visitorSession` | `user-accounts`; `user-account`, `user-roles`; `user-roles`; `expired-user-sessions`; `userSession` | 7 (done) |
| the tables `uploaded_plugins` and `plugin_uploads` (`uploadedModules`, `moduleUploads`), with their keys; `uploads.sql.ts` | `untrusted_modules` and `untrusted_module_settings` (`untrustedModules`, `untrustedModuleSettings`); `untrusted.sql.ts` (migration 0016) | 5 (done) |
| a token's `scope`: the column `api_tokens.scope` and its type `api_token_scope`; `ApiTokenScope`, `apiTokenScopeEnum`; the input's and `ApiToken`'s `scope`; the tokens' audit meta `scope`; the admin's "Scope" (NL "Bereik") | `kind` and `api_token_kind` (migration 0017); `ApiTokenKind`, `apiTokenKindEnum`; `kind`; `kind`; "Kind" (NL "Soort") | 8 (done) |
| the actions `deploy.read`, `deploy.trigger`, `deploy.request`, `deploy.report` (and stored in custom roles, the audit log and refusals) | `rebuild.read`, `rebuild.trigger`, `rebuild.request`, `build.report` (migration 0018) | 9 (done) |
| the port `deploy` (`DeployTrigger`, `createDeployTrigger`, `ctx.deploy`, `publishing/server/deploy.ts`); `DEPLOY_DEBOUNCE_MS`, `DEPLOY_MAX_WAIT_MS` | `rebuild` (`RebuildTrigger`, `createRebuildTrigger`, `ctx.rebuild`, `rebuild-trigger.ts`); `REBUILD_DEBOUNCE_MS`, `REBUILD_MAX_WAIT_MS` | 9 (done) |
| a frontend's `deployWebhookUrl`, `deploy_webhook_url`, `last_deploy_*`, `lastDeploy`; the admin's "Deploy webhook" | `buildHookUrl`, `build_hook_url`, `last_rebuild_*` (migration 0018), `lastRebuild`; "Build hook" (NL "Build-hook") | 9 (done) |
| the website module's deploys: `website_deploys`, `websiteDeploys`, `website.deploys.read`, `website.deploys.trigger`, `/api/plugins/website/deploys` and `…/deploys/report`, the Deploys screen, "Deploy now" | its builds: `website_builds` (the module's migration 0001), `websiteBuilds`, `website.builds.read`, `website.builds.trigger`, `/api/plugins/website/builds` and `…/builds/report`, the Builds screen (NL Builds), "Rebuild now" | 9 (done) |
| the website module's `deployWebhookUrl` | `buildHookUrl` | 9 (done) |
| the action `site.read` (stored in custom roles and refusals) | `content.read` (migration 0019) | 10 (done) |
| `PUBLIC_URL`; the service context's `publicUrl` | `SHADE_API_URL` and `SHADE_ADMIN_URL`; `apiUrl` and `adminUrl` | 10 (done) |
| the port `storage` (`ctx.storage`), `StorageDriver`, `createLocalStorage`, `createS3Storage`, `media/server/storage/` | `files` (`ctx.files`), `FilesDriver`, `createLocalFiles`, `createS3Files`, `media/server/files/` | 11 (done) |
| `WorkerChecks`, `WorkerCheckResult`, `createWorkerChecks({ workerUrl, maxWorkers })`, `accessibility-worker.ts` | `ThreadChecks`, `ThreadCheckResult`, `createThreadChecks({ threadUrl, maxThreads })`, `accessibility-thread.ts` (since replaced by thread tasks, point 5) | 11 (done) |
| the content API's shapes `PublicPage`, `PublicPageSummary`, `PublicSiteData`, `PublicMedia`, `PublicEntry`, `PublicAddress`, `PublicLanguages`, `PublicSettings`, `PublicSeo`, `PublicForm`, `PublicFormField`, `PublicBlockType`, `PublicConsentCategory`, `PublicEntryListQuery`, `PublicEntryListOptions` | `Published*` | 10 (done) |
| `asModule` | `forModule`: runs module code for whoever caused the event, with their rights | 12 (done) |
| `asModuleItself` | `asModule`: acts as the module's own actor | 12 (done) |
| `features/services` (`registerService`, `serviceStatus`, `readyServices`, `listServices`, `ServiceDefinition`, `ServiceStatus`; `readServiceSettings`, `readServiceSecrets`, `writeServiceSettings`) | `features/capabilities`, the capability registry (`registerCapabilitySetup`, `capabilityStatus`, `readyCapabilities`, `listCapabilities`, `CapabilitySetup`, `CapabilityStatus`; `readCapabilitySettings`, `readCapabilitySecrets`, `writeCapabilitySettings`) | 13 (done) |
| the table `service_settings` (`serviceSettings`, `services.sql.ts`), with its keys | `capability_settings` (`capabilitySettings`, `capabilities.sql.ts`; migration 0020) | 13 (done) |
| `features/references` (`registerMediaUsers`, `findMediaUsers`, `registerContentCheck`, `hasContent`, `MediaUser` keep their names; `referenceSources`), `references.ts`, `test/features/references/` | `features/usage` (`usage.ts`, `usageSources`; `test/features/usage/`) | 15 (done) |
| `features/capabilities` (`capabilities.sql.ts`; `registerCapabilitySetup`, `capabilityStatus`, `readyCapabilities`, `listCapabilities`, `CapabilitySetup`, `CapabilityStatus`, `StoredCapabilitySettings`; `readCapabilitySettings`, `readCapabilitySecrets`, `writeCapabilitySettings`; `neededBy`'s `capabilities`; the constant `CAPABILITY` in email, payments and users) | `features/providers` (`providers.sql.ts`; `registerProviderSetup`, `providerStatus`, `readyProviders`, `listProviders`, `ProviderSetup`, `ProviderStatus`, `StoredProviderSettings`; `readProviderSettings`, `readProviderSecrets`, `writeProviderSettings`; `providers`; `PROVIDER`) | 15 (done) |
| the table `capability_settings` (`capabilitySettings`), with its keys; the audit target type `service` of a settings change (`settings.update`) | `provider_settings` (`providerSettings`; migration 0031); `provider` | 15 (done) |
| `features/publishing/server/preview.ts` (`signPreviewToken`, `verifyPreviewToken`, `createPreviewToken`, `readPreviewToken`, `createPreviewTokens`, `PUBLISHED_ONLY`), `test/features/publishing/server/preview.test.ts` | `features/preview/server/preview.ts` behind `features/preview/server/index.ts` (same names; the preview part is the content layer, below publishing, so the layer map only changes its role) | 15 (done) |
| the kernel's `setModuleServices`, `isServiceNeeded`; `servicesOfCapabilities`, `CAPABILITY_SERVICE`; `InstalledModuleInfo.missingServices` | `setModuleCapabilityNeeds`, `isCapabilityNeeded`; `settingsOfCapabilities`, `CAPABILITY_SETTINGS` (since folded into each capability definition's `settings`); `missingCapabilities` | 13 (done) |
| the client services: `features/services`, the capability `services`, `callService`, `ServiceHost` and `ctx.serviceHost`, `serviceActor`, the token kind and role `service`, actions `services.*`, the table `services` (type `service_status`), the Services screen, `SHADE_SERVICES_URL` and `SHADE_SERVICES_TOKEN` | programs: `modules/programs/programs`, `programs`, `callProgram`, `ProgramHost` and `ctx.programHost`, `programActor`, `program`, `programs.*`, `programs` (`program_status`, migration 0061), the Programs screen, `SHADE_PROGRAMS_URL` and `SHADE_PROGRAMS_TOKEN` | [0002](../docs/decisions/0002-what-belongs-in-core.md) (done) |
| `features/usage` (`usage.ts`, `usageSources`; `test/features/usage/`) | `features/references` (`references.ts`, `referenceSources`; `test/features/references/`; `registerMediaUsers`, `findMediaUsers`, `registerContentCheck`, `hasContent`, `MediaUser` keep their names), so it no longer shares its word with the limits' Usage card | [0002](../docs/decisions/0002-what-belongs-in-core.md) (done) |
| the dashboard's modules: `DashboardModule`, `DashboardModuleId`, `MAX_DASHBOARD_MODULES`, `useDashboardModules`, `DashboardModules.vue`; a layout's `modules`, a module's `module` id, the audit meta `modules`; the column `dashboard_layouts.modules`; the admin's "module" (NL "module") | `DashboardCard`, `DashboardCardId`, `MAX_DASHBOARD_CARDS`, `useDashboardCards`, `DashboardCards.vue`; `cards`, `card`, `cards`; `dashboard_layouts.cards` (migration 0041); "card" (NL "kaart"). The SDK's `admin.widgets`, `ModuleWidget` and `ModuleWidgetSize` keep their names | [0012](../docs/decisions/0012-the-module-sdk-and-how-modules-connect.md) point 22 (done) |
| the feature switch: `kernel/features.ts` (`registerFeatures`, `knownFeatures`, `optionalFeatures`, `isOptionalFeature`, `setFeatureSwitch`, `offFeatures`, `pausedFeatures`, `featureState`, `FeatureState`, `isFeatureOn`, `assertFeatureOn`), `exports/features.ts`, `optional: true` in a part's `feature.ts`; `modules/settings/settings` (`featureSwitches`, `featureSwitchRows`, `FeatureSwitchRow`, `refreshFeatureSwitch`, `listFeatures`, `listOffFeatures`, `setFeature`, `pauseFeature`, `resumeFeature`, `FeatureInfo`, `FeatureProblem`, `SetFeatureInput`, `FeatureSwitches.vue`, `useFeatureSwitch`); the table `feature_switches`; the API's `featureOn`; the errors `settings.errors.featureOff`, `featurePaused`, `noFeature`, `featureRequired` and the Settings texts `settings.modules.*`; the admin's `shade-features.ts` | `kernel/module-switch.ts` (`registerModules`, `knownModules`, `knownParts`, `switchableModules`, `isSwitchableModule`, `setModuleSwitch`, `offModules`, `pausedModules`, `moduleState`, `ModuleState`, `isModuleOn`, `assertModuleOn`), `exports/register-modules.ts` reading `exports/modules.ts` (`always: false` with `switch: true`); `moduleSwitches`, `moduleSwitchRows`, `ModuleSwitchRow`, `refreshModuleSwitch`, `listModules`, `listOffModules`, `setModule`, `pauseModule`, `resumeModule`, `ModuleInfo`, `ModuleProblem`, `SetModuleInput`, `ModuleSwitches.vue`, `useModuleSwitch`; `module_switches` (migration 0042); `moduleOn`; `settings.errors.moduleOff`, `modulePaused`, `noModule`, `moduleRequired` and `settings.modules.*` (NL "module"); `shade-modules.ts`. The permission `features.manage`, the audit actions `features.*`, the audit target `feature`, the routes `/api/settings/features` and the message `features` became `modules.manage`, `modules.*`, `module`, `/api/settings/modules` and `modules`. The route `/api/features/health`, the `feature-health` rule, the `features.health` schedule, `FeatureHealth` and the metric `shade_feature_state` kept their names until the next row | [0003](../docs/decisions/0003-the-code-and-the-api.md) point 20.5 (done) |
| the module switch's table and reads in settings (`modules/settings/settings/server/module-switches.sql.ts`, `moduleSwitchRows`, `refreshModuleSwitch`, `pauseModule`); the health round `modules/operations/health/server/feature-health.ts` (`measureFeatures`, `runFeatureHealth`, `featureHealthSchedule`, `listFeatureHealth`) and `measures.ts`; `modules/operations/health/server/alerts.ts`; the errors' `featureErrorHours`; the queue's `failedJobsOfFeature`; `FeatureHealth`, `FeatureHealthCard.vue` (test ids `feature-health*`), the texts `health.featureHealth.*`; the route `/api/features/health` (controller `feature-health.ts`), the alert rule `feature-health`, the schedule `features.health`, the metric `shade_feature_state` (label `feature`); `features/providers` (`server/*`, `test/features/providers/`) and the modules `health` and `providers` | the kernel's `kernel/modules/module-switches.sql.ts` and `module-switches.ts` (`moduleSwitchRows` refuses an unknown name; `pauseModule` audited through `setModuleSwitchAudit`); the fault boundary `kernel/modules/fault-boundary.ts` (`measureModules`, `runModuleHealth`, `moduleHealthSchedule`, `setModuleFaultPorts`; ports `PartErrorHours`, `ModuleAlert`, `AuditWrite`) and `kernel/modules/measures.ts`; the health part's `listModuleHealth` (`module-health.ts`); the errors' `module-health.ts` with `partErrorHours`; `failedJobsOfParts`; `ModuleHealth`, `ModuleHealthCard.vue` (`module-health*`), `health.moduleHealth.*`; `/api/modules/health` (`module-health.ts`), `module-health`, `modules.health`, `shade_module_state` (label `module`); `kernel/providers/` (`test/kernel/providers/`); `health` is a part of `operations`, the providers part is gone. Stored alert rule rows named `feature-health` are not converted | [0019](../docs/decisions/0019-kernel-modules-and-flavours.md) point 1.1 (done) |
| the kernel's lists of core's actions and who holds them: `CORE_ACTIONS`, `CoreAction`, `CORE_ACTION_CLASSES`, `CORE_STEPS`, `CoreStep` and `isStep` (`kernel/actions.ts`), `ROLE_PERMISSIONS`' editor and ai rows and `SYSTEM_ACTIONS` (`kernel/permissions.ts`); `RESERVED_NAMES` (`kernel/modules/loader.ts`); `PLUGIN_GRANTABLE_CORE_ACTIONS` (`modules/packages/packages/shared/packages.ts`) | each module's `shared/permissions.ts` (`defineModulePermissions`, `kernel/module.ts`: its actions, grants, system grants and steps), gathered in `exports/permissions.ts` (`MODULE_PERMISSIONS`, `CoreAction`, `CoreStep`; `@shadestack/core/module-permissions`) and registered by `registerModulePermissions`; the kernel keeps `KERNEL_ACTIONS` (`modules.manage`), `isStep`, `listSteps`, `systemActions`, `isCoreAction` and `listCoreActions` (`kernel/permissions.ts`); `reservedNames()`; `moduleGrantableCoreActions()`. No action changed its name | [0019](../docs/decisions/0019-kernel-modules-and-flavours.md) point 1.3 (done for the modules' actions) |

### What was kept, and the later renames

The first renames only touched names nothing stores or signs. Building the capabilities declaration
([0011](../docs/decisions/0011-trusted-and-untrusted-modules.md)) added the manifest's and the packages' `capabilities`, a server
package's signed `uses` and `bundled`, and removed the manifest's `services` key. A package without its signed
`capabilities`, `uses` and `adminPlaces` is refused; the signed `abilities` of older server packages, their kinds
(`jobs`, `outsideSources`, `visitorRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`…) and the reading
of them (`capabilitiesFromAbilities`, `capabilitiesFromLegacyFile`) are gone. (`greeter-signed.shade-plugin.json`
was re-signed with a new test key, so its code calls `shade.kv`.) `uploaded_plugin_data` moved into `module_kv`
with the kv pull request; a later pull request renamed the other two module host tables. The admin API's
`/api/plugins/uploads` is `/api/plugins/untrusted` since the squashed baseline of 17 November 2026 (it is a reserved module name, `reservedNames()`,
so the reserved name changed with it). Kept as they are: the package `format` values and the
fields inside a `.shade-plugin.json`, the `ModulePackage*` names of server packages, and `signModuleFile`, which
signs both kinds of package.

Kept by naming pull requests 6 and 7: the migration `0007_visitors_memberships` (applied migrations keep their
tags), the summaries of audit entries written before the rename, and the admin's `UserMenu.vue` (the signed-in
account's menu). The e2e's `dev-probe` server packages were made again with a new key (`PACKAGE_TEST_KEY`), since
their migrations named the team's table and their admin page calls the probe's route by its path.

The user API pull request then renamed what named the visitor API: `/api/v1/user/*`, `routes/user.ts`,
`callUserRoute` (`@shadestack/client/user`), `SHADE_USER_URL` and the frontends' `USER_API_URL` (were
`/api/v1/visitor/*`, `routes/visitor.ts`, `callVisitorRoute`, `SHADE_VISITOR_URL`, `VISITOR_API_URL`), the cookie
`shade_user.*` and its key's label `shade:user-auth:` (were `shade_visitor.*` and its label), and the rate limits
`user.auth.*` and `user.account.*`. What means anyone on the site keeps "visitor": the content API's
`visitorAccounts`, the render context's `visitor` and the tree's `visitor` bindings
([0016](../docs/decisions/0016-frontends-and-the-rendering-core.md)).

`features/references` was renamed `features/usage`, `features/capabilities` `features/providers`, and
`features/preview` was given the signing of preview tokens (`server/`, behind
`server/index.ts`; the token's format is unchanged). Migration 0031 renamed the table `capability_settings` to
`provider_settings` and the audit target type `service` of a settings change (`settings.update`) to `provider`. On 15 November 2026 [0002](../docs/decisions/0002-what-belongs-in-core.md) named `features/usage` `features/references` again, so
it no longer shares its word with the limits' Usage card.
What is stored keeps its old name: the settings rows (`email`, `payments`, `user-accounts`; they name the providers,
not the registry; `alerts`, `alerts-checked`, `retention` and `backups` moved to their parts' tables in the 63rd migration, [0002](../docs/decisions/0002-what-belongs-in-core.md)), the action `settings.update`, the applied migration
`0020_capabilities_settings_renamed`, and the summaries of earlier audit entries. Kept because they are the module
capability model, a different thing: `kernel/modules/capabilities/`, a capability definition's `settings`,
`settingsOfCapabilities`, `setModuleCapabilityNeeds`, `isCapabilityNeeded`, `InstalledModuleInfo.missingCapabilities`, the
admin text `packages.capabilitySettings.*` (a module's capability linking to the screen that sets it up) and
the table `module_capabilities`. The reserved module name `capability` (the first word of the old table) became
`provider`.

New kernel parts get their names from the start: `Scheduler` (`kernel/schedules/scheduler.ts`),
`ProcessSupervisor` (`kernel/processes/supervisor.ts`) and `QueueConsumer` (`kernel/queue/consumer.ts`)
([0013](../docs/decisions/0013-capabilities-shade-gives-modules.md) point 12).

SDK names change directly in `contract.json` with a release note, without deprecations, since 0.1.0 is not released
([0012](../docs/decisions/0012-the-module-sdk-and-how-modules-connect.md)). Until 0.1.0 a database rename is made in place in the
schema, stored names included, as a plain generated migration with no alias and no test on data
([0004](../docs/decisions/0004-an-instance.md) point 6, amended 17 November 2026); the history is squashed into
one baseline (17 November 2026, and again just before 0.1.0). The squash renamed what earlier renames had kept for
old data: the audit action `plugins.uploads` → `packages.untrusted`, `api_tokens.user_id` → `team_member_id`, the
data migrations' `data_tasks`, `data-tasks.*` and `data-task` → `data_migrations`, `data-migrations.*` and
`data-migration`, and the role audit meta `manages` → `gives` and `canGive` → `givesRoles`. Test names change with the code they test; until then
the records quote them as they are.

On 19 November 2026 ([0013](../docs/decisions/0013-capabilities-shade-gives-modules.md)) renamed notify's channels, freeing the word for the team chats:
notification methods, no alias. The file `server/channels.ts` → `methods.ts` and `email-channel.ts` → `email-method.ts`,
`NotifyChannel` → `NotificationMethod`, `registerNotifyChannel` → `registerNotificationMethod`, `notifyChannel` →
`notificationMethod`, `NotifyChannelChoice` → `NotificationMethodChoice`, `chooseNotifyChannels` →
`chooseNotificationMethods`, the capability's `notify: { channels }` → `{ methods }`, the table
`notify_channel_choices` → `notification_method_choices` (column `channel` → `method`) and `notifications.sent_via` →
`methods` (migration 0027).
On 24 November 2026 (the name decided on 19 November) `publishing` (feature and layer) became
`content-delivery`, no alias: the folder `features/publishing/` → `modules/delivery/content-delivery/` (its tests too), the layer
in the map, the event `publishing.build.succeeded` → `content-delivery.build.succeeded`, the queue and subscriber
`publishing.purge` → `content-delivery.purge`, `publishing.rebuild` → `content-delivery.rebuild`, the schedule and
system action `publishing.build-hooks.sweep` → `content-delivery.build-hooks.sweep`, the breaker owner `publishing`
→ `content-delivery`, the admin texts `publishing.*` → `contentDelivery.*`. No table carried the name.

### Who signs in where

The names-for-people pull requests (19 November 2026) then renamed who signs in where. A site sign-in is an
**account**, no longer a user: table `users` is `accounts` (with `account_logins`, `account_sessions`,
`account_credentials`, `account_verifications`; `user_memberships` is `account_roles`), the part and folder
`features/users` is `features/accounts`, the manifest part `users` is `accounts`, `/api/v1/user/*` is
`/api/v1/account/*`, `auth: 'user'` is `auth: 'account'`, `request.user` is `request.account`, `ModuleUser` is
`ModuleAccount`, `userReference` is `accountReference`, `assignUserRole` is `assignAccountRole`, the ability
`users.roles.give` is `accounts.roles.give`, `@shadestack/client/user` is `@shadestack/client/account`,
`callUserRoute` is `callAccountRoute`, `SHADE_USER_URL` is `SHADE_ACCOUNT_URL`, `USER_API_URL` is `ACCOUNT_API_URL`,
the cookie `shade_user.*` is `shade_account.*`, and the admin's Users screen is Accounts. Better Auth's login
tables are credentials (`auth_accounts` is `team_credentials`, `user_accounts` is `account_credentials`), the team
auth tables' `user_id` is `member_id`, the team member's own Account page is **My profile** (`/profile`) and
`/api/account/*` is `/api/me/*`. `custom_roles` is `team_roles`, `release_items` is `release_entries`,
`publishing/server/schedules.ts` is `scheduled-publications.ts`, appointments' account roles `staff` and `manager`
are `host` and `booking-manager`, the Settings group People is split into Team and Accounts & contacts (the
contacts screen is Contacts, at `/contacts`), and the docs folder `users-and-security` is `people-and-security`.
"Member" is never used bare.

The structure pull request (19 November 2026) then kept the two sides apart. Better Auth's team tables are
`team_logins`, `team_sessions`, `team_verifications`, `team_two_factors` and `team_passkeys` (were `auth_users`,
`auth_sessions`, `auth_verifications`, `auth_two_factors` and `auth_passkeys`); the team's own "user" in code is
"team member" (`useSession().teamMember`, `TeamMemberMenu.vue`, the admin's locals), Better Auth's own `user` apart;
the account action's state key in a page tree is `account` (was `user`). The team and accounts parts never import each
other (`SEPARATE_PARTS`; the password hashing is `kernel/passwords.ts`, and the names of the admins who gave an
account its roles are put in by the API's controller), ids carry their side (`TeamMemberId`, `AccountId`, `GroupId`,
`OrganisationId` in `kernel/identity/ids.ts`; the accounts' role services take an `AccountId`), and `pnpm lint` runs
the word check (`scripts/words.mjs`).

On 4 December 2026 the stored names followed the code names from plugin to module: the actions and audit actions
`plugins.*` are `packages.*` (core's own `modules.*` are unchanged), the events `packages.module.switched` and
`packages.module.settings-changed`, the role, holder and refusal kind `package`, the class `never-package`, the
prefix `package:<name>` (actors, owners, queues, locks, error sources), the alerts `packages`, `package-health` and `package-refusals`,
the core module `packages` (was `plugins`), and the tables and columns `module_*`, `modules` and `module` (migration 0044).

On 4 December 2026 the runtime names followed: the installed modules' API is `/api/packages/<name>/*` (was
`/api/plugins/<name>/*`, with the managing areas `untrusted`, `packages`, `catalog`, `setup`, `approvals`, `trust`,
`processes`, `health`, `outbound`, `oauth` and `capabilities` beside it), `/api/errors/plugin-parts` is
`/api/errors/module-parts`, `/api/v1/content/plugin-sites` is `/api/v1/content/module-sites`, the site data's key
`plugins` is `modules`, the settings group and the Messages group `plugins` are `modules`, the email placeholder
`plugin` of `alerts.package-switched-off` is `module`, the metric `shade_plugin_healthy` is `shade_module_healthy`
(label `module`), and the variables are `SHADE_TRUSTED_MODULE_KEYS`, `SHADE_PACKAGE_APPROVAL`,
`SHADE_MODULE_CATALOGUE`, `SHADE_MODULE_SIGNING_KEY`, `SHADE_DEV_MODULES`, `SHADE_E2E_MODULES` and
`MODULE_PACKAGES_DIR` (its default folder is `.data/module-packages`). The admin's own screens (`/plugins/<name>/…`)
keep their paths.

On 4 December 2026 the files and the rest followed: a package is `<name>-<version>.shade-module.json` (was
`.shade-plugin.json`) and its manifest and server code `module.mjs` (was `plugin.mjs`), so the signed test packages were
made and signed again; the console's command is `module` (`console/module.mjs`, the API's scripts `module`,
`module:keys` and `module:sign`); the admin's screens are `/modules`, `/module-settings/<name>`,
`/module-pages/<name>/<slug>` and a module's own `/modules/<name>/…` (were `/plugins…`); the server packages' area is
`/api/packages/server` (was `/api/packages/packages`); the messages channel is `packages` (was `plugins`), the advisory
lock `shade:module-packages`, the admin's root attribute `data-shade-module`; the frontend kit's option is
`shade({ modules })` with `devModules`, its virtual module `virtual:shade/module-sites` (`moduleSites`), and the
workspace's folder of modules `modules/` (was `plugins/`).
