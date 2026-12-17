# Upgrades

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The kernel's part of an upgrade (decision 0004 point 6; decision 0002 point 9.2, batches B1 and B2): which migrations of
core and of every module the database lacks, the port for the backup before them, the history of upgrades, data
migrations' registry, version rule and runner, the upgrade plan and the order of an upgrade. Updating an
instance in the docs: [Updating and backups](https://docs.shadehq.dev/run/updating-and-backups).

## Code

- **Pending migrations** (`migrations.ts`): `pendingMigrations(db, { core, modules })` reads each folder's drizzle
  journal (`readJournal`) and the stamps in its history table (`appliedStamps`): core's `drizzle.__drizzle_migrations`,
  a module's `drizzle.__drizzle_migrations_<snake_name>` (`moduleMigrationsTable`). It answers `{ core, modules }`, the
  tags not yet applied (a module only when it lacks any); `countPending` and `firstPending` (`shop: 0003_x`) are for
  messages. A database holding more than a folder carries lacks nothing: releases only add. Exported as
  `@shadestack/core/upgrades`.
- **The backup port** (`backup.ts`): `UpgradeBackup.before(pending)`, and `taken()`, the backup this start took, for the history row. Start-up asks it before core's migrations
  (`apps/api/src/bootstrap/start.ts`) and the module loader before the modules' (`loadModules`'s `backup` option, once
  every check passed; when it throws nothing is migrated). The API's implementation is `upgradeBackupFor`
  (`apps/api/src/bootstrap/backups.ts`, on `features/backups`' `runBackup`): one backup per start at most, none for a
  new database or for modules none of whose migrations ran yet.
- **Modules' folders** (`kernel/modules/loader.ts`): `moduleMigrationSources(modules, { moduleDirs })`, each module's
  `db.migrationsFolder` in its own folder. A container that does not migrate waits for them before loading its modules
  (`waitForMigrations`, `apps/api/src/bootstrap/migrations.ts`), not ready meanwhile; `loadModules` with `migrate`
  answers what it applied (`LoadedModules.migrated`).
- **History** (`history.sql.ts`, `history.ts`): the table `upgrade_history`: SHADE's version before
  and after, every loaded module's version before and after, the migrations applied (`{ core, modules }`), who ran it
  (`<container role>@<host>`), the backup taken before its migrations (`backup_id`, from the port's `taken()`; batch
  UP1) and when. `recordUpgrade` writes a row when a migration ran or a version changed since the
  last row, under an advisory lock, so two containers write one; `listUpgrades` reads them, newest first. The migrating
  container records each start after its modules loaded (`start.ts`); a failure there is logged, not fatal. A row whose
  SHADE or module versions changed asks for one rebuild (`updateRebuildReason`, decision 0004 point 5, batch UP3):
  `start.ts` passes its reason to the rebuild trigger; none for the first start or a start that only migrated.
- **Data migrations** (`data-migrations.ts`, batch B2): their types (`DataMigration`, `DataMigrationBatch`, `DataMigrationInput`),
  registry (`registerDataMigration`, `registerModuleDataMigration`, `registeredDataMigration(s)`, `dataMigrationIds`) and version rule
  (`queuesAgain`, `batchVersion`); the runner is beside them (below). A module's `contractAfter`
  marks: `contractProblems(plugin, marks, records, firstInstall)` and `contractAfterShapeProblems`. Enforced when a
  package is installed or approved (`assertContractMet`, `modules/packages/packages/server/packages.ts`) and at start
  (`unmetContracts`, `apps/api/src/bootstrap/module-loading.ts`, reason `contract`); `moduleHasMigrated` tells a
  first install.
- **The data-migration runner** (`data-migration-runner.ts`, the table `data_migrations` in `data-migrations.sql.ts`):
  - Queued at start: `queueDataMigrations`, from the worker's `startBackground` (`apps/api/src/bootstrap/worker.ts`) once
    start-up has the migrations and the modules: a task the table does not have, or has at a lower version, gets its row
    (reset to the beginning) and its first batch.
  - A batch per job of the queue `data-migrations.run` (`runDataMigrationBatch`, on `kernel/queue`): in one transaction
    with the task's row locked (`for update skip locked`), skipped when the row is at another version, another batch
    count (`batches`) or not `pending`/`running`; the next batch is queued in the same transaction, `pauseMs` later
    (`DATA_MIGRATION_PAUSE_MS`, 1 second by default; sent at the outbox relay's next round, within 5 seconds), under the
    key `task:<id>`; one batch at a time per worker. A locked row, an older version of the task in this container, or a
    module that is off hands the job back for `DATA_MIGRATION_HAND_BACK_MS` (15 seconds; `QueueHandBack`), its try not
    counted and nothing marked on the task; a stop's abort rolls back and the queue gives the job back. A failing try
    records its number and error; past `DATA_MIGRATION_RETRIES` (4 more tries, with backoff from 30 seconds) the
    queue's give-up marks the task `failed`. The queue counts toward the health of the part `data-migrations`.
  - A row keeps its state (`pending`, `running`, `done`, `failed`, `paused`), cursor, batches, processed and total, the
    failed tries of the batch under way with the last error, and when it started and finished. The operations module
    reads and changes rows through `dataMigrationRows`, `lockDataMigration` and `updateDataMigration` (Settings'
    Pause, Resume and Retry, `shade/modules/operations/data-migrations/README.md`); `dataMigrationRecords` (every task's id,
    version and state, for `contractAfter` and the upgrade plan) and `moduleDataMigrationsRunSince` (switching to a
    kept module version) are infrastructure reads.
  - Uninstalling a module forgets its tasks' rows (`registerModuleOwnedData`, key `data-migrations`).
- **Row-level security** (`row-security.ts`): `applyRowSecurity`, run as the owner after core's and modules' migrations,
  switches row-level security on for every table and writes the policies anew from the declarations, in one
  transaction and never into the migration history; `assertRowSecurity` and `rowSecurityProblems` for the start and
  the doctor. The kernel's README has the whole of it ("Row-level security").
- **The plan** (`plan.ts`): `upgradePlan(target, state)`, pure: the migrations the target will run, the modules that will
  not fit (`shade` range, `requires`), the data migrations still open and the `contractAfter` marks that block, and
  `ready`; a module left out for its range is not there for those that require it. The update preview
  (`features/upgrades`, batch UP1) and the native module (decision 0005 point 7) feed it.
- **The order** (`order.ts`): the steps of an upgrade written once; `upgradeInOrder(steps)` runs the backup, core's
  migrations, the staged module packages' switch (`switchStaged`, batch UP2), the modules' (load) and the history row,
  as `apps/api/src/bootstrap/start.ts` calls it; a container that doesn't migrate waits for the staged packages too
  (`waitForStagedPackages`, `apps/api/src/bootstrap/migrations.ts`).

## Tests

- `shade/test/kernel/upgrades/migrations.test.ts`: journals, core's and a module's pending migrations, an older image
  on a newer database, a database that never migrated, the history table names.
- `shade/test/kernel/upgrades/history.test.ts`: the first row, no row for a plain restart, rows for a new SHADE or
  module version, a module removed or a migration applied, one row for two containers at once; the rebuild reason
  after an update (SHADE, modules installed, updated and removed, none for the first start or migrations only, 200
  characters at most).
- `shade/test/kernel/upgrades/data-migration-runner.test.ts` (Postgres, with the example task in
  `shade/test/testing/fixtures/data-migrations.ts`): batches with the cursor carried over, a batch dropped mid-way and its
  job delivered again, one batch at a time across containers, a stop that rolls back and goes on, retries and failure
  with an admin's Retry (which clears the part's health), pause and resume, a rolling update where an older
  container hands the batch back on the queue consumer many times and a newer one finishes it, a new version that runs
  again and an older one that does not, a wrong answer.
- `shade/test/kernel/upgrades/data-migrations.test.ts` (the version rule, `contractAfter`), `plan.test.ts` and
  `order.test.ts`; `shade/test/modules/packages/packages/server/packages.test.ts` (an update refused until its data
  migration is done), `apps/api/test/bootstrap/module-loading.test.ts` (left out at start) and
  `apps/api/test/installed/module-packages.test.ts` (marks other than the signed ones).
- `shade/test/kernel/modules/loader.test.ts`: the backup port asked before a module's pending migrations, nothing
  migrated when it fails, not asked when nothing is pending.
- `apps/api/test/bootstrap/backups.migrate.test.ts` (the port's backup: named, skipped, failing, modules only, one per
  start) and `apps/api/test/bootstrap/migrations.test.ts` (waiting for core's and a module's migrations).
