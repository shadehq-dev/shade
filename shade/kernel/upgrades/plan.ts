import { satisfiesVersion } from '../plugins/compat.ts'
import { requirementProblems } from '../plugins/requires.ts'
import { contractProblems, queuesAgain, type DataMigrationRecord } from './data-migrations.ts'
import { missingTags, type JournalEntry, type PendingMigrations } from './migrations.ts'

/*
 * The upgrade plan (decision 0002 point 6; decision 0049 point 9.2): what moving this instance to a target SHADE
 * version, with the plugins it will run then, means, before anything changes. Pure: the caller reads the instance
 * (applied stamps, data migration rows, installed plugins) and the target (its version, its journals, staged plugins),
 * and the plan only compares. The heart of the update preview (U1) and of the native module's check before it switches
 * (decision 0052 point 5).
 */

/** A plugin as the plan needs it: its version, the SHADE versions it works with, what it requires and must find done. */
export interface PlanPlugin {
  name: string
  version: string
  /** Its `shade` range; absent: any. */
  shade?: string
  requires?: Readonly<Record<string, string>>
  contractAfter?: Readonly<Record<string, number>>
  /** Its schema migrations, from its journal; absent: none. */
  journal?: readonly JournalEntry[]
}

/** Where the instance is now. */
export interface UpgradeState {
  /** The plugins installed now. */
  plugins: readonly PlanPlugin[]
  /** The stamps in the history tables: core's, and each plugin's by name. */
  applied: { core: readonly number[], plugins: Readonly<Record<string, readonly number[]>> }
  /** The data migrations' rows (`data_migrations`). */
  dataMigrations: readonly DataMigrationRecord[]
  /** The data migrations this image registers, by id → version: those the database has not seen yet are open too. */
  registered?: Readonly<Record<string, number>>
}

/** Where the instance goes. */
export interface UpgradeTarget {
  /** SHADE's version after the upgrade. */
  shade: string
  /** Its core migrations, from its journal; absent: the plan lists none. */
  journal?: readonly JournalEntry[]
  /** Plugins installed or updated with it (staged packages): they replace an installed one of the same name. */
  plugins?: readonly PlanPlugin[]
}

/** What the upgrade means. */
export interface UpgradePlan {
  /** The migrations it will run: core's from the target's journal, and each plugin's that will run. */
  migrations: PendingMigrations
  /** Plugins that will not fit and be left out at start: another SHADE range, or what they require missing or of another version. */
  plugins: { name: string, version: string, problem: string }[]
  /** Data migrations not done: rows not `done`, and registered ones the database has not seen. */
  openDataMigrations: { id: string, version: number, state: string | null }[]
  /** `contractAfter` marks of the plugins after the upgrade that are not met: installing them is refused until they are. */
  blocking: { plugin: string, version: string, problem: string }[]
  /** True when nothing would be left out and nothing blocks. */
  ready: boolean
}

/** What moving the instance in `state` to `target` means (see the top of this file). */
export function upgradePlan(target: UpgradeTarget, state: UpgradeState): UpgradePlan {
  const byName = new Map(state.plugins.map(plugin => [plugin.name, plugin]))
  for (const plugin of target.plugins ?? []) byName.set(plugin.name, plugin)
  const after = [...byName.values()]
  const appliedOf = (name: string) => new Set(state.applied.plugins[name] ?? [])

  const migrations: PendingMigrations = { core: target.journal ? missingTags(target.journal, new Set(state.applied.core)) : [], plugins: {} }
  for (const plugin of after) {
    const missing = plugin.journal ? missingTags(plugin.journal, appliedOf(plugin.name)) : []
    if (missing.length) migrations.plugins[plugin.name] = missing
  }

  const plugins: UpgradePlan['plugins'] = []
  for (const plugin of after) {
    if (plugin.shade !== undefined && !satisfiesVersion(target.shade, plugin.shade)) plugins.push({ name: plugin.name, version: plugin.version, problem: `works with SHADE ${plugin.shade}, not ${target.shade}` })
  }
  const outOfRange = new Set(plugins.map(plugin => plugin.name))
  // A plugin left out for its range is not there for those that build on it, as at start.
  for (const { plugin, problem } of requirementProblems(after.filter(plugin => !outOfRange.has(plugin.name)), outOfRange)) {
    plugins.push({ name: plugin, version: byName.get(plugin)?.version ?? '', problem })
  }

  const open = new Map<string, UpgradePlan['openDataMigrations'][number]>()
  for (const record of state.dataMigrations) if (record.state !== 'done') open.set(record.id, { id: record.id, version: record.version, state: record.state })
  // A registered one the database has not seen, or holds at a lower version, runs (again) once the worker starts.
  const stored = new Map(state.dataMigrations.map(record => [record.id, record.version]))
  for (const [id, version] of Object.entries(state.registered ?? {})) {
    if (queuesAgain(version, stored.get(id))) open.set(id, { id, version, state: null })
  }
  const openDataMigrations = [...open.values()].sort((a, b) => a.id.localeCompare(b.id))

  const blocking: UpgradePlan['blocking'] = []
  for (const plugin of after) {
    const firstInstall = appliedOf(plugin.name).size === 0
    for (const { problem } of contractProblems(plugin.name, plugin.contractAfter, state.dataMigrations, firstInstall)) blocking.push({ plugin: plugin.name, version: plugin.version, problem })
  }

  return { migrations, plugins, openDataMigrations, blocking, ready: plugins.length === 0 && blocking.length === 0 }
}
