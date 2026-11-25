// The kernel's upgrades: exactly the names something outside core imports through `@shadestack/core/upgrades` (step 4 of
// the inventory refactor, batch C6): the API's start-up migrations, the backup before them and the update preview.
export { appliedStamps, countPending, firstPending, type MigrationSources, type PendingMigrations, pendingMigrations, pluginHasMigrated, pluginMigrationsTable, readJournal } from './migrations.ts'
export { type UpgradeBackup } from './backup.ts'
export { contractProblems } from './data-migrations.ts'
export { listUpgrades, recordUpgrade, updateRebuildReason } from './history.ts'
export { upgradeInOrder } from './order.ts'
