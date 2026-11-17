import { getTableColumns, inArray } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { userProfileOf } from '../../../kernel/plugins/user-roles.ts'
import { registerAccountData, registerCoveredAccountTables } from '../../privacy/server/index.ts'

/*
 * Plugins' profile tables (decision 0011 point 6): what a plugin keeps about a user, one row per account, such as a
 * delivery address. The users feature part checks and registers them; core finds and exports the rows with the
 * account's data and erases them with the account, so the plugin lists the table in no `personalData` source of its own.
 * A profile is keyed to a user account only: what an organisation keeps (decision 0054) or what a plugin keeps about a
 * person without an account (a contact, decision 0053 point 6) is not a profile.
 */

/** A loaded plugin's profile table, as the feature part registered it. */
interface RegisteredProfile {
  plugin: string
  table: PgTable
  /** Its column referring to the account. */
  column: PgColumn
}

/** Every loaded plugin's profile table, by plugin. */
const profiles = new Map<string, RegisteredProfile>()

/** Forgets every plugin's profile table (the feature part, before the plugins load again). */
export function resetUserProfiles(): void {
  profiles.clear()
}

/** A table's column by its SQL name. */
export const columnNamed = (table: PgTable, name: string): PgColumn | undefined =>
  (Object.values(getTableColumns(table)) as PgColumn[]).find(column => column.name === name)

/** Registers a checked plugin's profile table, if it declares one (the feature part). `tables` are its tables by SQL name. */
export function registerUserProfile(plugin: { name: string, users?: unknown }, tables: ReadonlyMap<string, PgTable>): void {
  const profile = userProfileOf(plugin)
  const table = profile ? tables.get(profile.table) : undefined
  const column = profile && table ? columnNamed(table, profile.column) : undefined
  if (table && column) profiles.set(plugin.name, { plugin: plugin.name, table, column })
}

// A profile table refers to accounts, and core covers it: the plugin's personal data need not list it (decision 0011).
registerCoveredAccountTables((plugin) => {
  const profile = userProfileOf(plugin)
  return profile ? [profile.table] : []
})

// Found, exported and erased with the person (by the accounts with their address), and deleted with the account (its
// column is on delete cascade). Also while the plugin is switched off: switching off keeps the data.
registerAccountData({
  key: 'user-profiles',
  label: 'privacy.kinds.userProfiles',
  find: async (db, accountIds) => {
    const found: unknown[] = []
    for (const profile of profiles.values()) {
      const rows = await db.select().from(profile.table).where(inArray(profile.column, [...accountIds]))
      found.push(...rows.map(row => ({ plugin: profile.plugin, ...row })))
    }
    return found
  },
  erase: async (db, accountIds) => {
    let count = 0
    for (const profile of profiles.values()) {
      count += (await db.delete(profile.table).where(inArray(profile.column, [...accountIds])).returning()).length
    }
    return count
  }
})
