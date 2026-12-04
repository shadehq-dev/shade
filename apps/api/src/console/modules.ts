/**
 * The installed modules, for a console command that reads or writes what they declare (their collections and settings:
 * `export --content`, `import --content`), loaded as the API loads them but without starting anything: no migrations,
 * no routes served, no processes, and no sandbox. An untrusted module's manifest is registered as at start; calling its
 * code (a route, an event, its health check) throws, since the sandbox runs only in the API.
 *
 * A module that could not be loaded, or that is switched on but not installed here, is named in `leftOut`: what it
 * declares would be missing, so the commands refuse.
 */
import { eq } from 'drizzle-orm'
import { listUntrustedModuleRows, log, untrustedModuleOf } from '@shadestack/core/services'
import { plugins as modulesTable } from '@shadestack/core/tables'
import { loadModules, moduleMigrationSources, setUntrustedModules, type ShadeModule } from '@shadestack/core/installed'
import type { Database } from '@shadestack/core/db'
import type { MigrationSources } from '@shadestack/core/upgrades'
import { loadInstalledAndDevModules } from '../bootstrap/module-loading.ts'
import type { Config } from '../config.ts'

const noSandbox = () => {
  throw new Error('An untrusted plugin\'s code runs only in the API, not in the console')
}

/** What the console loaded: the modules, the names of those left out, and where the trusted ones keep their migrations. */
export interface ConsoleModules {
  loaded: readonly ShadeModule[]
  leftOut: string[]
  migrations: NonNullable<MigrationSources['plugins']>
}

/** Loads every installed module; resolves to what it loaded and the names of those that could not be loaded or are on but not installed. */
export async function loadConsoleModules(config: Config, db: Database): Promise<ConsoleModules> {
  const leftOut: string[] = []
  const { list, dirs, atStart } = await loadInstalledAndDevModules(config, db, async (report) => {
    if (report.plugin) leftOut.push(report.plugin)
  })
  for (const name of Object.keys(atStart.leftOutPackages)) if (!leftOut.includes(name)) leftOut.push(name)
  const loaded = await loadModules(list, { db, migrate: false, moduleDirs: dirs })
  const accepted: ShadeModule[] = []
  for (const row of await listUntrustedModuleRows({ db })) {
    try {
      const plugin = untrustedModuleOf(row, { route: noSandbox, event: noSandbox, health: noSandbox, schedule: noSandbox })
      setUntrustedModules([...accepted, plugin])
      accepted.push(plugin)
    } catch (error) {
      log.warn(`the untrusted ${row.name} plugin cannot be loaded`, { error })
      leftOut.push(row.name)
    }
  }
  setUntrustedModules(accepted)
  const here = new Set([...loaded.plugins, ...accepted].map(plugin => plugin.name))
  for (const { name } of await db.select({ name: modulesTable.name }).from(modulesTable).where(eq(modulesTable.enabled, true))) {
    if (!here.has(name) && !leftOut.includes(name)) leftOut.push(name)
  }
  return { loaded: [...loaded.plugins, ...accepted], leftOut, migrations: moduleMigrationSources(loaded.plugins, { moduleDirs: dirs }) }
}
