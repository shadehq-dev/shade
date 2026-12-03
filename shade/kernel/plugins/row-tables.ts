import { getTableName, isTable, type Table } from 'drizzle-orm'
import type { RowOpening, RowTable } from '../upgrades/row-security.ts'
import { accountProfileOf, declaredAccountRoles, isPlainObject } from './account-roles.ts'
import type { AnyPlugin } from './define.ts'
import { snakeName } from './names.ts'

/** What the plugins module does with every plugin's tables (decision 0011): the backup and the export read, the clean-up deletes. */
const PLUGINS: RowOpening = { to: 'plugins', verbs: ['select', 'delete'], why: 'the uninstall backup, the instance export and the clean-up on uninstall' }
/** Content reads and writes a plugin's collections as it does its own (decision 0019 point 10.2). */
const CONTENT: RowOpening = { to: 'content', verbs: ['select', 'insert', 'update', 'delete'], why: 'the plugin\'s collections are entries: content reads and writes them' }
/** The accounts module checks a role given for one row of a plugin's scope table (decision 0010 point 22). */
const ACCOUNT_SCOPE: RowOpening = { to: 'accounts', verbs: ['select'], why: 'an account role given per row of this table is checked against it' }
/** The accounts module finds, exports and erases an account's profile row (decision 0009 point 16). */
const ACCOUNT_PROFILE: RowOpening = { to: 'accounts', verbs: ['select', 'delete'], why: 'the account\'s profile row is found, exported and erased with the account' }

/** Every table in a collection's set of tables (`main`, `versions`, its children and locales, at any depth). */
function tablesIn(value: unknown): Table[] {
  if (isTable(value)) return [value]
  if (!isPlainObject(value)) return []
  return Object.values(value).flatMap(tablesIn)
}

/**
 * A plugin's tables under row-level security (`kernel/upgrades/row-security.ts`): each is `plugin:<name>`'s, opened by
 * the kernel to the modules that work on every plugin's tables, and to the ones the plugin's manifest names.
 */
export function pluginRowTables(plugin: AnyPlugin): RowTable[] {
  const owner = `plugin:${plugin.name}`
  const collections = new Set(tablesIn(plugin.db?.collectionTables).map(table => getTableName(table)))
  const scopes = new Set<string>()
  const roles = declaredAccountRoles(plugin)
  if (isPlainObject(roles)) {
    for (const role of Object.values(roles)) {
      const scope: unknown = isPlainObject(role) ? role.scope : undefined
      if (typeof scope === 'string') scopes.add(`${snakeName(String(plugin.name))}_${scope}`)
    }
  }
  const profile = accountProfileOf(plugin)?.table
  const names = new Set([...Object.values(plugin.db?.tables ?? {}).map(table => getTableName(table)), ...collections])
  return [...names].map(table => ({
    table,
    owner,
    opened: [
      PLUGINS,
      ...(collections.has(table) ? [CONTENT] : []),
      ...(scopes.has(table) ? [ACCOUNT_SCOPE] : []),
      ...(profile === table ? [ACCOUNT_PROFILE] : [])
    ]
  }))
}
