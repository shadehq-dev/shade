import type { ServiceContext } from '../context.ts'
import { createRegistry } from '../registry.ts'

/*
 * Data migrations, the copy step of expand and contract (decision 0004 point 6.1; decision 0002 point 9.2): their
 * types, registry and version rule, in the kernel, named as data migrations. The runner is beside them
 * (`data-migration-runner.ts`, on the kernel's queue); it and the stored names keep "data migration" (the part
 * `data-migrations` with Settings' card, the table `data_migrations`, the queue `data-migrations.run`, audit actions, the ids).
 *
 * - A task is registered in code: core's with `registerDataMigration` (id `core:<name>`), a trusted plugin's through its
 *   manifest part `dataMigrations` (id `<plugin>:<name>`). Each has a whole-number `version` and a `run` that does
 *   one batch.
 * - The version rule (`queuesAgain`, `batchVersion`): a task the database has not seen, or holds at a lower version,
 *   runs (again, from the beginning); a database holding a higher version (an older image beside a newer one) is left
 *   alone, and a batch queued for another version than this image's waits or is skipped.
 * - A plugin's later version may require one of its data migrations done first (`contractAfter`, `contractProblems`).
 */

/** What one batch did: where it ended, whether the task is done, how many rows it did and, if it knows, how many there are. */
export interface DataMigrationBatch {
  /** Where the next batch starts: any JSON value; ignored once `done`. */
  cursor: unknown
  done: boolean
  processed: number
  total?: number
}

/** A batch's input: where the last batch ended (null for the first) and a signal that aborts when the worker stops. */
export interface DataMigrationInput {
  cursor: unknown
  signal: AbortSignal
}

/** A data migration: core's (`registerDataMigration`) or a trusted plugin's (manifest part `dataMigrations`). */
export interface DataMigration {
  /** A whole number from 1. A higher one runs the task again from the beginning. */
  version: number
  /** One batch, in a transaction (`ctx.db`) with the task's row; throws to be tried again. */
  run: (ctx: ServiceContext, input: DataMigrationInput) => Promise<DataMigrationBatch>
  /** The wait before the next batch, 0–60000 ms; 1000 by default. */
  pauseMs?: number
}

/** A registered task and the plugin it belongs to (null for core's). */
export interface RegisteredDataMigration {
  plugin: string | null
  task: DataMigration
}

const tasks = createRegistry<RegisteredDataMigration>('data migration', 'refuse')

/** The task's id for core's own (`core:<name>`) or a plugin's (`<plugin>:<name>`). */
export const dataMigrationId = (owner: string | null, name: string) => `${owner ?? 'core'}:${name}`

/** Registers one of core's tasks (at import, beside the migration it follows). */
export function registerDataMigration(name: string, task: DataMigration): void {
  tasks.register(dataMigrationId(null, name), { plugin: null, task })
}

/** Registers a plugin's task (the `dataMigrations` manifest part). */
export function registerPluginDataMigration(plugin: string, name: string, task: DataMigration): void {
  tasks.register(dataMigrationId(plugin, name), { plugin, task })
}

/** Forgets a task: the plugins' when the catalog loads again, a test's own. */
export function unregisterDataMigration(id: string): void {
  tasks.unregister(id)
}

/** The ids of the tasks registered in this process. */
export const dataMigrationIds = (): string[] => tasks.names()

/** A registered task by id, or undefined. */
export const registeredDataMigration = (id: string): RegisteredDataMigration | undefined => tasks.get(id)

/** Every registered task with its id. */
export const registeredDataMigrations = (): [string, RegisteredDataMigration][] => [...tasks.entries()]

/**
 * Whether a registered task runs (again, from the beginning) against what the database holds of it: when the database
 * has no row for it, or one at a lower version. A higher stored version is an older image beside a newer one: left alone.
 */
export function queuesAgain(registeredVersion: number, storedVersion: number | undefined): boolean {
  return storedVersion === undefined || registeredVersion > storedVersion
}

/**
 * What a container does with a batch queued for `jobVersion` of a task it has at `registeredVersion`: `run` it, `skip`
 * it (this image has a newer version, which its start queues) or leave it for `later` (this image's is older: a
 * rolling update, so a container of the newer image takes it).
 */
export function batchVersion(registeredVersion: number, jobVersion: number): 'run' | 'skip' | 'later' {
  if (registeredVersion > jobVersion) return 'skip'
  return registeredVersion < jobVersion ? 'later' : 'run'
}

/** A data migration's state (decision 0004 point 6.1). */
export const DATA_MIGRATION_STATES = ['pending', 'running', 'done', 'failed', 'paused'] as const
export type DataMigrationState = (typeof DATA_MIGRATION_STATES)[number]

/** A data migration's row as the database holds it: its id, version and state. */
export interface DataMigrationRecord {
  id: string
  version: number
  state: string
}

/** A `contractAfter` mark not met: the migration's short name, the version it needs, and the words for it. */
export interface ContractProblem {
  name: string
  version: number
  problem: string
}

/**
 * Which of a plugin's `contractAfter` marks (its own data migrations by short name → the version that must be done)
 * are not met by `records`: a mark is met when its row is `done` at that version or a higher one. A plugin none of
 * whose schema migrations ran yet (`firstInstall`) has no data of its own to wait for. The words name the migration,
 * the version it needs and what the database holds.
 */
export function contractProblems(plugin: string, marks: Readonly<Record<string, number>> | undefined, records: readonly DataMigrationRecord[], firstInstall: boolean): ContractProblem[] {
  if (!marks || firstInstall) return []
  const byId = new Map(records.map(record => [record.id, record]))
  const problems: ContractProblem[] = []
  for (const [name, version] of Object.entries(marks)) {
    const record = byId.get(dataMigrationId(plugin, name))
    if (record && record.state === 'done' && record.version >= version) continue
    const now = record ? `version ${record.version} is ${record.state}` : 'it never ran'
    problems.push({ name, version, problem: `its data migration ${name} must be done at version ${version} or later first (${now})` })
  }
  return problems
}

/** The problems with a manifest's `contractAfter`: `{ <name>: <version> }`, short names, whole versions from 1. */
export function contractAfterShapeProblems(value: unknown): string[] {
  if (value === undefined) return []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['contractAfter must be { <data migration name>: <version> }']
  const problems: string[] = []
  for (const [name, version] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) || name.length > 40) problems.push(`contractAfter names "${name}", which is not a data migration's short name (lowercase letters, digits and dashes)`)
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) problems.push(`contractAfter's ${name} must be a whole version from 1`)
  }
  return problems
}
