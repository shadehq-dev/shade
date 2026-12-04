import { eq, getTableName, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { installedModules } from '../../../kernel/modules/loader.ts'
import { moduleOwnedData } from '../../../kernel/modules/owned-data.ts'
import type { ShadeModule } from '../../../kernel/modules/define.ts'
import { plugins as modulesTable } from './modules.sql.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * What an instance's export holds of each module by default (decision 0007 point 11.4): what `exportModuleData` gathers,
 * read a page at a time where there can be many rows. Its settings without the ones it marks secret, every row of its
 * tables, and what core keeps for it (kv, private files, roles…). Its collections are with every other collection. No
 * permission check and no audit entry: the export checked `instance.export`, reads in its snapshot and is audited as a
 * whole.
 */

/** How many rows of a module's table are read at a time. */
const PAGE = 500

export interface ExportedModule {
  plugin: ShadeModule
  enabled: boolean
  /** In the sandbox (decision 0011): its export is always the default. */
  untrusted: boolean
}

/** Every installed module, on or off, by name. */
export async function exportedModules(ctx: DataContext): Promise<ExportedModule[]> {
  const rows = await db(ctx).select({ name: modulesTable.name, enabled: modulesTable.enabled }).from(modulesTable)
  const on = new Set(rows.filter(row => row.enabled).map(row => row.name))
  return installedModules()
    .map(plugin => ({ plugin, enabled: on.has(plugin.name), untrusted: !!plugin.sandbox }))
    .sort((a, b) => a.plugin.name.localeCompare(b.plugin.name))
}

/** A module's settings without its secrets (stored apart already; left out here again by name). */
export async function moduleSettingsWithoutSecrets(ctx: DataContext, plugin: ShadeModule): Promise<Record<string, unknown>> {
  const [row] = await db(ctx).select({ settings: modulesTable.settings }).from(modulesTable).where(eq(modulesTable.name, plugin.name))
  const secrets = new Set(plugin.settings?.secrets ?? [])
  return Object.fromEntries(Object.entries(row?.settings ?? {}).filter(([key]) => !secrets.has(key)))
}

/** A module's own tables, each with its rows a page at a time (in the order Postgres keeps them, stable in a snapshot). */
export function moduleTables(plugin: ShadeModule): { name: string, rows: (db: DbOrTx) => AsyncGenerator<Record<string, unknown>> }[] {
  return Object.values(plugin.db?.tables ?? {}).map((table: PgTable) => ({ name: getTableName(table), rows: own(db => tableRows(db, table)) }))
}

async function* tableRows(db: DbOrTx, table: PgTable): AsyncGenerator<Record<string, unknown>> {
  let after = '(0,0)'
  for (;;) {
    const page = await db.select({ at: sql<string>`ctid::text`, row: table })
      .from(table)
      .where(sql`ctid > ${after}::tid`)
      .orderBy(sql`ctid`)
      .limit(PAGE) as { at: string, row: Record<string, unknown> }[]
    for (const { row } of page) yield row
    if (page.length < PAGE) return
    after = page.at(-1)!.at
  }
}

/** What core keeps for the module in its own tables (`registerModuleOwnedData`), by table name; empty ones left out. */
export async function moduleOwnedRows(ctx: DataContext, plugin: ShadeModule): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const owned of moduleOwnedData()) {
    for (const [table, kept] of Object.entries(await owned.backup?.(db(ctx), plugin.name) ?? {})) {
      if (kept.length) out[table] = kept
    }
  }
  return out
}
