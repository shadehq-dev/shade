# 0032 — Features as locked boxes

**Status: Accepted** (11 November 2026; proposed 9 November 2026). Dimitri answered its questions on 11 November 2026. Builds on [0004](0004-the-code-and-the-api.md) (point 5, layers; point 6,
front doors; point 7, inverting a dependency; points 8 and 9, the architecture test and its baseline) and
[0010](0010-services-shade-gives-plugins.md) (point 2, dormant until used; point 23, health per plugin). Once
accepted, it amends [0004](0004-the-code-and-the-api.md) (points 6, 8 and 9, and a point on tables, the feature
manifest and the switch) and [0019](0019-errors-alerts-and-security-testing.md) (point 7, a health rule for features)
in the pull requests that build it. Status of the build: built (11 November 2026): points 1, 2, 4, 5 and 6. Point 3 (events instead of calls) has no step of its own: parts already talk through events where no answer is needed, and the rest stays a call.

## Context
Core's parts live in `shade/features/<name>/` and are entered through front doors (`index.ts`, `server/index.ts`,
`shared/index.ts`). The architecture test (`test/scripts/architecture/architecture.test.ts`, on
`scripts/architecture/check.ts` and the map in `scripts/architecture/map.ts`) refuses an import against the layers,
past a front door or into a new cycle. What still breaks the rules is listed in `scripts/architecture/baseline.json`:
on 9 November 2026, 0 layer lines, 0 cycles and 11 imports past a front door (13 on 20 October):
- four into `fields/server.ts` (from `features/entries/server/filters.ts`, `mapping.ts`, `refs.ts` and
  `translations.ts`) and one into `fields/textarea/shared.ts` (`translations.ts`);
- four into consent (`features/consent/shared/consent.ts` from `features/forms/server/forms.sql.ts`,
  `features/forms/shared/forms.ts` and `features/publishing/shared/public.ts`; `features/consent/server/consent.ts`
  from `features/publishing/server/public.ts`);
- one into `features/media/server/media.ts` (from `features/ai/server/mcp/tools.ts`) and one into
  `features/team/server/team.ts` (from `features/publishing/server/schedules.ts`).

The import check covers code, not data. A part's front door may export its tables (`features/audit/server/index.ts`
exports `auditLog`, `features/team/server/index.ts` exports `teamMembers` and `apiTokens`, `features/media/server/index.ts`
exports `media`, `features/entries/server/index.ts` exports `forms`), and about 25 service files outside their owner
read or join them: `features/publishing/server/{releases,reviews,schedules}.ts`, most of
`features/plugin-manager/server/` and `features/entries/server/versions.ts` join `team_members`; the alerts of
`features/plugin-manager`, `features/services`, `features/team` and `features/users` (`server/alerts.ts`) and
`features/retention/server/retention.ts` read `audit_log`; `features/entries/server/{alt-text,refs}.ts` read `media`;
`features/forms/server/{forms,deliveries}.ts` read the entries' `forms` table. Fourteen `*.sql.ts` files point a
foreign key at another part's table, nearly all at `team_members` (kept in `shade/kernel/identity/identity.sql.ts`,
re-exported by the team).

Parts already talk through events where no answer is needed: the hooks a part declares in its `server/hooks.ts`
(`features/entries/server/hooks.ts`: `onEntrySave`, `onEntryPublish`, `onEntryUnpublish`, `onEntryDelete`; also
errors, media, paths and the plugin manager), run after the change commits. A plugin's manifest says what it provides
and needs (0007, 0008); core's own features have no such declaration: the map says which parts a part may use, not
what it provides. Every feature is always on. A plugin that keeps failing is shown in its health and raises an alert
(`features/plugin-manager/server/health.ts`, [0010](0010-services-shade-gives-plugins.md) point 23), and an untrusted
plugin the sandbox's watchdog stops is switched off (`stopUntrustedPlugin`, audit `plugins.limit`,
`features/plugin-manager/server/untrusted.ts`); a core feature that keeps failing has nothing like it.

## Decision
1. **The front-door baseline goes to zero and stays there.** The 11 `door` lines are fixed: the fields' server
   lookups (`fields/server.ts`, which is no front door) and the textarea's `linesOf` get a front door of the fields,
   consent gets the `shared/index.ts` and `server/index.ts` it lacks today (it has only `consent.ts` and
   `manifest.ts`), and the media and team functions are exported through their `server/index.ts`. Then `baseline.json` lists nothing, and the test refuses any line added
   to it (no new baseline entry, even with `--init`, without a change to this record).
2. **Each feature owns its tables.** Only its own services read, write or join them. Another part asks through the
   owner's services: a name for an id (`teamMemberNames(ids)`), a check (`mediaExists(ids)`), the audit entries an
   alert counts (`countAuditEntries(filter)`). Two things stay allowed:
   - **a foreign key** from another part's `*.sql.ts` to a table's primary key, so the database keeps the reference
     whole (most point at `team_members`); the owner declares which tables may be referenced this way;
   - **`shade/exports/tables.ts`**, which gathers every table for the plugin SDK, the apps and the tests, never for
     core's parts (as today).
   A front door stops exporting tables that may not be referenced. The architecture test gains a table check: an
   import of another part's table outside a `*.sql.ts` file fails, as an import past a front door does, with its own
   baseline section that only shrinks.
3. **Events where the caller needs no answer.** A part that only tells others something happened fires a hook (the
   existing `HookPayloads` and runner, after commit), instead of calling into them. A call stays a call where the caller
   needs the answer in its transaction (a publish check, a permission, a usage question through `features/usage`).
4. **A feature manifest inside core**, the same idea as a plugin's: each feature's `server/manifest.ts` (21 of the 29
   features have one today, where they declare their part of the plugin manifest) also says what it **provides** (services at its front door, routes, hooks it fires, admin
   screens, schedules, queues), what it **needs** (other parts' front doors, kernel ports) and which **tables** it owns
   and which of them may be referenced. The architecture test checks the code against it: an import of a front door
   the feature doesn't list in `needs`, or a table it doesn't own, fails. `scripts/architecture/map.ts` keeps the
   layers; the manifest adds the detail per feature.
5. **A switch per feature.** A feature the manifest marks optional can be off for an instance: no routes, no admin
   screens, no schedules, queues or hooks. Off is a setting (audited, announced to every container as the plugin
   switch is, [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)), not a build option; its tables and
   rows stay. The kernel and the parts everything relies on (team, audit, settings, errors, privacy, retention) are
   never optional. This gives kill switches that need no deploy: an operator can turn off a feature that misbehaves.
6. **A fault boundary per feature.** A feature's schedules, queued jobs and hooks are counted as a plugin's are: one
   that keeps failing (the same thresholds as [0010](0010-services-shade-gives-plugins.md) point 23: a failed last
   run, 10 or more errors in an hour, jobs that gave up) is paused (its background work stops; its routes answer
   `UNAVAILABLE` for an optional feature), shown in health beside the plugins, and raises an alert (a `feature-health`
   rule, [0019](0019-errors-alerts-and-security-testing.md) point 7). An admin resumes it; the rest keeps running.
   A required feature is never paused, only reported.
7. **In two phases.** Points 1 and 2 first (each its own pull request: the doors, then the table check with its
   baseline, then the service calls that empty it). Points 3 to 6 after, once the tables are owned: the manifest
   first, the switch and fault boundary on top of it.

## Rejected alternatives
- **Separate packages per feature**: the strongest boundary, but every feature would need its own build, version and
  release, for one team and one image ([0004](0004-the-code-and-the-api.md) point 3, one core package). The checks give
  the same boundary inside one package.
- **A schema per feature in Postgres** (`audit.audit_log`, with grants per schema): enforces table ownership in the
  database, but every query and migration would change, and core's parts share one connection and role, so a grant
  would protect nothing at runtime. The import check catches the same thing at review time.
- **Forbidding foreign keys across features**: the database would no longer keep references whole (a deleted team
  member leaving rows that point nowhere); a foreign key is a promise about one column, not a read.
- **Events for everything**: a caller that needs an answer in its transaction (a check that can refuse a publish)
  can't wait for an event after commit.
- **Feature flags as build options or environment variables**: switching would need a deploy, and every instance
  runs the same image ([0002](0002-an-instance-anywhere-docker-runs.md) point 5).

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A part reading another part's personal data around its owner's checks (a join on `team_members`, the audit log) | Tables read only by their owner's services, each starting with its permission check; the table check in the architecture test | to be built |
| A new import past a front door slipping in | The baseline is empty and may not grow; the architecture test's canary cases | `test/scripts/architecture/architecture.test.ts` (front doors); the empty baseline to be built |
| A switched-off feature still answering | Its routes, screens, schedules, queues and listeners are gated by the switch every container follows; a plugin's call into it is refused | `apps/api/test/routes/features.test.ts`, `test/kernel/features.test.ts`, `test/kernel/schedules/scheduler.test.ts`, `test/kernel/queue/consumer.test.ts`, `test/features/queue/server/queue.test.ts`, `e2e/tests/features.spec.ts` |
| An operator switching off a part security relies on (audit, errors, team) | Those parts are never optional; the switch is refused for them | `test/features/settings/server/features.test.ts` |
| A paused feature hiding a security signal | Pausing is audited (`features.pause`, `features.resume`) and alerted (`feature-health`); required features are never paused, only reported; only the worker's health round pauses, as the system | `test/features/plugin-manager/server/feature-health.test.ts`, `test/features/settings/server/features.test.ts`, `e2e/tests/features.spec.ts` |
| Visitors making a feature fail on purpose, to pause it | Only the errors of a feature's schedules and queued jobs count, never its routes'; a paused feature stays paused for an admin to resume | `test/features/plugin-manager/server/feature-health.test.ts` |

## Consequences
- Each feature can be read, tested and changed on its own; what it gives and takes is written down in one place.
- About 25 service files change to call the owner's services instead of joining its tables; some joins become two
  queries (a list, then the names for its ids). Where that shows in a measured hot path, the owner offers a service
  that returns the joined shape.
- The architecture test grows a table check and a manifest check; the manifest becomes the place a new feature
  starts from.
- Phase one is about three days of work with tests; phase two about a week.

## Answered (11 November 2026)
- Switchable: calendars, payments, data sources, forms, webhooks, live, notify and files, as proposed; never the
  kernel, team, audit, settings, errors, privacy, retention, entries or publishing.
- A team member's name for an id is a service call (batched, `team.namesOf(ids)`), as point 2 says; no part reads
  `team_members` from outside.
- A paused optional feature's routes answer `UNAVAILABLE` (503, try again later); a feature that is off answers
  `NOT_FOUND`.
- The feature manifest is a file of its own, `feature.ts`, apart from the plugin manifest part in `server/manifest.ts`.

## As built: point 1 (11 November 2026)
- The fields' server half moved to `fields/server/index.ts` (it was `fields/server.ts`; nothing else changed in it), a
  front door by the existing rule; the textarea's `linesOf` is exported from `fields/index.ts`. The four imports in
  `features/entries/server` use them.
- Consent has `shared/index.ts` (the schemas) and `server/index.ts` (`publicConsentCategories`); forms and publishing
  use those. `updateMedia` is exported from `media/server/index.ts` and `actorOf` from `team/server/index.ts` (moved to its own file, `team/server/actor.ts`: exporting it from `team.ts` closed an import cycle through the front door).
- `baseline.json` has an empty `door` list. `check.ts` has `NO_DOOR_LINES`; the architecture test fails when the
  baseline lists a door line or the code has a finding past a front door, and `pnpm architecture:baseline` (with or
  without `--init`) refuses to run while there is one and never writes door lines. `layer` and `cycle` keep
  their rules (they only shrink).

## As built: point 2, the check (11 November 2026)
- `scripts/architecture/tables.ts`: a table belongs to the part whose `*.sql.ts` declares it (`export const x = pgTable(...)`); parts are the map's (each feature, `fields`, `kernel`). The kernel's tables (`team_members`, `custom_roles` in `kernel/identity/identity.sql.ts`, `idempotency_keys` in `kernel/protection/protection.sql.ts`) are the kernel's as declared: nothing moved, so the team's own services are findings for `teamMembers` and `customRoles` until the tables move or the team's services become the only readers. Features importing kernel tables count like any other part's.
- An import of a table by name in a file that is no `*.sql.ts` is a finding when the table is another part's, however it is reached: the name is followed through `export … from`, `export *` and import-then-export to the file that declares it. A foreign key in a `*.sql.ts` and importing from `exports/tables.ts` (`TABLE_GATHERERS` in `map.ts`) are allowed; the plugin SDK now takes its tables from there. An import the layer check already refuses (the kernel importing a feature's table) is not repeated. Re-exports of tables by front doors are not findings yet.
- `baseline.json` has a `table` section, one line per import (`file -> table (owner)`): 40 lines in 33 files, written with `--init` once. It only shrinks: the test fails for a finding not listed and for a listed one that is gone; `pnpm architecture:baseline` removes fixed lines and adds none.
- Not built: the owner's list of tables that may be referenced and front doors that stop exporting the others (they need the feature manifest, point 4), and the service calls that empty the baseline.

## As built: point 4 (11 November 2026)
- **The file.** Each feature declares itself in `feature.ts` at the root of its folder (`fields/feature.ts` for the fields): `export default defineFeature({ needs, tables, referenceable?, optional? })`. `defineFeature` is in `kernel/feature.ts`: pure data, no `node:*` import, an identity function that types the object. The 29 features and the fields have one; the kernel has none (it is the base all parts plug into, not a part that is needed or switched off; its tables are listed by `TABLE_OWNERS` and the map).
- **Fields.** `needs`: the parts whose front doors it imports (the kernel is every part's, so it is not listed); `tables`: the tables it owns, by exported name (what its `*.sql.ts` files declare, plus `teamMembers` and `customRoles` for the team); `referenceable`: the tables another part's `*.sql.ts` may hold a foreign key to (team: `teamMembers`, `customRoles`, `apiTokens`; entries: `forms`); `optional: true` on calendars, payments, data, forms, webhooks, live, notify and files (only the flag; nothing reads it until the switch, point 5). `needs`, `tables` and `referenceable` are what the architecture test and the next pull requests read.
- **Provides is not listed.** What a feature provides is its front doors (the rule names them), its hooks (`server/hooks.ts`), its screens (`admin/pages`) and its schedules and queues (its own files); a hand-kept copy would be noise the test cannot check cheaply. The switch and the fault boundary (points 5 and 6) add the fields they read when they are built.
- **The check** (`scripts/architecture/features.ts`, in `architecture.test.ts`, no baseline: every finding is fixed): the manifests are read with the TypeScript parser (literals only), never imported. An import of a front door of a part not in `needs` fails, and so does an entry in `needs` that is not imported; a table a part declares and does not list in `tables` fails, and so does a listed one it does not declare; a foreign key (`.references(() => t.id)`, `foreignColumns`) from another part's `*.sql.ts` to a table not in its owner's `referenceable` fails; a front door that exports a table not `referenceable` fails. The kernel's own tables (idempotency keys) are not restricted.
- **Front doors.** The tables left every front door except the team's (`teamMembers`, `customRoles`, `apiTokens`) and the entries' `forms`; `exports/tables.ts` still gathers all.

## Revisit when
- A feature needs another's table for a report that can't be answered through services without a measured cost.
- Core is split into packages after all: then the manifest becomes each package's public API.

## As built: point 2, the owners (11 November 2026)
- The `table` baseline is empty and, like `door`, may not list a line: the architecture test fails when the baseline lists one or the code has a finding, and `pnpm architecture:baseline` (with or without `--init`) refuses to run while there is one (`NO_TABLE_LINES` in `check.ts`).
- **Owners.** `TABLE_OWNERS` in `scripts/architecture/map.ts` gives `teamMembers` and `customRoles` to the team although `kernel/identity/identity.sql.ts` declares them (nothing moved: every part keeps its foreign keys without using the team). The team's own services read them; every other part asks the team. `idempotency_keys` stays the kernel's (request protection reads and writes it, `kernel/protection/protection.ts`); retention's purge calls `purgeIdempotencyKeys`.
- **Team** (`features/team/server/directory.ts`, front door): `teamMembersOf(db, ids)` (name, role, custom role and active, one query), `teamMemberNames(db, ids)` (the batched `team.namesOf` of the answered question), `activeAdmins(db, limit?)`, `aiTeamMemberIds(db)` and `apiTokenPrefixes(db, ids)`. A list that joined `team_members` for display (versions, releases, reviews, schedules, plugin approvals, services, user roles) now reads its own rows, then asks for the names once and merges them in memory; the AI changes list asks for the AI accounts' ids first and filters on them.
- **Audit** (`features/audit/server/search.ts`): the entries an alert counts or a person's data includes are described as data (`AuditFilter`: action, summary start, actor, targets, paths in `meta`, all/any) and read with `countAuditEntries`, `findAuditEntries`, `findAuditSubjects`; `purgeAuditLog` is retention's. The alert rules pass filters (`audited({ action: [...] })`) instead of SQL on `audit_log`; the `admins` rule works out its targets (the admin ids) when it runs.
- **Media** (`mediaBriefsOf`: file name, type and alt text by id, one query, no cap), **entries** (`entryBriefs(db, slug, ids?)`: id, title and published version of a collection's entries; forms read their form through it) and **kv** (`readAdminKvValue`, `writeAdminKvValue`: an admin page's values).
- **Errors cannot use the team** (the team uses errors): errors defines what it asks (`TeamPeople`: names and roles, admin addresses, the account of an address; `features/errors/server/team-people.ts`) and the team registers it at load (`features/team/server/alerts.ts`), as the team registers the editors' languages for email.
- The new functions take a database and no actor (every caller checked first). They sit in files that `exports/core.ts` does not export, so the service-access contract lists only `purgeIdempotencyKeys` (internal).
- Not built: the owner's list of tables that may be referenced and front doors that stop exporting the others (the feature manifest, point 4). Revisit when a screen built from these lookups is measured slow.

## As built: point 5 (11 November 2026)
- **Storage.** The table `feature_switches` (`features/settings/server/features.sql.ts`, migration 0037): `name` (the feature's folder), `enabled`, who changed it and when. A feature without a row is on; the rows stay when it is on again. It is the settings part's, beside the site settings, and follows the plugin switch's pattern (`plugins`).
- **Which features.** `shade/exports/features.ts` registers every `feature.ts` with the kernel (`registerFeatures`, `kernel/features.ts`), loaded with the manifest parts; the architecture test refuses a part missing from it (`featureListFindings`). No new field in `defineFeature`: `optional: true` is all the switch reads. Only those eight can be switched off; `setFeature` answers VALIDATION for any other feature and NOT_FOUND for a name no feature has, and a stored row for one that is not optional is ignored.
- **The service.** `features/settings/server/features.ts`: `listFeatures` and `setFeature` (permission `features.manage`, a new core action: admins only, never a custom role's, a plugin's, an automation token's or MCP's), `listOffFeatures` (any signed-in user, for the admin), `refreshFeatureSwitch(db)`. A change runs in a transaction under an advisory lock, is audited (`features.enable`, `features.disable`, target type `feature`) and does nothing, audits nothing and announces nothing when the state already is the asked one.
- **Announcement.** After the commit the container reads the switch again and announces it on the new channel `features` (`announce`); every container follows it (`followChanges`, `apps/api/src/bootstrap/follow.ts`): at the message, every 60 seconds and after Redis comes back. Each container reads it at start (`runtime.plugins()`, and the process threads), and keeps it in memory (`isFeatureOn`, `kernel/features.ts`; before it is set nothing is off).
- **What off does.** Routes: `featureOn(feature)` (`apps/api/src/http/middleware/features.ts`) at the head of each feature's route group answers NOT_FOUND: `/api/forms` and the visitors' form submit route, `/api/webhooks`, `/api/payments` and the provider's webhook, and the content API's data sources. Live updates: a route asked for `text/event-stream` answers as usual instead of streaming. Admin: the module gives each sidebar entry and page the feature of the folder it comes from; the admin learns the off set from `/api/plugins/catalog/switches` (`offFeatures`), hides the entries and answers "not found" for the page. Schedules: `BackgroundSchedule.feature` and `ScheduledWork.feature`; the scheduler skips the due times of a feature that is off (none of the eight has a schedule of its own today; retention's purge keeps running for their data). Queued jobs: `QueueSettings.feature`, set on `forms.deliver`, `events.deliver`, `webhooks.deliver` and `notify.send`; while the feature is off the relay does not send its jobs and the consumer does not claim them, so they wait in the outbox and in the queue, kept, and run when it is on again (jobs already running finish). Core events: `onCoreEvent(…, { feature })` skips a listener of a feature that is off (none of the eight listens today). Plugin calls: a capability names its feature (`CapabilityDefinition.feature`, on calendars, files, forms, live, notify, payments, webhooks and events) and `requireCapability` refuses the call with NOT_FOUND while it is off, so a plugin that needs the feature fails safely, never silently; its schedules and jobs show the errors in its health.
- **Admin.** The Settings card Features (`FeatureSwitches.vue`, `/settings#features`, admins): a switch per feature, a confirmation before switching off (what stops, and that the data stays), texts in `settings.features.*` (English and Dutch), tested in `e2e/tests/features.spec.ts`.
- **Not built.** The paused state of point 6 (`UNAVAILABLE`, health, the `feature-health` rule); a rebuild request when a feature the site uses goes off. The dashboard's inbox shortcuts hide with the forms feature.

## As built: point 6 (11 November 2026)
- **What counts.** `features/plugin-manager/server/feature-health.ts`, beside the plugins' health, measures every feature as a plugin is measured (`health.ts`): a failed last run of a schedule tagged with the feature (`BackgroundSchedule.feature`, the run kept in Redis by the scheduler's `onRun`), a queued job that gave up in the last 7 days (`failedJobsOfFeature`: the queues whose `QueueSettings.feature` is the feature, `queue_outbox.outcome`) and 10 or more errors in this hour and the hour before. Errors are attributed where they are recorded: `ErrorReport.feature` and `error_log.feature` (migration 0038; part of the fingerprint when set), set by the worker's capture points for a feature's schedule (`jobFailures`) and for a queue of a feature (`startQueues`, scope `queue: <name>`); `featureErrorHours` reads them for every feature in one query. Not counted: errors of a feature's routes (a visitor can make a route fail), browsers' reports, and the listeners of core events (their errors reach the caller, which reports them as its own; none of the eight has one today). Evidence from before an admin's last resume is not held against the feature: the schedule's last run must be later, the jobs must have finished later, and the errors count from the next full hour (`feature_switches.resumed_at`).
- **Paused is stored with the switch.** Three columns on `feature_switches` (migration 0038): `paused_at`, `paused_reason` (the problems as JSON, shown in the admin's words in English and Dutch) and `resumed_at`. One table, one announcement: the `features` channel (kinds `paused` and `resumed`), the same re-read at the message, every 60 seconds and after Redis comes back; `refreshFeatureSwitch` now sets the off set and the paused set (`setFeatureSwitch(off, paused)`). A row for a feature that is not optional is ignored, as for the switch. Switching a feature off clears its pause; off is the stronger choice and shows first (`featureState`: `off`, `paused`, `on`).
- **Who pauses.** Only the worker's round, `featureHealthSchedule` (`features.health`, every 5 minutes, as the system, one worker per due time on the scheduler's lease), through `pauseFeature` (settings part; FORBIDDEN for anyone but the system), which holds the `features` advisory lock and does nothing for a feature that is already paused or off, so two workers could not pause it twice either. It is audited (`features.pause`, the reasons in `meta`) and announced after the commit. Chosen over pausing where a failure is recorded because the health round is the one place that sees all three counts, runs on one worker and is already how plugins "need attention". Once paused it stays paused until an admin resumes it: the round skips features that are not on, so nothing flaps. A required feature is never paused: it is listed with its problems, and 10 minutes of problems raise the alert once per stretch.
- **What paused does.** `isFeatureOn` is false for a feature that is off or paused, so every gate point 5 built stops: schedules skip, queued jobs are not sent or claimed (they wait, kept), listeners of core events skip, live updates answer as usual. `assertFeatureOn` (the `featureOn` route middleware, a plugin's call through `requireCapability`) answers NOT_FOUND while it is off and UNAVAILABLE (503, key `settings.errors.featurePaused`) while it is paused. The admin keeps the screens of a paused feature (only an off feature hides them), so an admin can resume it.
- **Resume.** `resumeFeature` (`features/settings/server/features.ts`, permission `features.manage`, `POST /api/settings/features/:name/resume`): in a transaction under the advisory lock, clears the pause, keeps `resumed_at`, audits `features.resume` and announces; nothing happens for a feature that is not paused. VALIDATION for a feature that cannot be paused, NOT_FOUND for an unknown one.
- **Health.** `GET /api/features/health` (`plugins.read`, as the plugins' health; `listFeatureHealth`) lists every feature with its state, problems, what was measured and, when paused, since when and why. The Plugins page shows the card `FeatureHealthCard.vue` above the plugins while a feature is paused or failing; the gauge `shade_feature_state{feature,state}` (`apps/api/src/metrics/collectors.ts`, on the worker) reports each feature's state.
- **Alert.** The rule `feature-health` (decision 0019 point 7; `AlertRule`, registered in the plugin manager's `alerts.ts`, raised through `raiseAlert`), switchable on the Settings alerts card like the others: raised in the round that paused a feature, and for a required feature unhealthy for 10 minutes, once per stretch.
- **Admin.** The Settings card Features shows a paused feature with a warning (role `alert`): when, why, and a **Resume** button that asks first (texts under `settings.features`, English and Dutch).
- **Tests.** `test/features/plugin-manager/server/feature-health.test.ts` (the thresholds pause an optional feature and only report a required one, staying paused, counting from the resume on, the alert, the listing), `test/features/settings/server/features.test.ts` (pause, resume, audit, announce), `test/kernel/features.test.ts`, `test/kernel/schedules/scheduler.test.ts`, `test/kernel/queue/consumer.test.ts`, `test/kernel/events.test.ts`, `test/features/queue/server/queue.test.ts` (the gates stop for a paused feature too), `apps/api/test/routes/features.test.ts` (503), `test/features/errors/server/alerts.test.ts` and `e2e/tests/features.spec.ts`.
- **Not built.** Counting the errors of a feature's listeners of core events and of its routes (the first reach their caller, the second can be made by visitors); a threshold per feature.
