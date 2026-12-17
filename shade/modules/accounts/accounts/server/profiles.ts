import { getTableColumns, inArray } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { accountProfileOf } from '../../../../kernel/modules/account-roles.ts'
import { registerAccountData, registerCoveredAccountTables } from '../../../../features/privacy/server/index.ts'
import { own } from './data.ts'

/*
 * Modules' profile tables (decision 0009 point 16): what a module keeps about an account, one row per account, such as a
 * delivery address. The accounts feature part checks and registers them; core finds and exports the rows with the
 * account's data and erases them with the account, so the module lists the table in no `personalData` source of its own.
 * A profile is keyed to an account only: what an organisation keeps (decision 0009) or what a module keeps about a
 * person without an account (a contact, decision 0002 point 24) is not a profile.
 */

/** A loaded module's profile table, as the feature part registered it. */
interface RegisteredProfile {
  plugin: string
  table: PgTable
  /** Its column referring to the account. */
  column: PgColumn
}

/** Every loaded module's profile table, by module. */
const profiles = new Map<string, RegisteredProfile>()

/** Forgets every module's profile table (the feature part, before the modules load again). */
export function resetAccountProfiles(): void {
  profiles.clear()
}

/** A table's column by its SQL name. */
export const columnNamed = (table: PgTable, name: string): PgColumn | undefined =>
  (Object.values(getTableColumns(table)) as PgColumn[]).find(column => column.name === name)

/** Registers a checked module's profile table, if it declares one (the feature part). `tables` are its tables by SQL name. */
export function registerAccountProfile(plugin: { name: string, accounts?: unknown }, tables: ReadonlyMap<string, PgTable>): void {
  const profile = accountProfileOf(plugin)
  const table = profile ? tables.get(profile.table) : undefined
  const column = profile && table ? columnNamed(table, profile.column) : undefined
  if (table && column) profiles.set(plugin.name, { plugin: plugin.name, table, column })
}

// A profile table refers to accounts, and core covers it: the module's personal data need not list it (decision 0009).
registerCoveredAccountTables((plugin) => {
  const profile = accountProfileOf(plugin)
  return profile ? [profile.table] : []
})

// Found, exported and erased with the person (by the accounts with their address), and deleted with the account (its
// column is on delete cascade). Also while the module is switched off: switching off keeps the data.
registerAccountData({
  key: 'account-profiles',
  label: 'privacy.kinds.accountProfiles',
  find: own(async (db, accountIds) => {
    const found: unknown[] = []
    for (const profile of profiles.values()) {
      const rows = await db.select().from(profile.table).where(inArray(profile.column, [...accountIds]))
      found.push(...rows.map(row => ({ plugin: profile.plugin, ...row })))
    }
    return found
  }),
  erase: own(async (db, accountIds) => {
    let count = 0
    for (const profile of profiles.values()) {
      count += (await db.delete(profile.table).where(inArray(profile.column, [...accountIds])).returning()).length
    }
    return count
  })
})
