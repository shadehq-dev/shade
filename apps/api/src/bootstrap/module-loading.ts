import { join } from 'node:path'
import { dataMigrationRecords, modulePackagesForStart, revocationsAtStart, revocationsOf, type ErrorReport, type LoadedModulePackage } from '@shadestack/core/services'
import { contractProblems, moduleHasMigrated } from '@shadestack/core/upgrades'
import { loadDevModules, trustOf, withDevModules, withRequirementsMet, type ModuleTrust, type ShadeModule } from '@shadestack/core/installed'
import type { ModulePackageLeftOut } from '@shadestack/core/schema'
import type { Database } from '@shadestack/core/db'
import type { Config } from '../config.ts'
import { importModulePackages, moduleDeprecationWarnings, moduleExperimentalNotices, unpackModulePackages } from '../installed/module-packages.ts'
import { registerPackageImports } from '../installed/package-imports.ts'
import { log } from '@shadestack/core/services'

/** A trusted module loaded at start: its name, its folder, and the file that exports its manifest. */
export interface ModuleEntry {
  name: string
  dir: string
  entry: string
}

/** What this process learned of its modules at start, beside the modules themselves (the runtime's accessors). */
export interface ModulesAtStart {
  loadedPackages: Record<string, string>
  installedPackages: LoadedModulePackage[]
  leftOutPackages: Record<string, ModulePackageLeftOut>
  moduleTrust: Record<string, ModuleTrust>
  moduleEntries: ModuleEntry[]
  /** The revocations in force at this start (decision 0019 points 6.4 and 6.5, batch RS6b): the stored ones and the image's list. */
  revocations: { keys: string[], packages: string[] }
}

/** Before anything is loaded. */
export const NO_PLUGINS_AT_START: ModulesAtStart = { loadedPackages: {}, installedPackages: [], leftOutPackages: {}, moduleTrust: {}, moduleEntries: [], revocations: { keys: [], packages: [] } }

/**
 * The modules whose `contractAfter` names a data migration of their own that is not done at that version (decision
 * 0004 point 6.1), each with the first such problem; a module none of whose schema migrations ran (a first install)
 * has nothing to wait for. The database is read only when a module has marks.
 */
export async function unmetContracts<P extends Pick<ShadeModule, 'name' | 'version' | 'contractAfter'>>(db: Database, plugins: readonly P[]): Promise<{ plugin: P, problem: string }[]> {
  const marked = plugins.filter(plugin => plugin.contractAfter && Object.keys(plugin.contractAfter).length)
  if (!marked.length) return []
  const records = await dataMigrationRecords(db)
  const unmet: { plugin: P, problem: string }[] = []
  for (const plugin of marked) {
    const [problem] = contractProblems(plugin.name, plugin.contractAfter, records, !(await moduleHasMigrated(db, plugin.name)))
    if (problem) unmet.push({ plugin, problem: problem.problem })
  }
  return unmet
}

/** A module the loader left out, as an error for the log (`package:<name>`). */
function loadFailure(message: string): Error {
  return Object.assign(new Error(message), { name: 'ModuleLoadError' })
}

/**
 * The modules to start: the installed server packages (decision 0011) and, in development, the folders of
 * SHADE_DEV_MODULES, which join them or replace one of the same name. What is left out is said in the log and recorded
 * through `reportError`.
 */
export async function loadInstalledAndDevModules(
  config: Config,
  db: Database,
  reportError: (report: ErrorReport) => Promise<void>
): Promise<{ list: ShadeModule[], dirs: Record<string, string>, atStart: ModulesAtStart }> {
  /** A module or package left out: said in the log, and recorded in the error log. */
  const leaveOut = async (name: string, warning: string, message: string) => {
    log.warn(warning)
    await reportError({ source: `package:${name}`, plugin: name, error: loadFailure(message) })
  }
  // The revocations in force: the stored ones plus the image's signed list, applied at start (batch RS6b); a revoked
  // key's or hash's package is left out below, as a removed operator key's is.
  const revocations = revocationsOf(await revocationsAtStart({ db }, config.releaseKeys))
  const { packages, skipped, trust } = await modulePackagesForStart({ db }, config.trustedModuleKeys, { approvalsOn: config.moduleApprovals, releaseKeys: config.releaseKeys, revocations })
  for (const { name, detail } of skipped) await leaveOut(name, `not loading the ${name} package: ${detail}`, `The ${name} package was not loaded: ${detail}`)
  registerPackageImports([config.MODULE_PACKAGES_DIR])
  const unpacked = unpackModulePackages(packages, config.MODULE_PACKAGES_DIR)
  const { loaded: installed, refused } = await importModulePackages(unpacked)
  for (const { name, detail } of refused) await leaveOut(name, `not loading the ${name} package: ${detail}`, `The ${name} package was not loaded: ${detail}`)
  const dev = await loadDevModules(config.devModules)
  for (const { plugin, dir } of dev) log.info(`development: ${plugin.name} ${plugin.version} from ${dir}`)
  const withDev = withDevModules(installed.map(({ plugin }) => plugin), dev)
  const unmet: ({ name: string } & ModulePackageLeftOut)[] = []
  // A module whose `contractAfter` names a data migration of its own not done yet is left out (decision 0004 point
  // 6.1): installing refused it, so this is a development folder or a package stored before. Before its migrations run.
  const contracted = new Set<string>()
  for (const { plugin, problem } of await unmetContracts(db, withDev.plugins)) {
    await leaveOut(plugin.name, `not loading ${plugin.name}: ${problem}`, `The ${plugin.name} module was not loaded: ${problem}`)
    unmet.push({ name: plugin.name, version: plugin.version, reason: 'contract', detail: problem })
    contracted.add(plugin.name)
  }
  // A module whose required modules are missing, of another version, left out themselves or in a cycle is left out
  // too (decision 0012), so the rest still start; the loader would refuse the whole set.
  const met = withRequirementsMet(withDev.plugins.filter(plugin => !contracted.has(plugin.name)))
  for (const { plugin, problem } of met.leftOut) {
    await leaveOut(plugin.name, `not loading ${plugin.name}: ${problem}`, `The ${plugin.name} module was not loaded: ${problem}`)
    unmet.push({ name: plugin.name, version: plugin.version, reason: 'requires', detail: problem })
  }
  const running = installed.filter(({ plugin }) => !unmet.some(entry => entry.name === plugin.name))
  for (const { plugin } of running) log.info(`installed package: ${plugin.name} ${plugin.version}`)
  // Deprecated names of the SDK they use (decision 0012): they still work; the log names the module to move.
  const devLoaded = dev.filter(({ plugin }) => met.plugins.includes(plugin))
  for (const warning of moduleDeprecationWarnings([...running, ...devLoaded])) log.warn(warning)
  // Experimental manifest parts they set (decision 0012 point 6): they work, but may change in a minor version.
  for (const notice of moduleExperimentalNotices([...running, ...devLoaded])) log.info(notice)
  const dirs: Record<string, string> = { ...Object.fromEntries(running.map(({ plugin, dir }) => [plugin.name, dir])), ...withDev.dirs }
  // A folder's module is its module.ts, a package's its module.mjs (dev.ts, module-packages.ts).
  const fromFolder = new Set(Object.keys(withDev.dirs))
  const atStart: ModulesAtStart = {
    // The Modules screen says why (listModulePackages).
    leftOutPackages: Object.fromEntries([...skipped, ...refused, ...unmet].map(({ name, ...why }) => [name, why])),
    installedPackages: running.map(({ plugin, pkg, files, dir }) => ({ plugin, pkg, files, dir })),
    loadedPackages: Object.fromEntries(running.map(({ plugin }) => [plugin.name, plugin.version])),
    // Their trust, as worked out at this start (decision 0011): signed or approved packages, and a folder replaces a
    // package of the same name.
    moduleTrust: {
      ...Object.fromEntries(running.flatMap(({ plugin, pkg }) => trust[pkg.name] ? [[plugin.name, trust[pkg.name]!]] : [])),
      ...Object.fromEntries(devLoaded.flatMap(({ plugin, dir }) => {
        const folder = trustOf({ format: 3, file: {}, trustedKeys: config.trustedModuleKeys, releaseKeys: config.releaseKeys, approvals: [], approvalsOn: false, devFolder: dir })
        return folder ? [[plugin.name, folder]] : []
      }))
    },
    moduleEntries: met.plugins.flatMap(({ name }) => {
      const dir = dirs[name]
      return dir ? [{ name, dir, entry: join(dir, fromFolder.has(name) ? 'module.ts' : 'module.mjs') }] : []
    }),
    revocations
  }
  return { list: met.plugins, dirs, atStart }
}
