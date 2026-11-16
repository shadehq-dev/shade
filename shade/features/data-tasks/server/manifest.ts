import { like } from 'drizzle-orm'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { shortKeyProblem } from '../../../kernel/plugins/names.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { dataTasks } from './data-tasks.sql.ts'
import { contractAfterShapeProblems, dataMigrationId, registerPluginDataMigration, unregisterDataMigration, type DataMigration } from '../../../kernel/upgrades/data-migrations.ts'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The plugin's data migrations (decision 0002 point 6.1; decision 0049 point 9.2), by short name: work on its stored
     * data done once on the worker, a batch at a time, such as filling a column its migration added. Trusted plugins
     * only. The admin calls them background tasks.
     * `dataMigrations: { prices: { version: 1, run: async (ctx, { cursor, signal }) => ({ cursor, done, processed, total }) } }`;
     * a higher `version` runs the migration again from the beginning; `pauseMs` (0–60000, default 1000) waits between batches.
     */
    dataMigrations?: Readonly<Record<string, DataMigration>>
    /** @deprecated Use `dataMigrations`, the same part under its earlier name (decision 0049 point 9.2). */
    dataTasks?: Readonly<Record<string, DataMigration>>
    /**
     * The plugin's own data migrations that must be done before this version runs (decision 0002 point 6.1; decision
     * 0049 point 9.2), by short name → the version: `contractAfter: { prices: 2 }` in the release that removes what
     * `prices` copied. Installing the package is refused, and the API leaves it out at start, until that migration is
     * done at that version or a later one; a first install has nothing to wait for. Written into the signed package by
     * `shade-plugin build`. Trusted plugins only.
     */
    contractAfter?: Readonly<Record<string, number>>
  }
}

/** The longest wait between batches a task may ask for. */
const PAUSE_MAX_MS = 60_000

/** The plugins' migrations registered by the last load, so a new load forgets them. */
let registered: string[] = []

/**
 * A plugin's data migrations, under the part's name or its earlier one (`dataTasks`, decision 0049 point 9.2), with
 * the key they were found under for the problems' words. Stored names keep "data task" (`data_tasks`, the queue).
 */
function migrationsOf(plugin: ShadePlugin): { key: 'dataMigrations' | 'dataTasks', value: unknown } | undefined {
  const { dataMigrations, dataTasks } = plugin as { dataMigrations?: unknown, dataTasks?: unknown }
  if (dataMigrations !== undefined) return { key: 'dataMigrations', value: dataMigrations }
  return dataTasks === undefined ? undefined : { key: 'dataTasks', value: dataTasks }
}

registerManifestPart({
  key: 'dataMigrations',
  // Each `<name>: { version, run, pauseMs? }`. An untrusted plugin with migrations (under either name) is refused: the part needs no capability it may have.
  validate: (plugin, problems) => {
    const found = migrationsOf(plugin)
    if (!found) return
    if (found.key === 'dataMigrations' && (plugin as { dataTasks?: unknown }).dataTasks !== undefined) {
      problems.push('declare dataMigrations only: dataTasks is its earlier name')
      return
    }
    const { key, value } = found
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      problems.push(`${key} must be { <name>: { version, run } }`)
      return
    }
    for (const [name, migration] of Object.entries(value as Record<string, unknown>)) {
      const problem = shortKeyProblem('data migration', name)
      if (problem) problems.push(problem)
      const m = migration as Record<string, unknown> | null
      if (!m || typeof m !== 'object' || typeof m.run !== 'function' || typeof m.version !== 'number' || !Number.isSafeInteger(m.version) || m.version < 1) {
        problems.push(`data migration "${name}" must be { version, run(ctx, { cursor, signal }) }, its version a whole number from 1`)
        continue
      }
      if (m.pauseMs !== undefined && (typeof m.pauseMs !== 'number' || !Number.isSafeInteger(m.pauseMs) || m.pauseMs < 0 || m.pauseMs > PAUSE_MAX_MS)) problems.push(`data migration "${name}" has a pauseMs that is not a whole number from 0 to ${PAUSE_MAX_MS}`)
      const extra = Object.keys(m).filter(key => !['version', 'run', 'pauseMs'].includes(key))
      if (extra.length) problems.push(`data migration "${name}" has keys SHADE does not know: ${extra.join(', ')}`)
    }
  },
  reset: () => {
    for (const id of registered) unregisterDataMigration(id)
    registered = []
  },
  register: (plugin) => {
    for (const [name, task] of Object.entries((migrationsOf(plugin)?.value ?? {}) as Readonly<Record<string, DataMigration>>)) {
      registerPluginDataMigration(plugin.name, name, task)
      registered.push(dataMigrationId(plugin.name, name))
    }
  }
})

// The earlier name, known so a plugin that still uses it loads; `dataMigrations` above checks and registers it.
registerManifestPart({ key: 'dataTasks' })

// What must be done before this version runs; an untrusted plugin has none (`untrustedPartProblems`).
registerManifestPart({
  key: 'contractAfter',
  validate: (plugin, problems) => {
    problems.push(...contractAfterShapeProblems(plugin.contractAfter))
  }
})

// Uninstalling a plugin forgets its tasks' rows: installed again, its tasks run again. Its batches still queued are
// skipped, as their tasks are no longer registered.
registerPluginOwnedData({
  key: 'data-tasks',
  forget: async (tx, plugin) => ({
    dataTasks: (await tx.delete(dataTasks).where(like(dataTasks.id, `${dataMigrationId(plugin, '')}%`)).returning({ id: dataTasks.id })).length
  })
})
