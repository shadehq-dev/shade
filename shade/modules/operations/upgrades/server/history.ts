import type { ServiceContext } from '../../../../kernel/context.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { listUpgrades, type UpgradeRecord } from '../../../../kernel/upgrades/history.ts'
import type { UpgradeView } from '../shared/release.ts'
import { db } from './data.ts'

/*
 * The update history on Settings, Updates (decision 0004 point 6, batch UP1): the kernel's `upgrade_history`, newest
 * first. Each row: SHADE's version before and after, the modules that changed, the migrations applied, the backup
 * taken before them, and the container that ran it.
 */

/** The modules whose version differs between two rows' maps, by name. */
export function changedModules(from: Readonly<Record<string, string>>, to: Readonly<Record<string, string>>): UpgradeView['modules'] {
  const names = [...new Set([...Object.keys(from), ...Object.keys(to)])].sort()
  return names.filter(name => from[name] !== to[name]).map(name => ({ name, from: from[name] ?? null, to: to[name] ?? null }))
}

const viewOf = (row: UpgradeRecord): UpgradeView => ({
  id: row.id,
  shadeFrom: row.shadeFrom,
  shadeTo: row.shadeTo,
  modules: changedModules(row.modulesFrom, row.modulesTo),
  migrations: row.migrations,
  backupId: row.backupId,
  ranBy: row.ranBy,
  ranAt: row.ranAt.toISOString()
})

/** The last 50 upgrades, newest first. Permission: `upgrades.read`. */
export async function listUpgradeHistory(ctx: ServiceContext): Promise<UpgradeView[]> {
  assertCan(ctx.actor, 'upgrades.read')
  return (await listUpgrades(db(ctx))).map(viewOf)
}
