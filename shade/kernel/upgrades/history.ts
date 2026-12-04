import { desc } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { advisoryLock } from '../db/locks.ts'
import { upgradeHistory, type AppliedMigrations } from './history.sql.ts'
import { kernelData } from '../data/module-data.ts'

/** A row of the upgrade history. */
export type UpgradeRecord = typeof upgradeHistory.$inferSelect

/** What a start that migrates reports: the versions it runs now, the migrations it applied, and who ran it. */
export interface UpgradeReport {
  shadeVersion: string
  modules: Readonly<Record<string, string>>
  migrations: AppliedMigrations
  ranBy: string
  /** The backup taken before its migrations, or null (none needed, or backups not set up). */
  backupId?: string | null
}

const sameVersions = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>) => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key])
}

/**
 * Writes a row of the upgrade history when anything changed since the last one: a migration applied, SHADE's version,
 * or a module installed, updated or removed. Returns the row, or null when nothing changed (a plain restart). Two
 * containers migrating at once write one row: the comparison runs under a lock.
 */
export async function recordUpgrade(db: Database, report: UpgradeReport): Promise<UpgradeRecord | null> {
  db = kernelData.db({ db })
  return db.transaction(async (tx) => {
    await advisoryLock(tx, 'upgrades.history')
    const [last] = await tx.select().from(upgradeHistory).orderBy(desc(upgradeHistory.ranAt)).limit(1)
    const applied = report.migrations.core.length > 0 || Object.values(report.migrations.modules).some(tags => tags.length > 0)
    if (last && !applied && last.shadeTo === report.shadeVersion && sameVersions(last.modulesTo, report.modules)) return null
    const migrations: AppliedMigrations = {
      core: report.migrations.core,
      modules: Object.fromEntries(Object.entries(report.migrations.modules).filter(([, tags]) => tags.length > 0))
    }
    const [row] = await tx.insert(upgradeHistory).values({
      shadeFrom: last?.shadeTo ?? null,
      shadeTo: report.shadeVersion,
      modulesFrom: last?.modulesTo ?? {},
      modulesTo: { ...report.modules },
      migrations,
      ranBy: report.ranBy,
      backupId: report.backupId ?? null
    }).returning()
    return row!
  })
}

/**
 * Why a site rebuilds after this upgrade, or null when it needn't (decision 0004 point 5): SHADE's version or a
 * module's changed (installed, updated or removed), so what frontends read or render may have changed. Not on the first
 * start (nothing was built from an earlier version) and not when only migrations ran. One line of at most 200
 * characters, as a rebuild keeps its reasons: "update: SHADE 0.1.0 to 0.2.0, shop 1.0.0 to 1.1.0".
 */
export function updateRebuildReason(row: UpgradeRecord): string | null {
  if (row.shadeFrom === null) return null
  const changes: string[] = []
  if (row.shadeFrom !== row.shadeTo) changes.push(`SHADE ${row.shadeFrom} to ${row.shadeTo}`)
  for (const [name, to] of Object.entries(row.modulesTo)) {
    const from = row.modulesFrom[name]
    if (from === undefined) changes.push(`${name} ${to} installed`)
    else if (from !== to) changes.push(`${name} ${from} to ${to}`)
  }
  for (const [name, from] of Object.entries(row.modulesFrom)) {
    if (!(name in row.modulesTo)) changes.push(`${name} ${from} removed`)
  }
  return changes.length ? `update: ${changes.join(', ')}`.slice(0, 200) : null
}

/** The upgrade history, newest first. */
export async function listUpgrades(db: Database, options: { limit?: number } = {}): Promise<UpgradeRecord[]> {
  db = kernelData.db({ db })
  return db.select().from(upgradeHistory).orderBy(desc(upgradeHistory.ranAt)).limit(options.limit ?? 50)
}
