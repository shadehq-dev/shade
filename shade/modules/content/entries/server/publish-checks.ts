import { forModule, installedModuleDb, type ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'

/**
 * Checks a module adds before an entry of its collection is published, beyond what fields can say on their own: rules
 * across entries, such as the shop's "a SKU belongs to one product", and the website's accessibility check (decision
 * 0012). Registered by the module loader from the manifest's `publishChecks`; `publishEntry` runs them in its
 * transaction (`tx`) and refuses with their issues. `ctx` is the publishing caller's context (its actor, its worker
 * checks), made for the module whose manifest has the check (`forModule`, as core calls a module's checks), so every
 * route that publishes (the entry routes, `publishMany`, a module's own) runs them alike, and the check may use what needs the
 * context SHADE gave the module (`reportError`, `actAsModule`). `entry.prechecked` is what the module's
 * `publishPrechecks` gave for this publish (`PublishPrecheck`), undefined without one.
 */
export type PublishCheck = (tx: DbOrTx, entry: { id: string, data: Record<string, unknown>, prechecked?: unknown }, ctx: ServiceContext) => Promise<{ path: string, message: string }[]>

/**
 * Slow work a module's publish check needs (decision 0012: the website's accessibility check, in a worker thread for up
 * to 30 seconds), run before `publishEntry`'s transaction rather than in it, so it holds no pooled connection and no
 * row lock while it runs or waits for a worker. It gets the version about to be published (`versionId`, its `data`)
 * and the caller's context made for the module (`forModule`, `ctx.db` outside any transaction of the publish's); what
 * it gives is handed to the module's publish checks of that collection as `entry.prechecked`. It refuses nothing: the
 * check in the transaction decides. Inside the transaction core makes sure the version is still the one checked (an
 * entry saved meanwhile, published without naming a version, refuses with CONFLICT); what else the result depends on
 * is the check's to compare (and to refuse with CONFLICT when it changed). `publishMany` prechecks each of its items before
 * its own transaction.
 */
export type PublishPrecheck = (entry: { id: string, versionId: string, data: Record<string, unknown> }, ctx: ServiceContext) => Promise<unknown>

const checks = new Map<string, { check: PublishCheck, plugin: string | undefined }[]>()
const prechecks = new Map<string, { precheck: PublishPrecheck, plugin: string | undefined }[]>()

/** What the prechecks of one publish gave, by the module whose manifest has each ('' for core's own). */
export interface Prechecked {
  /** The version they checked. */
  versionId: string
  results: ReadonlyMap<string, unknown>
}

/**
 * Adds a check for a collection, of `plugin` (the module loader names the module whose manifest has it; a check of
 * core's own names none and gets the caller's context as it is). Registering the same function again (the loader may
 * run twice) keeps one.
 */
export function registerPublishCheck(collection: string, check: PublishCheck, plugin?: string): void {
  const list = checks.get(collection) ?? []
  if (!list.some(entry => entry.check === check)) checks.set(collection, [...list, { check, plugin }])
}

/** Forgets the checks of a collection (the module loader's reset: a module's checks are on its own collections). */
export function unregisterPublishChecks(collection: string): void {
  checks.delete(collection)
}

/** Adds a precheck for a collection, of `plugin` (as `registerPublishCheck`). */
export function registerPublishPrecheck(collection: string, precheck: PublishPrecheck, plugin?: string): void {
  const list = prechecks.get(collection) ?? []
  if (!list.some(entry => entry.precheck === precheck)) prechecks.set(collection, [...list, { precheck, plugin }])
}

/** Forgets the prechecks of a collection (the module loader's reset). */
export function unregisterPublishPrechecks(collection: string): void {
  prechecks.delete(collection)
}

/** Whether a collection has prechecks, so a publish reads its version before the transaction only when it needs to. */
export const hasPublishPrechecks = (collection: string): boolean => !!prechecks.get(collection)?.length

/** Runs every precheck of a collection, outside the publish's transaction, for the version about to be published. */
export async function runPublishPrechecks(collection: string, entry: { id: string, versionId: string, data: Record<string, unknown> }, ctx: ServiceContext): Promise<Prechecked> {
  const results = new Map<string, unknown>()
  for (const { precheck, plugin } of prechecks.get(collection) ?? []) results.set(plugin ?? '', await precheck(entry, plugin ? forModule(ctx, plugin) : ctx))
  return { versionId: entry.versionId, results }
}

/** The issues of every check of a collection, for one entry about to be published, with what its prechecks gave. */
export async function publishCheckIssues(tx: DbOrTx, collection: string, entry: { id: string, data: Record<string, unknown> }, ctx: ServiceContext, prechecked?: Prechecked): Promise<{ path: string, message: string }[]> {
  const issues: { path: string, message: string }[] = []
  for (const { check, plugin } of checks.get(collection) ?? []) {
    const given = prechecked?.results.has(plugin ?? '') ? { ...entry, prechecked: prechecked.results.get(plugin ?? '') } : entry
    issues.push(...await (plugin ? check(installedModuleDb(tx, plugin), given, forModule(ctx, plugin)) : check(tx, given, ctx)))
  }
  return issues
}
