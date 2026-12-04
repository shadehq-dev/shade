import { getTableName, isTable, type Table } from 'drizzle-orm'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'
import type { Database } from '../db/client.ts'
import { applyRowSecurity, registeredCoreTables, type RowOpening, type RowTable } from '../upgrades/row-security.ts'
import { ACCOUNT_ADDRESSES, ORGANISATION_MEMBERSHIPS, TRASHED_ENTRIES, type ViewReader } from '../upgrades/narrow-views.ts'
import { accountProfileOf, declaredAccountRoles, isPlainObject } from './account-roles.ts'
import type { AnyModule } from './define.ts'
import { snakeName } from './names.ts'

/** What the modules module does with every module's tables (decision 0011): the backup and the export read, the clean-up deletes. */
const PLUGINS: RowOpening = { to: 'packages', verbs: ['select', 'delete'], why: 'the uninstall backup, the instance export and the clean-up on uninstall' }
/** Content reads and writes a module's collections as it does its own (decision 0019 point 10.2). */
const CONTENT: RowOpening = { to: 'content', verbs: ['select', 'insert', 'update', 'delete'], why: 'the plugin\'s collections are entries: content reads and writes them' }
/** The accounts module checks a role given for one row of a module's scope table (decision 0010 point 22). */
const ACCOUNT_SCOPE: RowOpening = { to: 'accounts', verbs: ['select'], why: 'an account role given per row of this table is checked against it' }
/** The accounts module finds, exports and erases an account's profile row (decision 0009 point 16). */
const ACCOUNT_PROFILE: RowOpening = { to: 'accounts', verbs: ['select', 'delete'], why: 'the account\'s profile row is found, exported and erased with the account' }

/** The accounts module counts what an organisation's deletion takes with it (decision 0009 point 27). */
const ORGANISATION_KEPT: RowOpening = { to: 'accounts', verbs: ['select'], why: 'its rows go with an organisation: deleting one first counts them' }

/** Whether a table's rows go with an organisation (`organisationReference` without `keep`: on delete cascade), as `registerOrganisationTables` finds them. */
function goesWithOrganisation(table: Table): boolean {
  return getTableConfig(table as PgTable).foreignKeys.some(key => getTableName(key.reference().foreignTable) === 'organisations' && key.onDelete === 'cascade' && key.reference().columns.length === 1)
}

/**
 * The versions' retention runs a module's `keptVersions` query as content inside its DELETE, so a version kept while the
 * purge runs survives it: content reads the tables that query names, and no other of the module's.
 */
const KEPT_VERSIONS: RowOpening = { to: 'content', verbs: ['select'], why: 'its keptVersions query reads this table inside the versions’ purge, run as content' }

/** The tables a module's manifest part `keptVersions` names, by name; none without the part. */
function keptVersionTables(plugin: { keptVersions?: unknown }): Set<string> {
  const tables: unknown = isPlainObject(plugin.keptVersions) ? plugin.keptVersions.tables : undefined
  return new Set(Array.isArray(tables) ? tables.filter(isTable).map(table => getTableName(table)) : [])
}

/** Core's contacts table and its owner (decision 0002 point 24): a module's `contactReference` columns point at it. */
const CONTACTS = { table: 'contacts', owner: 'contacts' }

/**
 * Whether one of the module's tables refers to a contact (`contactReference`, a foreign key to `contacts`): what lets it
 * use the SDK's `contactEmail`, `contactConfirmed` and `ownedByContact`, which read `contacts` inside its own statement.
 */
function refersToContacts(tables: readonly Table[]): boolean {
  return tables.some(table => getTableConfig(table as PgTable).foreignKeys.some(key => getTableName(key.reference().foreignTable) === CONTACTS.table))
}

/** Core's tables a module's `accountReference` and `organisationReference` columns point at. */
const ACCOUNT_TABLES = new Set(['accounts', 'organisations'])

/**
 * The narrow views (`kernel/upgrades/narrow-views.ts`) the module reads: those of `accounts` and `organisation_members`
 * when one of its tables refers to an account or an organisation (`accountReference`, `organisationReference`), which is
 * what the SDK's `ownedBy(column, { email })` and `ownedByOrganisation` read them for, the foreign key being the
 * declaration as for contacts; that of the trash when it has collections, for the SDK's `notInTrash`. None otherwise.
 */
export function moduleViewReaders(plugin: AnyModule): ViewReader[] {
  const reader = `package:${plugin.name}`
  const collectionTables = tablesIn(plugin.db?.collectionTables)
  const own = [...Object.values(plugin.db?.tables ?? {}), ...collectionTables]
  const refers = own.some(table => getTableConfig(table as PgTable).foreignKeys.some(key => ACCOUNT_TABLES.has(getTableName(key.reference().foreignTable))))
  return [
    ...refers ? [ACCOUNT_ADDRESSES, ORGANISATION_MEMBERSHIPS].map(view => ({ view: view.view, reader })) : [],
    ...collectionTables.length ? [{ view: TRASHED_ENTRIES.view, reader }] : []
  ]
}

/** Every table in a collection's set of tables (`main`, `versions`, its children and locales, at any depth). */
function tablesIn(value: unknown): Table[] {
  if (isTable(value)) return [value]
  if (!isPlainObject(value)) return []
  return Object.values(value).flatMap(tablesIn)
}

/**
 * A module's tables under row-level security (`kernel/upgrades/row-security.ts`): each is `package:<name>`'s, opened by
 * the kernel to the modules that work on every module's tables, and to the ones the module's manifest names.
 */
export function moduleRowTables(plugin: AnyModule): RowTable[] {
  const owner = `package:${plugin.name}`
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
  const own = [...Object.values(plugin.db?.tables ?? {}), ...tablesIn(plugin.db?.collectionTables)]
  const names = new Set(own.map(table => getTableName(table)))
  const kept = keptVersionTables(plugin)
  // Only a module whose tables refer to contacts may read them, and only read: never every module (decision 0003 point 20.2).
  const contacts: RowTable[] = refersToContacts(own)
    ? [{ ...CONTACTS, opened: [{ to: owner, verbs: ['select'], why: 'its rows refer to contacts: the SDK’s contactEmail, contactConfirmed and ownedByContact read the address in its own query' }] }]
    : []
  const organisational = new Set(own.filter(goesWithOrganisation).map(table => getTableName(table)))
  return [...contacts, ...[...names].map(table => ({
    table,
    owner,
    opened: [
      PLUGINS,
      ...(organisational.has(table) ? [ORGANISATION_KEPT] : []),
      ...(collections.has(table) ? [CONTENT] : []),
      ...(kept.has(table) && !collections.has(table) ? [KEPT_VERSIONS] : []),
      ...(scopes.has(table) ? [ACCOUNT_SCOPE] : []),
      ...(profile === table ? [ACCOUNT_PROFILE] : [])
    ]
  }))]
}

/**
 * The row-security step for core and `plugins` (decision 0019 point 8.2): core's tables, the modules' own, their
 * openings on core's (contacts) and the narrow views they read. The one way both the admin's start and the console's
 * `migrate` run it, so the two write the same policies.
 */
export async function applyModuleRowSecurity(owner: Database, plugins: readonly AnyModule[]): Promise<void> {
  await applyRowSecurity(owner, [...registeredCoreTables(), ...plugins.flatMap(moduleRowTables)], plugins.flatMap(moduleViewReaders))
}
