import type { ValidationIssue } from '../../../platform/common'
import type { DbOrTx } from '../../../platform/db'

/**
 * Rules a collection's owner adds for saving its entries, beyond what fields can say on their own (decision 0048,
 * cleanup step 4): pages keep the site's own paths free and one item template per collection. Every write path runs
 * them (create, save, restore), in its transaction before writing, so the generic routes keep the rules as the
 * collection's own screens do. Issues refuse with VALIDATION; a check may throw another error itself (CONFLICT).
 * Entries in another language are checked by their translation's own fields only, not here.
 */
export type SaveCheck = (tx: DbOrTx, entry: { id: string | null, data: Record<string, unknown> }) => Promise<ValidationIssue[]>

const checks = new Map<string, SaveCheck[]>()

/** Adds a check for a collection. Registering the same function again keeps one. */
export function registerSaveCheck(collection: string, check: SaveCheck): void {
  const list = checks.get(collection) ?? []
  if (!list.includes(check)) checks.set(collection, [...list, check])
}

/** The issues of every save check of a collection, for one entry about to be written (`id` null: a new one). */
export async function saveCheckIssues(tx: DbOrTx, collection: string, entry: { id: string | null, data: Record<string, unknown> }): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  for (const check of checks.get(collection) ?? []) issues.push(...await check(tx, entry))
  return issues
}
