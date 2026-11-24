import { desc } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { advisoryLock } from '../db/locks.ts'
import { upgradeHistory, type AppliedMigrations } from './history.sql.ts'

/** A row of the upgrade history. */
export type UpgradeRecord = typeof upgradeHistory.$inferSelect

/** What a start that migrates reports: the versions it runs now, the migrations it applied, and who ran it. */
export interface UpgradeReport {
  shadeVersion: string
  plugins: Readonly<Record<string, string>>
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
 * or a plugin installed, updated or removed. Returns the row, or null when nothing changed (a plain restart). Two
 * containers migrating at once write one row: the comparison runs under a lock.
 */
export async function recordUpgrade(db: Database, report: UpgradeReport): Promise<UpgradeRecord | null> {
  return db.transaction(async (tx) => {
    await advisoryLock(tx, 'upgrades.history')
    const [last] = await tx.select().from(upgradeHistory).orderBy(desc(upgradeHistory.ranAt)).limit(1)
    const applied = report.migrations.core.length > 0 || Object.values(report.migrations.plugins).some(tags => tags.length > 0)
    if (last && !applied && last.shadeTo === report.shadeVersion && sameVersions(last.pluginsTo, report.plugins)) return null
    const migrations: AppliedMigrations = {
      core: report.migrations.core,
      plugins: Object.fromEntries(Object.entries(report.migrations.plugins).filter(([, tags]) => tags.length > 0))
    }
    const [row] = await tx.insert(upgradeHistory).values({
      shadeFrom: last?.shadeTo ?? null,
      shadeTo: report.shadeVersion,
      pluginsFrom: last?.pluginsTo ?? {},
      pluginsTo: { ...report.plugins },
      migrations,
      ranBy: report.ranBy,
      backupId: report.backupId ?? null
    }).returning()
    return row!
  })
}

/** The upgrade history, newest first. */
export async function listUpgrades(db: Database, options: { limit?: number } = {}): Promise<UpgradeRecord[]> {
  return db.select().from(upgradeHistory).orderBy(desc(upgradeHistory.ranAt)).limit(options.limit ?? 50)
}
