# Upgrades

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The kernel's part of an upgrade (decision 0002 point 6; decision 0049 point 9.2, batches B1 and B2): which migrations of
core and of every plugin the database lacks, the port for the backup before them, the history of upgrades, data
migrations' registry and version rule, the upgrade plan and the order of an upgrade. Updating an
instance in the docs: [Updating and backups](https://docs.shadehq.dev/run/updating-and-backups).

## Code

- **Pending migrations** (`migrations.ts`): `pendingMigrations(db, { core, plugins })` reads each folder's drizzle
  journal (`readJournal`) and the stamps in its history table (`appliedStamps`): core's `drizzle.__drizzle_migrations`,
  a plugin's `drizzle.__drizzle_migrations_<snake_name>` (`pluginMigrationsTable`). It answers `{ core, plugins }`, the
  tags not yet applied (a plugin only when it lacks any); `countPending` and `firstPending` (`shop: 0003_x`) are for
  messages. A database holding more than a folder carries lacks nothing: releases only add. Exported as
  `@shadestack/core/upgrades`.
- **The backup port** (`backup.ts`): `UpgradeBackup.before(pending)`, and `taken()`, the backup this start took, for the history row. Start-up asks it before core's migrations
  (`apps/api/src/bootstrap/start.ts`) and the plugin loader before the plugins' (`loadPlugins`'s `backup` option, once
  every check passed; when it throws nothing is migrated). The API's implementation is `upgradeBackupFor`
  (`apps/api/src/bootstrap/backups.ts`, on `features/backups`' `runBackup`): one backup per start at most, none for a
  new database or for plugins none of whose migrations ran yet.
- **Plugins' folders** (`kernel/plugins/loader.ts`): `pluginMigrationSources(plugins, { pluginDirs })`, each plugin's
  `db.migrationsFolder` in its own folder. A container that does not migrate waits for them before loading its plugins
  (`waitForMigrations`, `apps/api/src/bootstrap/migrations.ts`), not ready meanwhile; `loadPlugins` with `migrate`
  answers what it applied (`LoadedPlugins.migrated`).
- **History** (`history.sql.ts`, `history.ts`): the table `upgrade_history`: SHADE's version before
  and after, every loaded plugin's version before and after, the migrations applied (`{ core, plugins }`), who ran it
  (`<container role>@<host>`), the backup taken before its migrations (`backup_id`, from the port's `taken()`; batch
  UP1) and when. `recordUpgrade` writes a row when a migration ran or a version changed since the
  last row, under an advisory lock, so two containers write one; `listUpgrades` reads them, newest first. The migrating
  container records each start after its plugins loaded (`start.ts`); a failure there is logged, not fatal. A row whose
  SHADE or plugin versions changed asks for one rebuild (`updateRebuildReason`, decision 0002 point 5, batch UP3):
  `start.ts` passes its reason to the rebuild trigger; none for the first start or a start that only migrated.
- **Data migrations** (`data-migrations.ts`, batch B2): their types (`DataMigration`, `DataMigrationBatch`, `DataMigrationInput`),
  registry (`registerDataMigration`, `registerPluginDataMigration`, `registeredDataMigration(s)`, `dataMigrationIds`) and version rule
  (`queuesAgain`, `batchVersion`); the runner stays on the queue (`features/data-migrations`). A plugin's `contractAfter`
  marks: `contractProblems(plugin, marks, records, firstInstall)` and `contractAfterShapeProblems`. Enforced when a
  package is installed or approved (`assertContractMet`, `features/plugin-manager/server/packages.ts`) and at start
  (`unmetContracts`, `apps/api/src/bootstrap/plugin-loading.ts`, reason `contract`); `pluginHasMigrated` tells a
  first install.
- **The plan** (`plan.ts`): `upgradePlan(target, state)`, pure: the migrations the target will run, the plugins that will
  not fit (`shade` range, `requires`), the data migrations still open and the `contractAfter` marks that block, and
  `ready`; a plugin left out for its range is not there for those that require it. The update preview
  (`features/upgrades`, batch UP1) and the native module (decision 0052 point 5) feed it.
- **The order** (`order.ts`): the steps of an upgrade written once; `upgradeInOrder(steps)` runs the backup, core's
  migrations, the staged plugin packages' switch (`switchStaged`, batch UP2), the plugins' (load) and the history row,
  as `apps/api/src/bootstrap/start.ts` calls it; a container that doesn't migrate waits for the staged packages too
  (`waitForStagedPackages`, `apps/api/src/bootstrap/migrations.ts`).

## Tests

- `shade/test/kernel/upgrades/migrations.test.ts`: journals, core's and a plugin's pending migrations, an older image
  on a newer database, a database that never migrated, the history table names.
- `shade/test/kernel/upgrades/history.test.ts`: the first row, no row for a plain restart, rows for a new SHADE or
  plugin version, a plugin removed or a migration applied, one row for two containers at once; the rebuild reason
  after an update (SHADE, plugins installed, updated and removed, none for the first start or migrations only, 200
  characters at most).
- `shade/test/kernel/upgrades/data-migrations.test.ts` (the version rule, `contractAfter`), `plan.test.ts` and
  `order.test.ts`; `shade/test/features/plugin-manager/server/packages.test.ts` (an update refused until its data
  migration is done), `apps/api/test/bootstrap/plugin-loading.test.ts` (left out at start) and
  `apps/api/test/plugins/plugin-packages.test.ts` (marks other than the signed ones).
- `shade/test/kernel/plugins/loader.test.ts`: the backup port asked before a plugin's pending migrations, nothing
  migrated when it fails, not asked when nothing is pending.
- `apps/api/test/bootstrap/backups.migrate.test.ts` (the port's backup: named, skipped, failing, plugins only, one per
  start) and `apps/api/test/bootstrap/migrations.test.ts` (waiting for core's and a plugin's migrations).
