import type { UpgradeBackup } from './backup.ts'
import type { AppliedMigrations } from './history.sql.ts'
import type { PendingMigrations } from './migrations.ts'

/*
 * The order of an upgrade, written once (decision 0004 point 6; decision 0002 point 9.2):
 *
 * 1. preflight: `upgradePlan(target)`, before the new image or package is taken (the update preview, `features/upgrades`);
 * 2. the backup, through the kernel's port, before anything migrates;
 * 3. core's migrations;
 * 4. the plugin packages staged for this SHADE switch in (batch UP2), then the plugins' migrations (the backup port asked
 *    again, taking none when step 2 took one);
 * 5. the plugins load, then the content model;
 * 6. ready: `/health` turns up;
 * 7. data migrations, queued by the worker once it started (`queueDataMigrations`);
 * 8. a rebuild, where an update changes how pages render (asked for by the operator today);
 * 9. a row of the upgrade history.
 *
 * `upgradeInOrder` runs steps 2 to 5 and 9 on the container that migrates; the others wait for it (point 15.2), and
 * steps 6 to 8 follow from start-up and the worker.
 */

/** The parts of an upgrade the container that migrates supplies, each run in the order above. */
export interface UpgradeSteps<Loaded> {
  /** Core's migrations the database lacks. */
  pendingCore: () => Promise<PendingMigrations>
  backup: UpgradeBackup
  /** Applies core's migrations. */
  migrateCore: () => Promise<void>
  /** Switches in the plugin packages staged for this SHADE, so the plugins load and migrate in their new versions. */
  switchStaged: () => Promise<void>
  /** Loads the plugins, applying their migrations after asking the same `backup` (`loadPlugins`' option); answers what it loaded and applied. */
  loadPlugins: () => Promise<{ loaded: Loaded, migrated: Readonly<Record<string, string[]>> }>
  /** Writes the history row: what was applied, with the loaded result for the versions and the backup taken before, or null. */
  record: (migrations: AppliedMigrations, loaded: Loaded, backupId: string | null) => Promise<void>
}

/** Runs an upgrade's steps in their order (see above) and answers what `loadPlugins` loaded. */
export async function upgradeInOrder<Loaded>(steps: UpgradeSteps<Loaded>): Promise<Loaded> {
  const pending = await steps.pendingCore()
  await steps.backup.before(pending)
  await steps.migrateCore()
  await steps.switchStaged()
  const { loaded, migrated } = await steps.loadPlugins()
  await steps.record({ core: pending.core, plugins: { ...migrated } }, loaded, steps.backup.taken())
  return loaded
}
