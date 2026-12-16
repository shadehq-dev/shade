import { count, getTableName, sql } from 'drizzle-orm'
import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { OrganisationId } from '../../../../kernel/identity/ids.ts'
import { organisations } from './organisations.sql.ts'

/*
 * What modules keep for an organisation (decision 0009 point 27): their tables whose rows go with it
 * (`organisationReference`, on delete cascade), found as the modules load, so deleting an organisation can say first
 * what goes with it. The rows themselves go with the organisation in the database.
 */

interface OrganisationTable {
  plugin: string
  table: PgTable
  column: PgColumn
  /** The label of the module's personal data source that lists the table (an admin translation key), or the table's name. */
  label: string
}

const tables: OrganisationTable[] = []

/** Forgets every module's tables (the accounts manifest part, before the modules load again). */
export function resetOrganisationTables(): void {
  tables.length = 0
}

/** Finds the tables of a checked module whose rows go with an organisation. */
export function registerOrganisationTables(plugin: { name: string, db?: { tables?: Record<string, unknown> }, personalData?: readonly { label: string, tables?: readonly PgTable[] }[] }, moduleTables: ReadonlyMap<string, PgTable>): void {
  for (const table of moduleTables.values()) {
    for (const key of getTableConfig(table).foreignKeys) {
      const reference = key.reference()
      if (reference.foreignTable !== organisations || key.onDelete !== 'cascade' || reference.columns.length !== 1) continue
      const source = (plugin.personalData ?? []).find(one => (one.tables ?? []).some(listed => getTableName(listed) === getTableName(table)))
      tables.push({ plugin: plugin.name, table, column: reference.columns[0]!, label: source?.label ?? getTableName(table) })
    }
  }
}

/** How many rows each module keeps for the organisation, by table: what deleting it takes with it. */
export async function keptByModules(db: DbOrTx, organisationId: OrganisationId): Promise<{ key: string, label: string, count: number }[]> {
  const kinds = []
  for (const entry of tables) {
    const [row] = await db.select({ value: count() }).from(entry.table).where(sql`${entry.column} = ${organisationId}`)
    kinds.push({ key: `${entry.plugin}.${getTableName(entry.table)}`, label: entry.label, count: row?.value ?? 0 })
  }
  return kinds
}
