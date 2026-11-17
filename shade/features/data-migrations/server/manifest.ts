import { like } from 'drizzle-orm'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { shortKeyProblem } from '../../../kernel/plugins/names.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { dataMigrationsTable } from './data-migrations.sql.ts'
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

registerManifestPart({
  key: 'dataMigrations',
  // Each `<name>: { version, run, pauseMs? }`. An untrusted plugin with migrations is refused: the part needs no capability it may have.
  validate: (plugin, problems) => {
    const value = plugin.dataMigrations
    if (value === undefined) return
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      problems.push('dataMigrations must be { <name>: { version, run } }')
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
    for (const [name, task] of Object.entries(plugin.dataMigrations ?? {})) {
      registerPluginDataMigration(plugin.name, name, task)
      registered.push(dataMigrationId(plugin.name, name))
    }
  }
})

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
  key: 'data-migrations',
  forget: async (tx, plugin) => ({
    dataMigrations: (await tx.delete(dataMigrationsTable).where(like(dataMigrationsTable.id, `${dataMigrationId(plugin, '')}%`)).returning({ id: dataMigrationsTable.id })).length
  })
})
