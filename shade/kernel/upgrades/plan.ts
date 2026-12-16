import { satisfiesVersion } from '../modules/compat.ts'
import { requirementProblems } from '../modules/requires.ts'
import { contractProblems, queuesAgain, type DataMigrationRecord } from './data-migrations.ts'
import { missingTags, type JournalEntry, type PendingMigrations } from './migrations.ts'

/*
 * The upgrade plan (decision 0004 point 6; decision 0002 point 9.2): what moving this instance to a target SHADE
 * version, with the modules it will run then, means, before anything changes. Pure: the caller reads the instance
 * (applied stamps, data migration rows, installed modules) and the target (its version, its journals, staged modules),
 * and the plan only compares. The heart of the update preview (U1) and of the native module's check before it switches
 * (decision 0005 point 7).
 */

/** A module as the plan needs it: its version, the SHADE versions it works with, what it requires and must find done. */
export interface PlanModule {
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
  /** The modules installed now. */
  modules: readonly PlanModule[]
  /** The stamps in the history tables: core's, and each module's by name. */
  applied: { core: readonly number[], modules: Readonly<Record<string, readonly number[]>> }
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
  /** Modules installed or updated with it (staged packages): they replace an installed one of the same name. */
  modules?: readonly PlanModule[]
}

/** What the upgrade means. */
export interface UpgradePlan {
  /** The migrations it will run: core's from the target's journal, and each module's that will run. */
  migrations: PendingMigrations
  /** Modules that will not fit and be left out at start: another SHADE range, or what they require missing or of another version. */
  modules: { name: string, version: string, problem: string }[]
  /** Data migrations not done: rows not `done`, and registered ones the database has not seen. */
  openDataMigrations: { id: string, version: number, state: string | null }[]
  /** `contractAfter` marks of the modules after the upgrade that are not met: installing them is refused until they are. */
  blocking: { module: string, version: string, problem: string }[]
  /** True when nothing would be left out and nothing blocks. */
  ready: boolean
}

/** What moving the instance in `state` to `target` means (see the top of this file). */
export function upgradePlan(target: UpgradeTarget, state: UpgradeState): UpgradePlan {
  const byName = new Map(state.modules.map(module => [module.name, module]))
  for (const module of target.modules ?? []) byName.set(module.name, module)
  const after = [...byName.values()]
  const appliedOf = (name: string) => new Set(state.applied.modules[name] ?? [])

  const migrations: PendingMigrations = { core: target.journal ? missingTags(target.journal, new Set(state.applied.core)) : [], modules: {} }
  for (const module of after) {
    const missing = module.journal ? missingTags(module.journal, appliedOf(module.name)) : []
    if (missing.length) migrations.modules[module.name] = missing
  }

  const modules: UpgradePlan['modules'] = []
  for (const module of after) {
    if (module.shade !== undefined && !satisfiesVersion(target.shade, module.shade)) modules.push({ name: module.name, version: module.version, problem: `works with SHADE ${module.shade}, not ${target.shade}` })
  }
  const outOfRange = new Set(modules.map(module => module.name))
  // A module left out for its range is not there for those that build on it, as at start.
  for (const { plugin: module, problem } of requirementProblems(after.filter(module => !outOfRange.has(module.name)), outOfRange)) {
    modules.push({ name: module, version: byName.get(module)?.version ?? '', problem })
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
  for (const module of after) {
    const firstInstall = appliedOf(module.name).size === 0
    for (const { problem } of contractProblems(module.name, module.contractAfter, state.dataMigrations, firstInstall)) blocking.push({ module: module.name, version: module.version, problem })
  }

  return { migrations, modules, openDataMigrations, blocking, ready: modules.length === 0 && blocking.length === 0 }
}
