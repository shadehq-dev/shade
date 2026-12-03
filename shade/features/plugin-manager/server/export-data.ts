import { eq, getTableName, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { pluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { plugins as pluginsTable } from './plugins.sql.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * What an instance's export holds of each plugin by default (decision 0007 point 11.4): what `exportPluginData` gathers,
 * read a page at a time where there can be many rows. Its settings without the ones it marks secret, every row of its
 * tables, and what core keeps for it (kv, private files, roles…). Its collections are with every other collection. No
 * permission check and no audit entry: the export checked `instance.export`, reads in its snapshot and is audited as a
 * whole.
 */

/** How many rows of a plugin's table are read at a time. */
const PAGE = 500

export interface ExportedPlugin {
  plugin: ShadePlugin
  enabled: boolean
  /** In the sandbox (decision 0011): its export is always the default. */
  untrusted: boolean
}

/** Every installed plugin, on or off, by name. */
export async function exportedPlugins(ctx: DataContext): Promise<ExportedPlugin[]> {
  const rows = await db(ctx).select({ name: pluginsTable.name, enabled: pluginsTable.enabled }).from(pluginsTable)
  const on = new Set(rows.filter(row => row.enabled).map(row => row.name))
  return installedPlugins()
    .map(plugin => ({ plugin, enabled: on.has(plugin.name), untrusted: !!plugin.sandbox }))
    .sort((a, b) => a.plugin.name.localeCompare(b.plugin.name))
}

/** A plugin's settings without its secrets (stored apart already; left out here again by name). */
export async function pluginSettingsWithoutSecrets(ctx: DataContext, plugin: ShadePlugin): Promise<Record<string, unknown>> {
  const [row] = await db(ctx).select({ settings: pluginsTable.settings }).from(pluginsTable).where(eq(pluginsTable.name, plugin.name))
  const secrets = new Set(plugin.settings?.secrets ?? [])
  return Object.fromEntries(Object.entries(row?.settings ?? {}).filter(([key]) => !secrets.has(key)))
}

/** A plugin's own tables, each with its rows a page at a time (in the order Postgres keeps them, stable in a snapshot). */
export function pluginTables(plugin: ShadePlugin): { name: string, rows: (db: DbOrTx) => AsyncGenerator<Record<string, unknown>> }[] {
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

/** What core keeps for the plugin in its own tables (`registerPluginOwnedData`), by table name; empty ones left out. */
export async function pluginOwnedRows(ctx: DataContext, plugin: ShadePlugin): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const owned of pluginOwnedData()) {
    for (const [table, kept] of Object.entries(await owned.backup?.(db(ctx), plugin.name) ?? {})) {
      if (kept.length) out[table] = kept
    }
  }
  return out
}
