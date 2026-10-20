import { asPlugin, type ServiceContext } from '../../../platform/context'
import type { DbOrTx } from '../../../platform/db'

/**
 * Checks a plugin adds before an entry of its collection is published, beyond what fields can say on their own: rules
 * across entries, such as the shop's "a SKU belongs to one product", and the website's accessibility check (decision
 * 0059). Registered by the plugin loader from the manifest's `publishChecks`; `publishEntry` runs them in its
 * transaction (`tx`) and refuses with their issues. `ctx` is the publishing caller's context (its actor, its worker
 * checks), made for the plugin whose manifest has the check (`asPlugin`, as core calls a plugin's hooks), so every
 * route that publishes (the entry routes, releases, schedules) runs them alike, and the check may use what needs the
 * context SHADE gave the plugin (`reportError`, `actAsPlugin`).
 */
export type PublishCheck = (tx: DbOrTx, entry: { id: string, data: Record<string, unknown> }, ctx: ServiceContext) => Promise<{ path: string, message: string }[]>

const checks = new Map<string, { check: PublishCheck, plugin: string | undefined }[]>()

/**
 * Adds a check for a collection, of `plugin` (the plugin loader names the plugin whose manifest has it; a check of
 * core's own names none and gets the caller's context as it is). Registering the same function again (the loader may
 * run twice) keeps one.
 */
export function registerPublishCheck(collection: string, check: PublishCheck, plugin?: string): void {
  const list = checks.get(collection) ?? []
  if (!list.some(entry => entry.check === check)) checks.set(collection, [...list, { check, plugin }])
}

/** Forgets the checks of a collection (the plugin loader's reset: a plugin's checks are on its own collections). */
export function unregisterPublishChecks(collection: string): void {
  checks.delete(collection)
}

/** The issues of every check of a collection, for one entry about to be published. */
export async function publishCheckIssues(tx: DbOrTx, collection: string, entry: { id: string, data: Record<string, unknown> }, ctx: ServiceContext): Promise<{ path: string, message: string }[]> {
  const issues: { path: string, message: string }[] = []
  for (const { check, plugin } of checks.get(collection) ?? []) issues.push(...await check(tx, entry, plugin ? asPlugin(ctx, plugin) : ctx))
  return issues
}
