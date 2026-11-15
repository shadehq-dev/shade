import { join } from 'node:path'
import { dataTaskRecords, pluginPackagesForStart, type ErrorReport, type LoadedPluginPackage } from '@shadestack/core/services'
import { contractProblems, pluginHasMigrated } from '@shadestack/core/upgrades'
import { loadDevPlugins, trustOf, withDevPlugins, withRequirementsMet, type PluginTrust, type ShadePlugin } from '@shadestack/core/plugins'
import type { PluginPackageLeftOut } from '@shadestack/core/schema'
import type { Database } from '@shadestack/core/db'
import type { Config } from '../config.ts'
import { importPluginPackages, pluginDeprecationWarnings, pluginExperimentalNotices, unpackPluginPackages } from '../plugins/plugin-packages.ts'
import { registerPluginModules } from '../plugins/plugin-modules.ts'
import { log } from '@shadestack/core/services'

/** A trusted plugin loaded at start: its name, its folder, and the file that exports its manifest. */
export interface PluginEntry {
  name: string
  dir: string
  entry: string
}

/** What this process learned of its plugins at start, beside the plugins themselves (the runtime's accessors). */
export interface PluginsAtStart {
  loadedPackages: Record<string, string>
  installedPackages: LoadedPluginPackage[]
  leftOutPackages: Record<string, PluginPackageLeftOut>
  pluginTrust: Record<string, PluginTrust>
  pluginEntries: PluginEntry[]
}

/** Before anything is loaded. */
export const NO_PLUGINS_AT_START: PluginsAtStart = { loadedPackages: {}, installedPackages: [], leftOutPackages: {}, pluginTrust: {}, pluginEntries: [] }

/**
 * The plugins whose `contractAfter` names a data migration of their own that is not done at that version (decision
 * 0002 point 6.1), each with the first such problem; a plugin none of whose schema migrations ran (a first install)
 * has nothing to wait for. The database is read only when a plugin has marks.
 */
export async function unmetContracts<P extends Pick<ShadePlugin, 'name' | 'version' | 'contractAfter'>>(db: Database, plugins: readonly P[]): Promise<{ plugin: P, problem: string }[]> {
  const marked = plugins.filter(plugin => plugin.contractAfter && Object.keys(plugin.contractAfter).length)
  if (!marked.length) return []
  const records = await dataTaskRecords(db)
  const unmet: { plugin: P, problem: string }[] = []
  for (const plugin of marked) {
    const [problem] = contractProblems(plugin.name, plugin.contractAfter, records, !(await pluginHasMigrated(db, plugin.name)))
    if (problem) unmet.push({ plugin, problem: problem.problem })
  }
  return unmet
}

/** A plugin the loader left out, as an error for the log (`plugin:<name>`). */
function loadFailure(message: string): Error {
  return Object.assign(new Error(message), { name: 'PluginLoadError' })
}

/**
 * The plugins to start: the installed server packages (decision 0007) and, in development, the folders of
 * SHADE_DEV_PLUGINS, which join them or replace one of the same name. What is left out is said in the log and recorded
 * through `reportError` (without hooks: they wait for the plugins to load).
 */
export async function loadInstalledAndDevPlugins(
  config: Config,
  db: Database,
  reportError: (report: ErrorReport, options: { hooks: false }) => Promise<void>
): Promise<{ list: ShadePlugin[], dirs: Record<string, string>, atStart: PluginsAtStart }> {
  /** A plugin or package left out: said in the log, and recorded in the error log. */
  const leaveOut = async (name: string, warning: string, message: string) => {
    log.warn(warning)
    await reportError({ source: `plugin:${name}`, plugin: name, error: loadFailure(message) }, { hooks: false })
  }
  const { packages, skipped, trust } = await pluginPackagesForStart(db, config.trustedPluginKeys, { approvalsOn: config.pluginApprovals })
  for (const { name, detail } of skipped) await leaveOut(name, `not loading the ${name} package: ${detail}`, `The ${name} package was not loaded: ${detail}`)
  registerPluginModules([config.PLUGIN_PACKAGES_DIR])
  const unpacked = unpackPluginPackages(packages, config.PLUGIN_PACKAGES_DIR)
  const { loaded: installed, refused } = await importPluginPackages(unpacked)
  for (const { name, detail } of refused) await leaveOut(name, `not loading the ${name} package: ${detail}`, `The ${name} package was not loaded: ${detail}`)
  const dev = await loadDevPlugins(config.devPlugins)
  for (const { plugin, dir } of dev) log.info(`development: ${plugin.name} ${plugin.version} from ${dir}`)
  const withDev = withDevPlugins(installed.map(({ plugin }) => plugin), dev)
  const unmet: ({ name: string } & PluginPackageLeftOut)[] = []
  // A plugin whose `contractAfter` names a data migration of its own not done yet is left out (decision 0002 point
  // 6.1): installing refused it, so this is a development folder or a package stored before. Before its migrations run.
  const contracted = new Set<string>()
  for (const { plugin, problem } of await unmetContracts(db, withDev.plugins)) {
    await leaveOut(plugin.name, `not loading ${plugin.name}: ${problem}`, `The ${plugin.name} plugin was not loaded: ${problem}`)
    unmet.push({ name: plugin.name, version: plugin.version, reason: 'contract', detail: problem })
    contracted.add(plugin.name)
  }
  // A plugin whose required plugins are missing, of another version, left out themselves or in a cycle is left out
  // too (decision 0009), so the rest still start; the loader would refuse the whole set.
  const met = withRequirementsMet(withDev.plugins.filter(plugin => !contracted.has(plugin.name)))
  for (const { plugin, problem } of met.leftOut) {
    await leaveOut(plugin.name, `not loading ${plugin.name}: ${problem}`, `The ${plugin.name} plugin was not loaded: ${problem}`)
    unmet.push({ name: plugin.name, version: plugin.version, reason: 'requires', detail: problem })
  }
  const running = installed.filter(({ plugin }) => !unmet.some(entry => entry.name === plugin.name))
  for (const { plugin } of running) log.info(`installed package: ${plugin.name} ${plugin.version}`)
  // Deprecated names of the SDK they use (decision 0009): they still work; the log names the plugin to move.
  const devLoaded = dev.filter(({ plugin }) => met.plugins.includes(plugin))
  for (const warning of pluginDeprecationWarnings([...running, ...devLoaded])) log.warn(warning)
  // Experimental manifest parts they set (decision 0009 point 6): they work, but may change in a minor version.
  for (const notice of pluginExperimentalNotices([...running, ...devLoaded])) log.info(notice)
  const dirs: Record<string, string> = { ...Object.fromEntries(running.map(({ plugin, dir }) => [plugin.name, dir])), ...withDev.dirs }
  // A folder's plugin is its plugin.ts, a package's its plugin.mjs (dev.ts, plugin-packages.ts).
  const fromFolder = new Set(Object.keys(withDev.dirs))
  const atStart: PluginsAtStart = {
    // The Plugins screen says why (listPluginPackages).
    leftOutPackages: Object.fromEntries([...skipped, ...refused, ...unmet].map(({ name, ...why }) => [name, why])),
    installedPackages: running.map(({ plugin, pkg }) => ({ plugin, pkg })),
    loadedPackages: Object.fromEntries(running.map(({ plugin }) => [plugin.name, plugin.version])),
    // Their trust, as worked out at this start (decision 0007): signed or approved packages, and a folder replaces a
    // package of the same name.
    pluginTrust: {
      ...Object.fromEntries(running.flatMap(({ plugin, pkg }) => trust[pkg.name] ? [[plugin.name, trust[pkg.name]!]] : [])),
      ...Object.fromEntries(devLoaded.flatMap(({ plugin, dir }) => {
        const folder = trustOf({ format: 2, file: {}, trustedKeys: config.trustedPluginKeys, approvals: [], approvalsOn: false, devFolder: dir })
        return folder ? [[plugin.name, folder]] : []
      }))
    },
    pluginEntries: met.plugins.flatMap(({ name }) => {
      const dir = dirs[name]
      return dir ? [{ name, dir, entry: join(dir, fromFolder.has(name) ? 'plugin.ts' : 'plugin.mjs') }] : []
    })
  }
  return { list: met.plugins, dirs, atStart }
}
