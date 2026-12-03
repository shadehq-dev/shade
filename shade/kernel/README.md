# Kernel: error messages, permissions, Redis behind the ports, logs, traces, metrics, circuit breakers and names

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes. The kernel's other parts are described where they are used (the features' READMEs) and in
`kernel/db/migrations/README.md`; this page holds what decision 0003 point 19, decision 0010 (permissions), decision
0007 points 2, 3, 6, 9 (the database's roles) and 13 and decision 0018 points 11 and 13 decide, as built, the numbers of the background work of
decision 0013 points 10, 12, 13 and 21, the scoped database handle of decision 0019 point 8.1, and the names SHADE's code and runtime use (decision 0001 point 27).

## Error messages by key (decision 0003 point 19)

- **Keyed errors (19.1).** `errors.ts`: each helper (`validation`, `forbidden`, `notFound`, `conflict`,
  `unauthorized`, `rateLimited`) takes `{ key, params }` (`MessageKey`) first, then the English sentence:
  `validation({ key: 'retention.atLeastDays', params: { days: 30 } }, 'At least 30 days')`, `validation` with its issues
  after the sentence. Each VALIDATION issue (`ValidationIssue`) may carry the same: an issue gives its key right after
  its message, a zod refinement in its params (`params: { key }`), which `fromZodError` carries onto the issue; zod's
  own checks with a message (`.regex`, `z.url`, `z.literal`, `.min`) are refinements so they can. A helper called with
  nothing (`notFound()`, `rateLimited()`) says its own sentence by its `common.errors` key; "Invalid input" is
  `validation(INVALID_INPUT, 'Invalid input', issues)`, and `fromZodError` keys it too. The API sends the key beside
  the message (`apps/api/README.md`, "Errors").
- **The admin (19.2).** `apps/admin/app/utils/api-error.ts` (`apiErrorMessage`, `apiFormErrors`) translates by key
  (`t(key, params)`) from the feature's own `admin/locales` or a plugin's texts, and falls back to the sentence
  otherwise. Two stored outcomes with a value (a build hook's and a webhook's redirect) keep their patterns
  (`MESSAGE_PATTERNS`): they are stored sentences, not errors thrown.
- **Plugins (19.3).** Keys under the plugin's own name (`<plugin>.errors.…`), from its admin texts;
  `checkPluginTexts` (`shade/plugin-sdk/tools/texts.ts`) checks a plugin's keys are its own (`<plugin>.`, camel-cased)
  and in its texts. A plugin's `errors.nl.json` by sentence keeps working until 1.0.
- **Core's keys (19.4).** The features' `<feature>.errors`, the shell's `common.errors` (what several parts say:
  "Invalid input", "Not found", "Required"…), `api.errors`, and the packages the website plugin passes on:
  `tree.errors`, `styles.errors`, `interactions.errors` and `expressions.errors`. Core's `errors.nl.json` is gone. The
  sandbox bridge's answers to a plugin's code stay sentences.
- **Tests.** `apps/admin/test/checks/messages.test.ts` (every error key the API sends in English and Dutch; no fixed
  sentence without its key), `shade/plugin-sdk/test/tools/texts.test.ts`, `apps/api/test/http/errors.test.ts`.

## Permissions (decision 0010)

Roles, custom roles, plugin roles, groups, member runs and API tokens are in `../features/team/README.md`; field rules
and entry limits as the entries apply them in `../features/entries/README.md`; account roles in
`../features/accounts/README.md`. What the kernel itself holds:

- **Principals and roles (points 1 and 12).** `shade/kernel/actor.ts`: `TeamRole` (`admin`, `editor`, `ai`, the
  database enum `role`) and `Role`, which adds `plugin`, `system` and `program`, roles no team account can have (the
  team's schemas take `TeamRole`); `pluginActor` (`plugin:<name>`), `systemActor` and `programActor`. The ceilings'
  holders are `Holder` in `permissions.ts`: `admin`, `member`, `ai`, `token`, `plugin`, `program`, `system`.
- **The principal of a context (point 1; decision 0019 point 8.3).** `kernel/context.ts` records who acts when it makes
  a context: `bindPrincipal(ctx, actor)` once per request (the API's auth middleware, the plugin dispatcher, a socket),
  `forPlugin`, `asPlugin`, `systemContext`, `rootContext`, `pluginReaderContext`, and `actingAs` for a member's run
  and a preview link's maker. `principalOf(ctx)` gives it (`{ actor, holders, surfaces }`, frozen), found along the
  prototypes like `pluginOfContext`, so `withDb` and transactions keep it; a property set on a context made over it is
  not it, a copy has none (null, as for a context a test or script makes by hand: `principalActorOf` then falls back to
  `ctx.actor`). `ctx.actor` on a recorded context is the frozen actor and can't be assigned. `openStep(ctx)` makes the
  context of one request or job step (the API's `requestContext`, a socket message, each queued job's try), and a
  `stepCache` keeps what is read once there: a plugin's capability state (`features/plugin-manager`) and a member's
  groups (`memberGroupsOf`). `closeStep` ends it once the request is answered (`closeRequestSteps`) or the try is done,
  so a context kept past that (a timer, a body still streaming) reads every time. Inside a transaction nothing kept is
  used or kept; a write that changes it forgets it in its step. A process, an open socket, a schedule run (a
  transaction) and a context made by hand read every time.
- **Who declares what (decision 0019 point 1.3).** The kernel keeps the mechanism and names no module's action. Each
  module declares its own permissions in a browser-safe `shared/permissions.ts` of one of its parts
  (`defineModulePermissions(module, { namespaces, actions, grants, system, shared, steps, tokenOnly })`,
  `kernel/module.ts`),
  in the shape of a plugin's manifest part `permissions`: the team's in `features/team/shared/permissions.ts`, the
  delivery's (`rebuild.*`, `build.report`) in `features/content-delivery/shared/permissions.ts`, and so on.
  `shade/exports/permissions.ts` gathers them (`MODULE_PERMISSIONS`, `@shadestack/core/module-permissions`), and
  `registerModulePermissions` registers them at start before any plugin (`exports/register-modules.ts`; the admin in
  `plugin-permissions.ts`); `decide`, `registerActions` and `reservedNames` throw until it has
  (`assertModulesDeclared`), so a start that skips them fails loudly. A module's `shared` gates (`settings.read` and
  `settings.update`, `content.read`, `private.read`, `errors.read` and `errors.manage`) are the actions any module may
  check; every other action is checked by its own module or one that needs it (the architecture test). A namespace has one
  declarer (`declaredNamespaces`), and a plugin may not take one as its name (`reservedNames`). The kernel's own
  action is `modules.manage` (`KERNEL_ACTIONS`). The architecture test holds the declarations to their modules and
  namespaces and keeps module action names out of the kernel, a collection's (`collections.…`) too
  (`scripts/architecture/permissions.ts`).
- **Actions registered as they come.** A module whose actions follow its data registers them with
  `registerModuleActions(module, actions, grants)`, each named as its declaration's `registers` pattern says, with its
  classes, and on its own say a `system` grant and a **lift** (`ActionLift`: one class that does not hold over one token
  surface). Content registers every collection's this way (`registerCollectionActions`,
  `features/entries/shared/permissions.ts`); `unregisterActions` forgets them with their lift and system grant. A
  plugin's `registerActions` refuses a lift, so no plugin lifts a class for itself.
- **Classes and ceilings (point 4).** `ACTION_CLASSES` (`kernel/actions.ts`) and each declaration's `actions`: every
  core action with its classes, so a new core action fails to compile until they are decided (`CoreAction` is the
  union of the declarations' keys); the actions of class `admin`
  are what a custom role may never hold (point 13), those of class `in-person` what no token holds (point 14).
  `classesOf` reads only what was registered. A collection's classes are content's: its verb's (publish and delete
  are `never-ai`) and its definition's `classes`, registered with it; for a collection whose definition says
  `aiDeletes`, content declares its delete with the lift `{ class: 'never-ai', surface: 'mcp' }`, so `decide` lets the
  AI member's MCP token hold it, and entries' `can()` asks for a context core made for the owning plugin (decision 0010
  point 4). A plugin's classes come from `permissions.actions` (`{ '<action>': [<classes>] }`), refused at load
  without them. `CEILINGS`
  (`kernel/permissions.ts`) is the table of what each holder may never hold; a token is checked as itself and as its
  member's role.
- **Steps (point 4).** Each declaration's `steps` (`isStep`, `listSteps`): the team's `team.sign-in` (never the AI)
  and `team.sign-in.without-provider` (admins), the content's `content.preview.make` (a person signed in, never the AI
  or a token), the AI's `ai.changes.revert` and the media's `media.edit` (never the AI). Not registered actions: no role, token or `uses` grants them.
- **One decision (point 7).** `decide(actor, action, target?)` in `kernel/permissions.ts` answers `allowed` or a
  `Refusal`, checked in order: `switched-off`, `ceiling`, `not-granted`, `condition`. `switched-off` asks the
  action's owner (`ownerOf`, an `ActionOwner`), recorded as it registers: the kernel (never off), the module that
  declares it or registers it as it comes (off or paused, `moduleState`, `kernel/module-switch.ts`), or the plugin
  that declares it (off, `isPluginOn`, `kernel/plugins/switch.ts`); content registers a plugin's collections' actions
  as that plugin's (`ModuleAction.plugin`). `unregisterActions` and `resetPermissions` forget the owners with the
  actions. An action's name never says its owner: `pluginOf` reads only data sources' names and collection slugs, and
  a slug from the declaring plugin the content model recorded (`setCollectionOwners`) before any name rule, so a
  collection's data source and paths are hidden exactly when its actions are refused.
  `can`, `assertCan` and `canOnEntry` (the entry as target) wrap it; `assertSignedIn` and `assertInPerson` refuse the
  system and tokens. Maintenance is the request's check before any service (`allowTeamMember`,
  `../features/settings/README.md`). The refusal's reason reaches the audit (`refusal.permission`) and the Roles
  screen's `explainPermission`.
- **Tokens (point 5).** `TOKEN_PRESETS` (surfaces and own set per kind; what only one kind holds, a build token's
  `build.report`, is the declaring module's `tokenOnly`) in `permissions.ts`; a data token's own set is content's
  (`dataTokenActions(grants)`, and `isDataTokenCollection`: no collection that is `linkable`, the site's pages).
- **Conditions (points 2, 8, 18 and 19).** The kernel keeps `Grant` with its condition kinds (`fields`, `entries`,
  `roles`), `conditionOf(actor, action)` (the grant of the actor's custom role), `entriesConditionOf`,
  `withinEntryLimit`, `canOnEntry` and `givableRolesOf` (the `roles` condition of `team.roles.give`). What a condition
  means for an action is its module's: content's `fieldRulesOf`, `entryLimitOf`, `fieldRuleProblem` and
  `entryLimitProblem` (`features/entries/shared/permissions.ts`), the team's `roleView` and `roleGrants` for the Roles
  screen (`features/team/shared/roles.ts`); the SDK's `conditionsOf(ctx, action)` (`plugin-sdk/server.ts`,
  experimental) returns the `entries` condition as a filter for a plugin's own tables.
- **The system (point 16).** Each declaration's `system` (`systemActions()`: `content.read`, `media.read`,
  `settings.read`, `settings.update`, `errors.read`, `plugins.read`, `plugins.manage`, `email.send`) and reading every
  collection, which content registers as `system` with each collection's `read`; never writing one. `systemContext(ctx, name, via)` (`kernel/context.ts`) builds it from the context it is given, audited as
  `system: <name>` (`system: content-delivery.build-hooks.sweep`, `system: retention`); over a plugin's context it is
  no plugin's (`pluginOfContext` answers null). Where there is no context to start from (a process's thread, the
  rebuild trigger without one), `rootContext(db, name, ports)` builds it with the kernel's logger and tracer, and
  `pluginReaderContext` makes a plugin's reader context.
  `scripts/architecture/contexts.ts` enforces that outside the kernel no context or object is given an actor from the
  kernel's actor makers, an `actor` through a context descriptor, an assignment to `actor`, or a copy of a context (or an object
  with `db`) carrying any `actor` but `null`, with no exceptions. A new background job adds what it needs to its module's
  `system` grants in the same change.
- **MCP's ceiling (point 15).** `isMcpForbidden` (`../features/ai/README.md`) reads `CEILINGS.ai`.

## Redis behind the ports (decision 0007 points 2, 3 and 6)

- **The server.** `REDIS_URL`, read only in `apps/api/src/config.ts`; the API refuses to start when it is missing, has
  no password or does not answer. The compose files and the deploy template ship Valkey (BSD-licensed, the Linux
  Foundation's fork of Redis 7.2; the `redis` service) with a password, `--maxmemory-policy noeviction` (a full Redis
  refuses writes instead of dropping a lease) and no persistence (`--appendonly no --save ""`), on the instance's
  network only, no port published. The development and test compose files have it too, and the test suites a Redis for
  the tests that need one. "Redis" names the role in code, settings and docs.
- **Ports and drivers.** The kernel declares the ports as interfaces only (`shade/kernel/ports.ts`); the modules
  that provide capabilities use them; the client (`ioredis`, a dependency of `apps/api` alone) and the drivers live in
  `apps/api/src/redis/` (`driver.ts`, `leases.ts`, `queue.ts`, `messages.ts`, `counters.ts`, `cache.ts`,
  `breakers.ts`, the Lua scripts in `scripts.ts`, key names in `keys.ts`). The memory ports
  (`shade/kernel/coordination/memory.ts`) and the Redis drivers pass one contract (`shade/kernel/coordination/contract.ts`).
  `eslint.config.mjs` refuses `ioredis` everywhere but the API's drivers. The plugin SDK offers what is built on the
  ports (leases, the queue, messages, counters, kv), never Redis itself.
- **Leases** (`shade/kernel/coordination/leases.ts`). Schedules run on the worker container role through the
  `Scheduler` (`kernel/schedules/scheduler.ts`): each due time is taken once across workers (`once`, SET NX PX, a key of
  its own beside the leases), then the run holds the schedule's lease, renewed while it goes on and checked before its
  transaction commits. `croner` only works out when a cron schedule is next due (decision 0013 point 13). The rebuild
  lease (`kernel/rebuild-lease.ts`, `rebuild:content-delivery`) keeps the deliveries that ask for a rebuild to one
  worker's trigger (`keepRebuildLease`, `buildsHere`; the queues' `claimsHere`).
- **Messages** (`shade/kernel/coordination/follow.ts`). A service calls `announce` after its transaction commits, without
  waiting. The channels are `ShadeChannels` in `kernel/ports.ts`: `plugins` (a switch, a removed server package, an
  optional capability), `features`, `maintenance`, `breakers`, `sandbox` (an untrusted plugin installed, updated or
  removed), `roles`, `site` (the Site URL, the site's time zone, which plugins' cron schedules without one of their own
  run in, the frontends, a plugin's settings, which may hold a framed address), `restart` and `queue`; a feature adds
  its own by extending `ShadeChannels` where it lives. Live updates use the `realtime:`, `socket:` and `team:` topics.
  Each container follows them (`follow`; the API's `Runtime.follow()` and `followRestartRequests` in
  `apps/api/src/bootstrap/restart.ts`, where the row of a restart request is the request): it re-reads at once on a
  message, at once on `onReconnect`, and every `SAFETY_REREAD_MS` (60 seconds); re-reads never run twice at once. The
  untrusted plugins' switch and versions are compared every `UNTRUSTED_SWITCH_REREAD_MS` (5 seconds).
- **Cache port.** Besides the plugins' cache (`features/cache`): the worker's heartbeat, the tickets of signing in again,
  the last run of each schedule for the plugins' health and when an email event was last seen. The OpenAPI document is
  still built once per process.
- **Before Redis, and the move.** Until 20 October 2026 the processes polled Postgres (the plugin switch, custom roles
  and the untrusted plugins' version every 5 seconds, the Site URL and frame origins at most every 10, restart requests
  every 5), schedules ran on the `admin` container role under `pg_try_advisory_xact_lock` per schedule name, and rate
  limits were fixed-window counters in `rate_limits`, dropped in migration `0014_protection_rate_limits_to_redis` with
  its purge. Switching plugins keeps its Postgres advisory lock, `shade:plugins`
  (`features/plugin-manager/server/capabilities.ts`).
- **Tests.** The contract on the memory ports (`shade/test/kernel/coordination/leases.test.ts`) and on Valkey
  (`apps/api/test/redis/driver.test.ts`); `shade/test/kernel/coordination/follow.test.ts`,
  `apps/api/test/bootstrap/runtime.messages.test.ts`, `apps/api/test/bootstrap/restart.test.ts`,
  `shade/test/kernel/schedules/scheduler.test.ts`, `test/scripts/redis-imports.test.ts` and
  `test/scripts/deploy-template.test.ts`.

## The database's roles (decision 0007 point 9)

- `db/roles.ts`: `DATABASE_ROLES` (`shade` the owner, `shade_app` the running role, `shade_backup` the backup role),
  `databaseRolesSql` (the roles, the database and the owner's default privileges, as the deployment templates' init
  scripts, development's `docker-compose.yml` and the flake run them once as the server's superuser) and
  `defaultPrivilegesSql` (every table, sequence and schema the owner makes later is the running role's to read and
  write and the backup role's to read: a new migration's or a plugin's needs no grant of its own).
- `runningRoleProblems` and `assertRunningRole`: the API's start (`apps/api/src/bootstrap/start.ts`) refuses a
  `DATABASE_URL` role that is a superuser, bypasses row-level security, or owns a table, a schema or the database, and
  one that is a member of such a role (`pg_has_role(..., 'MEMBER')`: it could act as it); the doctor's `database-role`
  check reports the same.
- The running role reads drizzle's migration history and writes none of it: the row-level security step below gives
  the history tables row-level security with one read policy, `shade_read`.
- Who holds which address: `DATABASE_URL` every container role; `DATABASE_OWNER_URL` the admin and `all` roles (core's
  and plugins' migrations, the backup before them; `Runtime.ownerDb`) and the console's `migrate` and `restore`;
  `DATABASE_BACKUP_URL` the worker and `all` (`pg_dump`, the backup's snapshot; `Runtime.backupDb`). The config empties
  the other two on a role that may not hold them (`withoutDatabaseRolesOthersHold`, `apps/api/src/instance-secrets.ts`).
  `OWNER_USERS` in `scripts/architecture/map.ts` lists the files that may use the owner's address; the architecture test
  holds it, and the list only shrinks.
- Tests run as `shade_app` too: `db/testing.ts` makes the roles once on the test server, sets the default privileges in
  each template, and gives `TestDatabase.db` the running role and `TestDatabase.owner` the server's user, for the
  migrations and DDL a test needs. Tests: `shade/test/kernel/db/roles.test.ts`, `test/scripts/deploy-template.test.ts`,
  `apps/api/test/console/restore-drill.test.ts`.

## The scoped database handle (decision 0019 point 8.1)

- `data/scoped.ts`: `scopedDb(db, { owner, tenant })` gives a drizzle handle whose every statement runs in a transaction
  that names its owner and tenant on the connection (`set_config('shade.owner' | 'shade.tenant', …, true)`, local to
  the transaction). A statement on its own goes with the settings as one batch (one implicit transaction, one round
  trip); inside a transaction the settings go once, with `BEGIN` and the first statement, and again only when another
  owner's handle runs on it or a savepoint that set them rolls back. `inTransaction` on a context no one scoped (a
  request's) opens its transaction the same way (`unscopedTransaction`): the context's own handle on it names no owner,
  so its statements see no row, whichever module's ran before. The isolation level and access mode go into `BEGIN`; a nested
  transaction keeps its outer one's (it refuses an isolation level of its own, and a read-only one stays read-only). The
  owner is `kernel` or a module's name (`plugin:<name>` for a plugin); the tenant is `main`, the only one today, and any
  other is refused. Drizzle's relational queries (`db.query.<table>`, on a database made with a schema) run through the
  same session, so they carry the owner too, in a transaction and out of one. `$client` throws, so code that means well cannot reach the pool by mistake; this guards against
  bugs, not hostile code: `Object.getPrototypeOf` on the handle still reaches the raw database, as anything in the API's
  process can (decision 0011 point 1). `scopeOf` and `isReadOnlyTransaction` read a handle.
- `context.ts`: `systemContext` and `rootContext` (and so the queue's, the schedules', the processes' and the console's
  contexts) carry the kernel's handle; `forPlugin` and `asPlugin` scope theirs to `plugin:<name>`, traced as before;
  `withDb` keeps the scope of the context it replaces. A principal records its tenant beside its actor. A request's own
  context (`baseContext` in the API: the admin's routes and the public routes outside the content API) still carries
  the unscoped handle, which no module uses as it is: every module reaches the database through its `db(ctx)`
  accessor, scoped to its name, and a statement sent on the unscoped handle itself sees and writes nothing under
  row-level security.
  `inReadOnlyTransaction(ctx, work)` runs a whole request in one read-only transaction: the API's content routes use it
  (`apps/api/src/routes/content.ts`, all but the two that write: `/site`, which logs a new consent configuration, and
  `/data/:name`, whose plugin sources may), so `BEGIN`, the settings and the first statement leave together and the
  settings are sent once per request. Its `COMMIT` is not waited for, unless a statement in it failed: a handler that
  caught a database error then answers with an error, since the commit answers `ROLLBACK`. Such a request holds one
  pool connection from its first statement to the end of its handler, so a handler that waits on something slow (an
  outside call, a lock) keeps that connection from others.
- `data/module-data.ts`: `moduleData(name).db(ctx)` is a module's handle, scoped to its name. Each part that reaches
  the database has its accessor in `server/data.ts` (`export const { db } = moduleData('<its module>')`), and its front
  door's functions take the caller's context (`DataContext`, `{ db }` at least), never a handle: callers pass `ctx`, or
  `withDb(ctx, tx)` (or `{ db: tx }` where there is no context) inside a transaction. The plugin SDK keeps its
  handle-first signatures and wraps the handle into a context (`plugin-sdk/handle-first.ts`).
- A callback one part registers for another to call with that part's handle runs as its registrant, never as the
  caller: a module wraps it in its accessor's `own(callback)` (`export const { db, own } = moduleData('<its module>')`),
  the kernel in `kernelData.own`, and the part that takes a plugin's callback wraps it in `pluginCallback(plugin,
  callback)` (or scopes the handle with `pluginDb(db, plugin)`, `kernel/context.ts`), so it runs as `plugin:<name>`.
- Nothing outside the kernel reaches the pool or the settings: `scripts/architecture/scoped.ts` refuses the driver,
  `kernel/db/client.ts`, `createDb` and `.$client` outside the files `RAW_CLIENT_USERS` (`scripts/architecture/map.ts`)
  lists (the API's start and probes, the console, the process thread; the list only shrinks), a role named in any
  string or template, and `sql.raw` given anything but a literal; `shade.owner` and `shade.tenant` are named nowhere but
  `data/scoped.ts`, the kernel included (`scripts/architecture/README.md` has the rule and its known gaps). Tests are
  exempt.
- Tests: `shade/test/kernel/data/scoped.test.ts` (the settings on the connection, rollbacks and savepoints, the
  isolation level and access mode, refusals, no connection left idle in a transaction after a failed, cancelled or
  killed statement), `shade/test/kernel/context.test.ts`, `shade/test/features/settings/server/settings.test.ts` and
  the rule's canaries in `test/scripts/architecture/architecture.test.ts`.

## Row-level security (decision 0019 points 8.2 and 12)

- Every table has row-level security and policies that pass a statement only when the scoped handle runs it as the
  table's owner in the one tenant: `current_setting('shade.owner', true)` one of the owners allowed and
  `current_setting('shade.tenant', true) = 'main'`, in one sub-select per policy so Postgres evaluates it once per
  statement (`scopeCheckSql`, `data/scoped.ts`). A statement run without the handle, or for another tenant, sees no
  rows and writes none; deny by default.
- Owners: a table's owner is the module whose part lists it in its `feature.ts` (`tables`), `kernel` for the kernel's
  own and `plugin:<name>` for a plugin's (`db.tables`, `db.collectionTables`). A part opens one of its tables to another
  owner only by declaring it (`policies: [{ table, to, verbs, why }]`, `feature.ts`), and leaves one open to every owner
  for reading only with `unguarded: [{ table, why }]` (its writes stay its own), which only the search index does (its policy made search more than four times
  slower; the search service checks owner and tenant itself), held by `UNGUARDED_TABLES` in
  `scripts/architecture/map.ts`, a list that only shrinks. The kernel opens a plugin's tables to `plugins` (select and
  delete: the uninstall's backup, the export, the clean-up), its collection tables to `content`, an account scope or
  profile table, or one whose rows go with an organisation (counted before one is deleted), to `accounts`, and the
  tables its `keptVersions` names to `content` for select; `contacts` goes to each plugin whose tables refer to it, for
  select (`plugins/row-tables.ts`).
- Narrow views (`upgrades/narrow-views.ts`): the SDK's `ownedBy(column, { email })` and `ownedByOrganisation` read
  `accounts_for_plugins` (`id`, `email`) and `organisation_members_for_plugins` (`organisation_id`, `account_id`)
  instead of the tables. The row-security step makes them anew as the owner, who owns the tables and so sees their rows
  past the policies, with `security_barrier`, filtered on the statement's owner being a plugin whose tables refer to
  accounts or organisations (`pluginViewReaders`); every other owner gets no rows, and every privilege but select is
  taken back so only the owner writes through them. Plugins get no policy on `accounts` or `organisation_members`. A
  column grant can't do this: every owner runs as the one running role. A third, `entry_trash_for_plugins`
  (`collection`, `entry_id`), shows the trash to a plugin with collections, for the SDK's `notInTrash` in its read of its
  own collection's tables. The doctor's `row-security` check reports a
  missing view, one without its barrier, one showing another column or one another role may write
  (`narrowViewProblems`).
- `upgrades/row-security.ts`: `applyRowSecurity(owner, tables, viewReaders)` runs as the owner in one transaction after core's and
  plugins' migrations (the admin's start with `MIGRATE_ON_START`, the console's `migrate`, installing or updating a
  plugin): it switches row-level security on for every table of the schema, drops SHADE's policies and writes them again
  from the declarations, so it is idempotent and never in the migration history. A table no declaration names keeps
  row-level security and no policy: shut to the running role. `exports/row-security.ts` gathers core's tables from every
  part's `feature.ts` (`coreRowTables`), and `registeredCoreTables` holds them for the loader.
- `assertRowSecurity`: every container's start (`apps/api/src/bootstrap/start.ts`) refuses a guarded table without
  row-level security, naming it; the doctor's `row-security` check reports the same (`rowSecurityProblems`).
- It guards against a bug in a module, not hostile code: anything in the API's process, a trusted plugin included, could
  set another owner itself (decision 0011 point 1). The backup role bypasses it, since `pg_dump` must read every row;
  foreign keys' cascades run as the table's owner role, so erasing an account still removes a plugin's rows that point
  at it.
- Tests: `shade/test/kernel/upgrades/row-security.test.ts` (the row-level decision table against the committed
  `row-security.snapshot.json`: a change that moves it changes who may touch which table; an unscoped statement and
  another tenant; openings per verb; cascades; declarations that contradict themselves) and
  `shade/test/kernel/data/kernel-owner.test.ts`.

## The console's doctor (decision 0007 point 13)

- `node console/doctor.mjs [--json]` (`apps/api/src/console/doctor.ts`), run in each container whose environment is to
  be checked. It reads only (selects, a ping). Its checks, each `ok`, `warning` or `failed` with its reason, include
  `database-role` (the running role, refused as the start refuses it: decision 0007 point 9), `env` (the
  API's own start check, `readConfig` in `config.ts`, which `loadConfig` also uses), `url-passwords` (the password in
  every `*_URL` the API reads is URL-safe or percent-encoded; it names the variable, never the value), `redis` (a ping
  within 3 seconds), `sealed-values` (up to 20 rows of each store sealed with the vault, opened with `APP_SECRET` and
  then with `APP_SECRET_PREVIOUS`, counted as opened of tried; the database's reach is part of it; two-factor secrets
  and plugins' own tables are not tried) and `backup-key` (`SHADE_BACKUP_KEY` usable when backups are on, a failure
  without it, a warning while backups are off) and `row-security` (a table of the schema with row-level security
  off, as the start refuses it). A missing `APP_SECRET_PREVIOUS` is fine. Exit code 1 when a check
  failed, else 0; `--json` prints `{ ok, checks: [{ name, status, message }] }`. Every message passes a filter that
  hides the secret variables' values and the URLs' passwords.
- Tests: `apps/api/test/console/doctor.test.ts`, `doctor.database.test.ts` and `doctor.sealed.test.ts`.

## Logs, traces and metrics (decision 0018 point 11)

- **The request id (11.1).** It lives in the request's async context (`AsyncLocalStorage`, `kernel/log-context.ts`:
  `runWithRequestId`, `currentRequestId`) and on the `ServiceContext` as `requestId`. The API's first middleware
  (`apps/api/src/http/middleware/request-log.ts`) sets `c.var.requestId` and `X-Request-Id` and runs the request in the
  id. A queued job stores it (`queue_outbox.caused_by`, `causedBy` in the payload) and its handler and `giveUp` run under
  it; hooks and thread tasks get it; an outgoing webhook sends it as `X-Request-Id`; the error log's server-side samples
  carry it. A schedule run and a process start an id of their own. An incoming `X-Request-Id` is kept only with
  `SHADE_TRUST_PROXY_IDS=true` and when it is 1 to 64 letters, digits, `-` and `_`; otherwise a new one is made.
- **Structured logs (11.2).** `kernel/log.ts`: `log.debug|info|warn|error` and `loggerFor(plugin)`. One JSON object per
  line: `time`, `level`, `msg`, `role`, `version`, `requestId`, `plugin`, then the fields, and `traceId` and `spanId`
  while a span is active; `debug` and `info` on stdout, `warn` and `error` on stderr. The writer is a port
  (`configureLog`), so tests read it. The request line has `method`, `route` (the pattern, `unmatched` for a catch-all),
  `status` and `durationMs`. `SHADE_LOG_FORMAT=text` writes readable lines for development. The logger replaced
  `hono/logger` and the prefixed `console.*` calls in `apps/api/src` and core's server code; CLI scripts and the refusal
  of an invalid environment keep their human output. Trusted plugins get `ctx.log` (`PluginLogger`). With an exporter
  set, each line also goes as an OTLP log record with its trace ids. An untrusted plugin's sandbox output is logged under
  its name.
- **Traces (11.3).** `kernel/trace.ts` (`span`, `currentTraceId`, `currentTraceParent`, `parseTraceParent`,
  `traceFor`); without a driver a span is only the work. With `OTEL_EXPORTER_OTLP_ENDPOINT` (and
  `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_SERVICE_NAME`), `apps/api/src/telemetry/start.ts` loads `telemetry/otel.ts` by a
  dynamic import and sends spans and logs over OTLP/HTTP; nothing in the kernel or the admin's import graph imports
  OpenTelemetry. Spans: each request (route pattern, status), each database transaction (`db.transaction`, never SQL or
  values; Drizzle's tracing stays off), each queued job and giving up, each schedule run, each process start, restart
  and stop, each hook run, each thread task, each call through `kernel/outbound.ts` (host and status only), and for
  plugins every call through `ctx` (`ctx.fetch`, each `ctx.db` query by kind, `ctx.kv`, `ctx.queue enqueue`) with
  `plugin` set. Trusted plugins get `ctx.trace` (`PluginTrace`): names and attributes scrubbed, at most 20 attributes.
  A queued job's span is a trace of its own linked to the request that queued it (`queue_outbox.trace_parent`). An
  incoming `traceparent` is continued only under `SHADE_TRUST_PROXY_IDS` and when valid. A span records an error's class
  only.
- **Metrics (11.4).** `GET /metrics` in the Prometheus text format 0.0.4 (`apps/api/src/metrics/server.ts`) on
  `SHADE_METRICS_PORT` (off when empty; the deploy template never publishes it), behind `SHADE_METRICS_TOKEN` (at least
  32 characters, required with the port) compared in constant time; 404 for any other path, 405 for another method.
  Every container role serves it about itself, labelled with its `role`. The registry is `kernel/metrics.ts` (no
  dependency): every label declares its values (a list, a live set, the installed plugins, or a length cap for route
  patterns), and any other value counts as `other`. Scrape-time collectors run in parallel with 2 seconds each, and
  `shade_collector_up` says which answered. Measured: requests by method, route pattern and status with durations;
  queued jobs done, retried, postponed and given up; schedule runs `ok`, `waited` or `failed`; thread tasks by outcome
  and duration; the breakers; the backups; the database and Redis up; process memory; the event loop's delay; processes
  by state; and on `worker` and `all` only, queue depth, waiting jobs and the oldest job's age per queue, error groups
  opened in the last hour and plugin health. The database pool's connections are not measured (postgres.js keeps none to
  read). Job and schedule counters are per container and start over at a restart.
- **The error-reporting port (11.5).** `ErrorReporter` (`ctx.errorReporter`, `kernel/ports.ts`): after an error is
  stored, its scrubbed fields (`ReportedError`: the group's id, source, plugin, name, message, stack, request id,
  version, `server` or `browser`, the occurrence; no path, method, scope or counts) go to `SHADE_ERROR_REPORTING_DSN`
  (`https://<key>@<host>/<project>`, http only for localhost; a bad one is refused at start without printing it), with
  `SHADE_ERROR_REPORTING_ENVIRONMENT`. The sender (`apps/api/src/error-reporting/sentry.ts`) posts a Sentry envelope
  with `fetch`: no user, request, server name or breadcrumbs; redirects refused; at most ten sends in flight. Site
  errors go only with `SHADE_ERROR_REPORTING_SITE=true`. The order with the forwarding plugin is
  `features/errors/server/forwarding.ts` (its README): a 5-second limit for the plugin, `ERROR_SEND_TIMEOUT_MS`
  (5 seconds) for the port, a failing send a warning at most once a minute, never recorded. The official plugin
  `shade-plugin-error-forwarding` (capability `network` only) has a default and an optional second server (an address
  setting and a secret DSN each), an environment name, browser errors kept in the instance by default, extra scrubbing,
  per rule a sample rate and fields to drop, and up to 20 ordered rules by source and plugin; it answers `declined` for
  "don't forward", a missing DSN or a browser error left to the port, `kept` for one kept in or sampled out, and throws
  on a non-2xx answer.
- **Privacy (11.6).** `kernel/scrub.ts` (`scrub(text, max, { strict: true })` also hides IBANs, UUIDs and long numbers, keeping dates; error forwarding uses it, and the SDK exports it) runs over every message and every text in a log line's fields; a field named
  like a body, headers, a cookie, a token, a secret, a password, an email address, an IP address, an address, a query,
  a session or a user is written `[redacted]` (`isPrivateField`); depth, list length and text length are capped; a line
  that can't be written is dropped. Plugins' log lines and span attributes pass the same rules. The settings that send
  something out are read in `apps/api/src/config.ts` only.
- **Not in the admin (11.7).** The docs (`content/2.run/7.logs.md`) give the settings, a Prometheus scrape config and a
  GlitchTip setup. The deploy template carries the metrics port as a comment only; `SHADE_LOG_FORMAT`,
  `SHADE_TRUST_PROXY_IDS`, the `OTEL_*` and error-reporting settings are in `.env.example` and the docs.

## Circuit breakers (decision 0018 point 13)

- **The calls out it wraps (13.1).** `kernel/breaker.ts` (`throughBreaker`), around the call, not the caller:
  `guardedFetch` (`kernel/outbound.ts`, 10 seconds and 5 MB per call, every hop checked; so `pluginFetch`, the sandbox's
  egress, webhooks, queued with 5 retries from 1 minute, and build hooks, never retried), the payment provider (Mollie,
  10 seconds, inside the checkout's request), the email drivers (Brevo, 15 seconds; SMTP, 10 to connect and 20 on the
  socket; a failed first send is queued, 4 retries from 1 minute), the S3 client for media and backups (30 seconds per
  attempt, 3 attempts, which count as one failure) and the `ErrorReporter` port. The rules and the in-memory breakers
  are `kernel/coordination/breakers.ts`; `OutboundFailure` and `OutboundRefusal` are in `kernel/outbound-errors.ts`.
  The outbound rate limit (`kernel/outbound-limit.ts`, decision 0011 point 13) is checked before the breaker, which never
  sees a throttled call.
- **Keys (13.3).** `<owner>:<host>[:port]`; the owner is `payments`, `email`, `media`, `backups`, `webhooks`,
  `content-delivery`, `errors` or `plugin:<name>`. A plugin has at most 50 keys; past that its least used key is dropped.
  `guardedFetch` requires an `owner`; a call that follows redirects counts for the first host.
- **Failures (13.4).** An answer over 5 MB is an answer; a call the caller stopped and an open breaker's own refusal
  are not counted. SMTP is judged by `judgeSmtp` (`features/email`): no connection, a time-out or a 421 is a failure.
- **States (13.5).** A fixed 60-second window from its first call; open for `min(30 s × 2^(n−1), 5 min)` plus up to 20%
  jitter, n the opens in this stretch, or a 429's `Retry-After` (seconds or a date) when longer, up to 5 minutes. The
  probe holds a lease for the call's own timeout (10 seconds for `guardedFetch` and Mollie, 15 for Brevo, 30 for SMTP,
  three times 30 for S3). Only the probe's failure opens it again; a call that left before it opened and fails late
  changes nothing. The stretch's start (`since`) stays through reopenings.
- **Redis (13.6).** A `Breakers` port beside `Counters` and `Leases`, with a Redis driver
  (`apps/api/src/redis/breakers.ts`, two Lua scripts, the numbers passed in from the kernel) and an in-memory one, held
  to one contract (`kernel/coordination/contract.ts`), set once at start (`useBreakers`, in `bootstrap/start.ts` and each
  plugin process's thread). A container refuses on its own only for a breaker it has seen open, until that time. A
  closed breaker is kept with its window, an open one 15 minutes past its time. Without Redis, a warning at most once a
  minute.
- **Answers (13.7).** "SHADE stopped calling api.mollie.com after repeated failures; it tries again at 14:32 UTC" (UTC:
  the server does not know the reader's time zone); the key `common.errors.outsideServiceOpen`, or the service's own
  (`payments.errors.unavailable`), decision 0003 point 19. A first email send is queued as before; a build hook fails
  the rebuild at once.
- **Waiting (13.8).** `WorkQueue.postpone` keeps the attempt and sets `postponedSince` the first time; nothing goes to
  the error log, a webhook or form delivery row goes back to `queued`, a queued email's log entry keeps its attempts,
  and `giveUp` does not run. After 24 hours of postponing, tries count again. `runQueuedJobs` (tests and the console)
  never gives up a job for an open breaker. A form submission an admin sends again by hand is not queued work: there an
  open breaker is a failed try.
- **The admin (13.10).** `features/health` (its README): the card, `GET /api/outside-services`,
  `POST /api/outside-services/retry`, `breakers.reset`, the `breakers` channel and `forgetOpenBreakers`.
- **The alert (13.11).** `OUTSIDE_SERVICE_ALERT_MS` in `features/errors/server/alerts.ts`: a breaker whose tenth minute
  of one stretch falls in the check's window, with who calls, the host, the minutes and the last failure.
- **Metrics (13.12).** `shade_breaker_state{owner,host}` (0 closed, 1 half-open, 2 open, as this container last saw it),
  `shade_breaker_opens_total{owner,host}` and `shade_breaker_refused_total{owner,host}`; `owner` at most 64 values,
  `host` the first 50 hosts, then `other`. The `outbound` span is marked `breaker: open` when refused.
- **Plugins (13.13).** `OutboundFailureReason` has `open`; an untrusted plugin's `fetch` answers 503 with `Retry-After`
  and `{ error: { code: 'UNAVAILABLE', reason: 'open', retryAt } }`. A plugin's open breakers show on its health card
  and never change its badge.

## Long-lived connections of a process (decision 0014 point 13)

- **The declaration (13.1).** The `streams` option of the `network` capability: its type in
  `kernel/plugins/capabilities/types.ts`, defined in `features/plugin-manager/server/capability-definitions.ts`, schema
  `NetworkParamsSchema`, each entry a `StreamPattern` (`features/plugin-manager/shared/capabilities.ts`): `network: { streams: ['wss://stream.example.com',
  'https://events.example.com', 'https://*.example.org'] }`.
- **Opening one (13.2).** `ctx.connections.open(url, options)`. `Connections` is a port on `ServiceContext`
  (`kernel/ports.ts`), set only on the context a process's thread makes for the plugin (`withProcessConnections`,
  `features/plugin-manager/server/connections.ts`). `open` is async and resolves as the first attempt starts; a refusal
  (FORBIDDEN in `connectionRefusal`'s words, counted in `plugin_refusals` as `capability.network`) throws there. Options:
  `headers`, `protocols`, and the handlers `open`, `message`, `closed` and `failed`. The connection has `send` (WebSocket
  only; false when not open) and `close()`.
  - The address rules: `kernel/connections.ts` calls `checkedAddress` and `nodeSend` of `kernel/outbound.ts`, after the
    plugin manager's verdict (`connectionVerdict`: declared host and protocol, default port).
  - The WebSocket client is `ws`, imported in `apps/api` only (`apps/api/src/threads/websocket-client.ts`); the kernel
    declares the port `WebSocketConnector` and the process thread passes the API's implementation to
    `withProcessConnections`. It hands `ws` a TLS socket to the checked address (`createConnection`: no lookup of its
    own), with `followRedirects: false`, `maxPayload` 1 MB and no compression.
  - A stream is a `GET` read as it comes (`accept-encoding: identity`, status 200). The plugin's headers never include
    `Host`, `Upgrade`, `Connection` or `Sec-WebSocket-*`. Without the port (the SDK's `runProcessOnce`) only streams open.
- **Limits (13.3).** For a WebSocket the hold of a megabyte behind reaches the socket's `pause`; 10 seconds behind
  closes it as `too-slow`, 2 minutes without data as `idle`, each with a `closed` event. The count of 8 is shared by the
  threads of a plugin's processes on one worker: a `SharedArrayBuffer` with a slot per thread and the total after them,
  raised by compare and swap only while below 8; the thread factory (`apps/api/src/threads/thread-factory.ts`) frees an
  ended thread's slot (`freeConnectionSlot`).
- **A standard socket (13.6).** `pluginSocket(ctx, url, options)` (`features/plugin-manager/server/plugin-socket.ts`, the SDK's
  server entry) opens a connection with `reconnect: false` and wraps it in a `PluginWebSocket`, an `EventTarget` in the
  standard WebSocket's shape: `readyState`, `send`, `close(code)`, `binaryType` (`blob` by default, `arraybuffer`),
  `onopen`, `onmessage`, `onerror`, `onclose`. A connection that is not to reconnect ends for good at a drop or a failed
  attempt (`failed` with `willReconnect: false`, state `failed`), which the socket reads as `error` and a close event
  with 1006. `Connection.close(code)` sends that code in the close frame (1000 by default; 3000 to 4999 otherwise), which
  `pluginSocket`'s `close` passes on. Every attempt, a connection's first and each reconnect, is counted by
  `ConnectionManager.verify` through `onAttempt` (`pluginConnections` passes `countOutboundCall` with the plugin's limit),
  after the rules allowed the address and before it is resolved; `open` rethrows the `throttled` failure, an attempt over
  the limit later fails and is retried after the backoff. The cap of 8 per plugin is the connections', not the sockets'.
- **Reconnecting (13.4).** `ConnectionManager` in the thread; a refusal at an attempt ends with `failed` and
  `willReconnect: false`. The thread posts every change of state to the `ProcessSupervisor`, which writes it to
  `plugin_process_status.connections` (kind, scheme and host only, state, attempts, last error scrubbed); the Plugins
  page lists them in `PluginProcessesTable.vue`. When the process's signal aborts, the thread closes every connection (a
  close frame, the socket destroyed a second later) and refuses new ones, also one whose `open` was still checking its
  address; a terminated thread takes its sockets with it, so a stop needs no more than the process's `stopTimeoutMs`.
  The metrics registry is the API's, not a thread's, so connections are not counted there.
- Tests: `shade/test/kernel/connections.test.ts` (refusals, internal and mixed answers, a literal address, a stream,
  a redirect), `apps/api/test/threads/websocket-client.test.ts` (the checked address, too large, too slow, idle, the
  hold reaching the socket, local and shared counts, an upgrade answered with a redirect) and
  `shade/test/features/plugin-manager/server/connections.test.ts` (declared hosts and protocols).

## Background work: schedules, processes and thread tasks (decision 0013 points 10, 12, 13 and 21)

Three parts of the kernel run background work, beside the plugin loader, since core's own schedules use them too:
`Scheduler` (`kernel/schedules/scheduler.ts`), `ProcessSupervisor` (`kernel/processes/supervisor.ts`) and
`QueueConsumer` (`kernel/queue/consumer.ts`, `kernel/queue/README.md`). They use the ports only; "worker" stays out
of their names, so they are not confused with the worker container role or worker threads.

- **Schedules.** A plugin's `schedules` (capability `schedule`) are `{ name, intervalMs, run(ctx, signal) }`, due at the
  multiples of the interval (at most 2^31 - 1 ms, about 24 days: longer is a cron expression), or `{ name, cron, timeZone?, run }`. They run on the worker container role (and `all`); with
  several workers one takes each due time, and the run holds a Redis lease, whose loss aborts `signal` and rolls the run
  back. A cron schedule's due times get the same once-marks, lease, skip while running and abort as an interval's.
- **Cron.** `parseCron` (`kernel/schedules/cron.ts`) takes five fields (minute, hour, day of month, month, day of week)
  with `*`, lists, ranges, steps and the names `jan`–`dec` and `sun`–`sat`; seconds, `@daily` aliases and the `L`, `W`,
  `#` and `?` of other dialects are refused when the plugin loads. `nextRun` works out the next time with `croner`, pinned
  to exactly 11.0.0 in `shade/package.json`. Croner 11 by itself runs a time a clock change skips at the first valid
  time, and an expression with more than one hour or minute on both occurrences of a repeated time; `nextRun` still runs
  every expression once on the night the clocks go back and at the jump on the night they go forward (several such
  times in one jump are one run). A change of the site's time zone reaches the worker through the `site` message.
- **Processes.** A process is `{ name, run(ctx, signal) }` in the manifest's `processes`, with its parameters under its
  name in the `process` capability: `mode` (`singleton` or `per-instance`), `memoryMb` (64–256, default 64),
  `stopTimeoutMs` (1000–30000, default 10000) and `maxRestarts` (1–50, default 10). The worker runs what the signed (or
  loaded) declaration says. An untrusted plugin can have no `processes`; its `process` capability is refused when
  required and skipped when optional.
  - The supervisor's numbers: backoff from 1 s doubling to 5 min, plus 0–20 % jitter (`backoffDelay`, shared with the
    queue and webhooks); `failed` after `maxRestarts`, until an admin's Restart, a switch on or an update; restarts back
    to 0 after 10 minutes of running; a heartbeat every 5 s (`PROCESS_HEARTBEAT_MS`), and a thread that misses three is
    terminated as a crash; a stop posts `stop` (the signal aborts), waits `stopTimeoutMs`, then terminates; a process
    whose `memoryMb` exceeds what is left of `SHADE_PROCESSES_MEMORY_MB` (192 by default) is `failed` with that reason.
  - A singleton's lease `process:<plugin>:<process>` lives 30 s (`PROCESS_LEASE_TTL_MS`) and is renewed every 10 s; a
    lost renewal stops it at once, and a worker in standby tries again every 10 s (the lease token is `ctx.leaseToken`).
  - Each thread (`apps/api/src/threads/process-thread.ts`, `thread-factory.ts`) loads the process's plugin and the
    plugins it requires and runs the process as the plugin's own actor, with its own database pool (2 connections) and
    no environment. The hooks a process fires reach the plugins in its thread; the untrusted plugins' sandbox stays in
    the worker's main thread.
  - What runs follows the `plugins` message: a plugin switched on starts its processes, one switched off or whose
    optional capability is switched off stops them, and an admin's Restart (asked for in Postgres, `plugins.manage`,
    audited `plugins.process-restart`) restarts the process on every worker that has it. Each change is written to
    `plugin_process_status` (per plugin, process and worker, the last error scrubbed), each crash to the error log
    (`plugin:<name>`, scope `process:<process>`), and rows of workers gone for a day are deleted
    (`features/plugin-manager/README.md`).
- **Thread tasks.** A trusted plugin's manifest part `threadTasks: { <name>: (input) => result }`, each a function of
  plain data. `runThreadTask(ctx, name, input, { timeoutMs, memoryMb })` (`kernel/plugins/thread-tasks.ts`) runs the
  calling plugin's own task (the plugin from `pluginOfContext`, never `ctx.plugin`); `timeoutMs` 1 to 60 000, `memoryMb`
  64 to 512 (256 by default). It gives `{ status: 'done', result }`, `{ status: 'timeout', timeoutMs }` or
  `{ status: 'failed', error }` and never throws for the task; it throws for a call that can't be right (no plugin's
  context, a task the manifest lacks, a budget out of range).
  - The port is `ThreadTasks` (`ctx.threadTasks`, `kernel/ports.ts`), made by the API in every container role
    (`apps/api/src/threads/task-threads.ts`): one `node:worker_threads` Worker per run from `task-thread.ts`, at most two
    at once per API process, the others waiting within their own budget. The thread registers the plugin module hooks,
    imports the plugin's entry from the trusted plugins the API loaded at start (`pluginEntries`), runs the task, posts
    what it returned and is terminated. It gets no database pool, no service context, no Redis and an empty
    environment (`APP_SECRET` and `DATABASE_URL` are not handed to it).
  - Without the port (scripts, tests, a process's own thread) the task runs in the calling thread, its input and result
    still structured clones; no budget stops it there.
  - They replaced core's own accessibility check in a worker thread (`ThreadChecks`, `checkAccessibilityOnServer`); the
    website plugin runs that check as a thread task of its own.

## The module switch, the fault boundary and provider readiness (decision 0019 point 1.1)

- **The module switch** (`kernel/modules/module-switches.sql.ts`, `module-switches.ts`; in memory `kernel/module-switch.ts`):
  the table `module_switches`, read into the switch at start, on a `modules` message, every 60 seconds and after Redis
  comes back (`refreshModuleSwitch`). A row naming no module in `shade/exports/modules.ts` stops the start
  (`refreshModuleSwitch(db, { atStart: true })`, `apps/api/src/bootstrap/runtime.ts`); every later read (the re-reads,
  a process thread's start, `listModules`, the fault boundary's round) skips it with a warning naming it, so an older
  container keeps serving beside a newer release's rows during an update without a gap (decision 0004 point 13.5).
  `pauseModule` pauses as the system, audited through the writer the audit part installs (`setModuleSwitchAudit`,
  port `AuditWrite`); without it nothing is paused. The Settings screen, an admin's switch and resume stay the settings
  part's (`features/settings/server/module-switches.ts`).
- **The fault boundary** (`kernel/modules/fault-boundary.ts`, thresholds in `measures.ts`): the worker's round
  (`moduleHealthSchedule`, `modules.health`, every 5 minutes) measures every module from its parts (`moduleOfPart`)
  in three queries (the switch's rows, the errors and the failed jobs, `failedJobsOfParts`) and pauses a switchable
  one that fails. The error counts and the alert come through two ports the errors part sets when it loads
  (`PartErrorHours`, `ModuleAlert`, `setModuleFaultPorts`); without them the round refuses to run. The health screens
  and the outside services stay in the `operations` module's `health` part.
- **Provider readiness** (`kernel/providers/`, its `README.md`): `registerProviderSetup`, `providerStatus`,
  `readyProviders` and the table `provider_settings`; the settings screens stay in settings.
- Tests: `shade/test/kernel/modules/module-switches.test.ts`, `shade/test/kernel/modules/fault-boundary.test.ts`,
  `shade/test/kernel/providers/`.

## Names in code and at runtime (decision 0001 point 27)

- **Packages:** `@shadestack/core`, with the entry points `@shadestack/core/services` and `@shadestack/core/permissions`
  (so no import reads `core/core`); the others keep their names under the scope (`@shadestack/plugin-sdk`,
  `@shadestack/tree`, `@shadestack/astro`, …). Published packages' `repository`, `bugs` and `homepage` name their
  repository in `shadehq-dev` and `https://docs.shadehq.dev`; submodule URLs, CI checkouts and the security reporting
  address point at `shadehq-dev` too.
- **The frontend option** `adminOrigin` (the admin's origin a preview accepts messages from and may be framed by), with
  `data-admin-origin` on the site.
- **Code:** `Shade*` (`ShadeError`, `ShadePlugin`, `createShadeClient`, `useShade`).
- **Environment variables** `SHADE_*` (`SHADE_API_ROLE`, `SHADE_API_URL`, `SHADE_ADMIN_URL`, `SHADE_API_TOKEN`,
  `SHADE_USER_URL`, `SHADE_MEDIA_BASE_URL`, `SHADE_TEST_*`) and the site's build secret `shade_api_token`.
- **Cookies** `shade.*` (the team), `shade_user.*` (users), `shade_admin_locale`; **browser storage** `shade-consent` and
  the islands' kept state `shade.kept.<name>` (decision 0015), the `shade:consent` event.
- **Markup:** CSS classes `.shade-*`, `data-shade-*` attributes, the meta tags `shade-user-api` and `shade-preview`, the
  preview bridge's `source: 'shade'`.
- **Key derivation:** the vault's HKDF salt `shade` with purposes `shade:secrets` and `shade:plugin-settings`, and the
  users' auth key `shade:user-auth:`.
- **Default hosts** `shade-api` and `shade-preview`; **API tokens** prefixed `shd_` (older `vsl_` tokens are refused).
- **Not renamed:** Docker images (`shade`, `shade-site`, `shade-preview`, `shade-site-runner`), database names (`shade`,
  `shade_e2e_*`, `shade_test_*`) and plugins' package names (`shade-plugin-*`).

## Tests

- `shade/test/kernel/permissions.test.ts` — the classes, ceilings, steps, presets, conditions and the system role;
  `shade/test/contract/service-access.test.ts` (`service-principals.ts`) — every service against every principal and
  token kind; `shade/test/kernel/context.test.ts` — `systemContext` and `rootContext`.
- `apps/api/test/http/middleware/request-log.test.ts` — request ids, `traceparent`, nothing personal in any span or log
  record; `shade/test/kernel/scrub.test.ts`; `shade/test/kernel/metrics.test.ts`; `apps/api/test/metrics/server.test.ts`;
  `apps/api/test/config.test.ts`; `apps/api/test/error-reporting/sentry.test.ts`.
- `shade/test/kernel/breaker.test.ts`, `shade/test/kernel/outbound.test.ts`, `shade/test/kernel/coordination/breakers.test.ts`,
  the contract in `shade/kernel/coordination/contract.ts` (memory and Redis), `shade/test/kernel/queue/consumer.test.ts`,
  `shade/test/features/webhooks/server/webhooks.test.ts`,
  `e2e/tests/outside-services.spec.ts`.
- Background work: `shade/test/kernel/schedules/scheduler.test.ts`, `shade/test/kernel/schedules/cron.test.ts`,
  `shade/test/kernel/processes/supervisor.test.ts`, `shade/test/kernel/backoff.test.ts`,
  `shade/test/kernel/plugins/thread-tasks.test.ts`, `apps/api/test/threads/` (`process-thread`, `thread-factory`,
  `task-thread`, `task-threads`) and `apps/api/test/bootstrap/processes.test.ts`.
