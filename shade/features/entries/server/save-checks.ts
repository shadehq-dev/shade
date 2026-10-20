import type { ValidationIssue } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import type { DbOrTx } from '../../../platform/db'

/**
 * Rules a collection's owner adds for saving its entries, beyond what fields can say on their own (decision 0048,
 * cleanup step 4; a plugin's own collections through the manifest's `saveChecks` since decision 0059): the website's
 * pages keep the site's own paths free and one item template per collection. Every write path runs them (create,
 * save, restore), in its transaction (`tx`) before writing, so the generic routes keep the rules as a collection's
 * own screens do. Issues refuse with VALIDATION; a check may throw another error itself (CONFLICT). A check may also
 * tidy what belongs to the entry in the same transaction (the website's local styles of nodes that are gone); it is
 * undone with the save when the save fails. Entries in another language are checked by their translation's own fields
 * only, not here. `ctx` is the saving caller's context.
 */
export type SaveCheck = (tx: DbOrTx, entry: { id: string | null, data: Record<string, unknown> }, ctx: ServiceContext) => Promise<ValidationIssue[]>

const checks = new Map<string, SaveCheck[]>()

/** Adds a check for a collection. Registering the same function again keeps one. */
export function registerSaveCheck(collection: string, check: SaveCheck): void {
  const list = checks.get(collection) ?? []
  if (!list.includes(check)) checks.set(collection, [...list, check])
}

/** Forgets the checks of a collection (the plugin loader's reset). */
export function unregisterSaveChecks(collection: string): void {
  checks.delete(collection)
}

/** The issues of every save check of a collection, for one entry about to be written (`id` null: a new one). */
export async function saveCheckIssues(tx: DbOrTx, collection: string, entry: { id: string | null, data: Record<string, unknown> }, ctx: ServiceContext): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  for (const check of checks.get(collection) ?? []) issues.push(...await check(tx, entry, ctx))
  return issues
}
