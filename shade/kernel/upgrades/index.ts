// The kernel's upgrades (decision 0002 point 6; decision 0049 point 9.2): which migrations of core and the plugins the
// database lacks, the port for the backup before them, the history of upgrades, data migrations' registry and version
// rule, the upgrade plan and the order of an upgrade.
export * from './migrations.ts'
export type { UpgradeBackup } from './backup.ts'
export * from './history.ts'
export * from './data-migrations.ts'
export * from './plan.ts'
export * from './order.ts'
export { upgradeHistory, type AppliedMigrations } from './history.sql.ts'
