import type { ServiceContext } from '../../../platform/context'
import type { DbOrTx } from '../../../platform/db'

/**
 * Checks a plugin adds before an entry of its collection is published, beyond what fields can say on their own: rules
 * across entries, such as the shop's "a SKU belongs to one product", and the website's accessibility check (decision
 * 0059). Registered by the plugin loader from the manifest's `publishChecks`; `publishEntry` runs them in its
 * transaction (`tx`) and refuses with their issues. `ctx` is the publishing caller's context (its actor, its worker
 * checks), so every route that publishes (the entry routes, releases, schedules) runs them alike.
 */
export type PublishCheck = (tx: DbOrTx, entry: { id: string, data: Record<string, unknown> }, ctx: ServiceContext) => Promise<{ path: string, message: string }[]>

const checks = new Map<string, PublishCheck[]>()

/** Adds a check for a collection. Registering the same function again (the loader may run twice) keeps one. */
export function registerPublishCheck(collection: string, check: PublishCheck): void {
  const list = checks.get(collection) ?? []
  if (!list.includes(check)) checks.set(collection, [...list, check])
}

/** Forgets the checks of a collection (the plugin loader's reset: a plugin's checks are on its own collections). */
export function unregisterPublishChecks(collection: string): void {
  checks.delete(collection)
}

/** The issues of every check of a collection, for one entry about to be published. */
export async function publishCheckIssues(tx: DbOrTx, collection: string, entry: { id: string, data: Record<string, unknown> }, ctx: ServiceContext): Promise<{ path: string, message: string }[]> {
  const issues: { path: string, message: string }[] = []
  for (const check of checks.get(collection) ?? []) issues.push(...await check(tx, entry, ctx))
  return issues
}
