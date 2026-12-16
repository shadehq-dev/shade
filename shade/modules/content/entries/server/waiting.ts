import { moduleCallback } from '../../../../kernel/context.ts'
import { sql, type SQLWrapper, type Table } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { createRegistry } from '../../../../kernel/registry.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The versions of an entry something waits to publish (decision 0012; E4 point 2): each goes live as it was kept,
 * whatever was saved since, so the versions' retention leaves them and what belongs to an entry beside its versions
 * (the website's local styles of its nodes) stays while one of them has it. Who waits says so here: a trusted module
 * through its manifest's `keptVersions`.
 */

/**
 * The versions one owner waits to publish, of a collection (of one entry with `entryId`): a select of one column, the
 * version ids as lowercase text. The purge runs it inside its DELETE, so a version kept while it runs is seen. The
 * row-lock rule of decision 0008 point 18 is the owner's: it keeps a version only while it is the latest, read with
 * `lockLatestVersion` in the transaction that keeps it.
 */
export type KeptVersions = (db: DbOrTx, collection: string, entryId?: string) => SQLWrapper

/**
 * A module's manifest part `keptVersions`: the query, and the module's own tables it reads. The purge runs the query as
 * content inside its DELETE, so row-level security opens these tables, and only these, to content for select.
 */
export interface KeptVersionsPart {
  readonly tables: readonly Table[]
  readonly versions: KeptVersions
}

/** By owner: the module's name. */
const owners = createRegistry<KeptVersions>('kept versions of')

/** A module's `keptVersions` (its manifest part), and forgetting it when the catalog loads again. */
export function registerModuleKeptVersions(plugin: string, kept: KeptVersions): void {
  owners.register(plugin, moduleCallback(plugin, kept))
}

export function unregisterModuleKeptVersions(plugins: readonly string[]): void {
  for (const plugin of plugins) owners.unregister(plugin)
}

/** Every owner's versions as one query (a union, in parentheses: `not in (…)` takes it as it is), or null when nobody waits for anything. */
export function keptVersionsQuery(db: DbOrTx, collection: string, entryId?: string): SQLWrapper | null {
  const queries = owners.values().map(kept => sql`(${kept(db, collection, entryId)})`)
  return queries.length ? sql`(${sql.join(queries, sql` union `)})` : null
}

/**
 * The versions of an entry that are waiting to be published (`@shadestack/module-sdk/server`): every owner's, ids as
 * stored, lowercase, each once, sorted.
 */
export async function versionsAwaitingPublish(ctx: DataContext, collection: string, entryId: string): Promise<string[]> {
  const union = keptVersionsQuery(db(ctx), collection, entryId)
  if (!union) return []
  const rows = await db(ctx).execute<{ v: string }>(sql`select distinct v from ${union} as kept(v)`)
  return rows.map(row => row.v).sort()
}
