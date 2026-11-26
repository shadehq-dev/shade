import type { PendingMigrations } from './migrations.ts'

/**
 * The kernel's port for the backup before migrations (decision 0004 point 6; decision 0007 point 9.5): called with the
 * migrations about to run, before core's (`pending.core`) and again before the plugins' (`pending.plugins`, from
 * `loadPlugins`). The implementation (the API's, on the backup engine) takes at most one backup per start, none when
 * nothing of the database's would change, and throws when it fails, so the migrations do not run. `taken` names the
 * backup this start took (its folder, `backup-<time>-from-0038`), or null, for the upgrade history's row.
 */
export interface UpgradeBackup {
  before(pending: PendingMigrations): Promise<void>
  taken(): string | null
}
