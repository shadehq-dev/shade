import { forModule, type ServiceContext } from '../../../../kernel/context.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { runThreadTask } from '../../../../kernel/modules/thread-tasks.ts'
import type { JsonField } from '../../../content/fields/index.ts'
import { log } from '../../../../kernel/log.ts'
import type { JsonText } from './text.ts'

/*
 * The text of json fields (decision 0008 point 12.3): a module whose field check a json field names may give a
 * `searchText` for it (manifest key beside `fieldChecks`). It is the module's code over stored data, so it runs as a
 * thread task with a time and memory budget; a failure leaves the field out and is logged.
 */

/** A module's function from a json field's value to its text in one language. */
export type SearchText = (value: unknown, context: { language: string }) => string

/** `searchText` budget of one field in one language. */
const SEARCH_TEXT_TIMEOUT_MS = 5_000
const SEARCH_TEXT_MEMORY_MB = 128

/** The thread task name of a module's `searchText` for a field check (`threadTasks` stays the module's own list). */
export const searchTextTask = (name: string): string => `searchText:${name}`

/** Field checks (`<module>:<name>`) that have a `searchText`, by the module. */
const registered = new Map<string, string>()

export function registerSearchText(plugin: string, name: string): void {
  registered.set(`${plugin}:${name}`, plugin)
}

export function unregisterSearchTexts(checks: Iterable<string>): void {
  for (const check of checks) registered.delete(check)
}

/** Whether a json field's check has a `searchText`, from a module that is on. */
export function hasSearchText(check: string): boolean {
  const plugin = registered.get(check)
  return !!plugin && isInstalledModuleOn(plugin)
}

/** Reads a json field's text in `language`, through its module's thread task. */
export function jsonTextIn(ctx: ServiceContext, language: string): JsonText {
  return async (field: JsonField, value: unknown) => {
    const plugin = registered.get(field.check)
    if (!plugin || !isInstalledModuleOn(plugin)) return null
    const name = field.check.slice(plugin.length + 1)
    const outcome = await runThreadTask(forModule(ctx, plugin), searchTextTask(name), { value, language }, { timeoutMs: SEARCH_TEXT_TIMEOUT_MS, memoryMb: SEARCH_TEXT_MEMORY_MB })
    if (outcome.status === 'done') return typeof outcome.result === 'string' ? outcome.result : null
    log.warn('A plugin\'s search text failed: the field is left out of the index', { plugin, check: field.check, outcome: outcome.status })
    return null
  }
}
