import { like } from 'drizzle-orm'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { shortKeyProblem } from '../../../kernel/plugins/names.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { dataTasks } from './data-tasks.sql.ts'
import { dataTaskId, registerPluginDataTask, unregisterDataTask, type DataTask } from './tasks.ts'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The plugin's background data tasks (decision 0002 point 6.1), by short name: work on its stored data done once on
     * the worker, a batch at a time, such as filling a column its migration added. Trusted plugins only.
     * `dataTasks: { prices: { version: 1, run: async (ctx, { cursor, signal }) => ({ cursor, done, processed, total }) } }`;
     * a higher `version` runs the task again from the beginning; `pauseMs` (0–60000, default 1000) waits between batches.
     */
    dataTasks?: Readonly<Record<string, DataTask>>
  }
}

/** The longest wait between batches a task may ask for. */
const PAUSE_MAX_MS = 60_000

/** The plugins' tasks registered by the last load, so a new load forgets them. */
let registered: string[] = []

registerManifestPart({
  key: 'dataTasks',
  // Each `<name>: { version, run, pauseMs? }`. No `untrusted`: an untrusted plugin with tasks is refused.
  validate: (plugin, problems) => {
    const value = (plugin as { dataTasks?: unknown }).dataTasks
    if (value === undefined) return
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      problems.push('dataTasks must be { <name>: { version, run } }')
      return
    }
    for (const [name, task] of Object.entries(value as Record<string, unknown>)) {
      const problem = shortKeyProblem('data task', name)
      if (problem) problems.push(problem)
      const t = task as Record<string, unknown> | null
      if (!t || typeof t !== 'object' || typeof t.run !== 'function' || typeof t.version !== 'number' || !Number.isSafeInteger(t.version) || t.version < 1) {
        problems.push(`data task "${name}" must be { version, run(ctx, { cursor, signal }) }, its version a whole number from 1`)
        continue
      }
      if (t.pauseMs !== undefined && (typeof t.pauseMs !== 'number' || !Number.isSafeInteger(t.pauseMs) || t.pauseMs < 0 || t.pauseMs > PAUSE_MAX_MS)) problems.push(`data task "${name}" has a pauseMs that is not a whole number from 0 to ${PAUSE_MAX_MS}`)
      const extra = Object.keys(t).filter(key => !['version', 'run', 'pauseMs'].includes(key))
      if (extra.length) problems.push(`data task "${name}" has keys SHADE does not know: ${extra.join(', ')}`)
    }
  },
  reset: () => {
    for (const id of registered) unregisterDataTask(id)
    registered = []
  },
  register: (plugin) => {
    for (const [name, task] of Object.entries(plugin.dataTasks ?? {})) {
      registerPluginDataTask(plugin.name, name, task)
      registered.push(dataTaskId(plugin.name, name))
    }
  }
})

// Uninstalling a plugin forgets its tasks' rows: installed again, its tasks run again. Its batches still queued are
// skipped, as their tasks are no longer registered.
registerPluginOwnedData({
  key: 'data-tasks',
  forget: async (tx, plugin) => ({
    dataTasks: (await tx.delete(dataTasks).where(like(dataTasks.id, `${dataTaskId(plugin, '')}%`)).returning({ id: dataTasks.id })).length
  })
})
