import { sql, type SQLWrapper } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { createRegistry } from '../../../kernel/registry.ts'

/*
 * The versions of an entry something waits to publish (decision 0013; E4 point 2): each goes live as it was kept,
 * whatever was saved since, so the versions' retention leaves them and what belongs to an entry beside its versions
 * (the website's local styles of its nodes) stays while one of them has it. Who waits says so here: a trusted plugin
 * through its manifest's `keptVersions`, core's own parts through `registerKeptVersions`.
 */

/**
 * The versions one owner waits to publish, of a collection (of one entry with `entryId`): a select of one column, the
 * version ids as lowercase text. The purge runs it inside its DELETE, so a version kept while it runs is seen. The
 * row-lock rule of decision 0012 point 3 is the owner's: it keeps a version only while it is the latest, read with
 * `lockLatestVersion` in the transaction that keeps it.
 */
export type KeptVersions = (db: DbOrTx, collection: string, entryId?: string) => SQLWrapper

/** By owner: a plugin's name, or `core:<part>` for core's own (plugin names have no colon). */
const owners = createRegistry<KeptVersions>('kept versions of')

/** Core's own parts register what they wait to publish (publishing's releases, schedules and reviews). */
export function registerKeptVersions(part: string, kept: KeptVersions): void {
  owners.register(`core:${part}`, kept)
}

/** A plugin's `keptVersions` (its manifest part), and forgetting it when the catalog loads again. */
export function registerPluginKeptVersions(plugin: string, kept: KeptVersions): void {
  owners.register(plugin, kept)
}

export function unregisterPluginKeptVersions(plugins: readonly string[]): void {
  for (const plugin of plugins) owners.unregister(plugin)
}

/** Every owner's versions as one query (a union, in parentheses: `not in (…)` takes it as it is), or null when nobody waits for anything. */
export function keptVersionsQuery(db: DbOrTx, collection: string, entryId?: string): SQLWrapper | null {
  const queries = owners.values().map(kept => sql`(${kept(db, collection, entryId)})`)
  return queries.length ? sql`(${sql.join(queries, sql` union `)})` : null
}

/**
 * The versions of an entry that are waiting to be published (`@shadestack/plugin-sdk/server`): every owner's, ids as
 * stored, lowercase, each once, sorted.
 */
export async function versionsAwaitingPublish(db: DbOrTx, collection: string, entryId: string): Promise<string[]> {
  const union = keptVersionsQuery(db, collection, entryId)
  if (!union) return []
  const rows = await db.execute<{ v: string }>(sql`select distinct v from ${union} as kept(v)`)
  return rows.map(row => row.v).sort()
}
