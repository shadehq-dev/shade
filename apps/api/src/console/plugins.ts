/**
 * The installed plugins, for a console command that reads or writes what they declare (their collections and settings:
 * `export --content`, `import --content`), loaded as the API loads them but without starting anything: no migrations,
 * no routes served, no processes, and no sandbox. An untrusted plugin's manifest is registered as at start; calling its
 * code (a route, an event, its health check) throws, since the sandbox runs only in the API.
 *
 * A plugin that could not be loaded, or that is switched on but not installed here, is named in `leftOut`: what it
 * declares would be missing, so the commands refuse.
 */
import { eq } from 'drizzle-orm'
import { listUntrustedPluginRows, log, untrustedPluginOf } from '@shadestack/core/services'
import { plugins as pluginsTable } from '@shadestack/core/tables'
import { loadPlugins, pluginMigrationSources, setUntrustedPlugins, type ShadePlugin } from '@shadestack/core/plugins'
import type { Database } from '@shadestack/core/db'
import type { MigrationSources } from '@shadestack/core/upgrades'
import { loadInstalledAndDevPlugins } from '../bootstrap/plugin-loading.ts'
import type { Config } from '../config.ts'

const noSandbox = () => {
  throw new Error('An untrusted plugin\'s code runs only in the API, not in the console')
}

/** What the console loaded: the plugins, the names of those left out, and where the trusted ones keep their migrations. */
export interface ConsolePlugins {
  loaded: readonly ShadePlugin[]
  leftOut: string[]
  migrations: NonNullable<MigrationSources['plugins']>
}

/** Loads every installed plugin; resolves to what it loaded and the names of those that could not be loaded or are on but not installed. */
export async function loadConsolePlugins(config: Config, db: Database): Promise<ConsolePlugins> {
  const leftOut: string[] = []
  const { list, dirs, atStart } = await loadInstalledAndDevPlugins(config, db, async (report) => {
    if (report.plugin) leftOut.push(report.plugin)
  })
  for (const name of Object.keys(atStart.leftOutPackages)) if (!leftOut.includes(name)) leftOut.push(name)
  const loaded = await loadPlugins(list, { db, migrate: false, pluginDirs: dirs })
  const accepted: ShadePlugin[] = []
  for (const row of await listUntrustedPluginRows({ db })) {
    try {
      const plugin = untrustedPluginOf(row, { route: noSandbox, event: noSandbox, health: noSandbox, schedule: noSandbox })
      setUntrustedPlugins([...accepted, plugin])
      accepted.push(plugin)
    } catch (error) {
      log.warn(`the untrusted ${row.name} plugin cannot be loaded`, { error })
      leftOut.push(row.name)
    }
  }
  setUntrustedPlugins(accepted)
  const here = new Set([...loaded.plugins, ...accepted].map(plugin => plugin.name))
  for (const { name } of await db.select({ name: pluginsTable.name }).from(pluginsTable).where(eq(pluginsTable.enabled, true))) {
    if (!here.has(name) && !leftOut.includes(name)) leftOut.push(name)
  }
  return { loaded: [...loaded.plugins, ...accepted], leftOut, migrations: pluginMigrationSources(loaded.plugins, { pluginDirs: dirs }) }
}
