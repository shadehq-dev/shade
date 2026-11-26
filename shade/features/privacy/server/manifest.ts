import { getTableName } from 'drizzle-orm'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'
import { forPlugin } from '../../../kernel/context.ts'
import { pluginKey, repeatProblems, shortKeyProblem } from '../../../kernel/plugins/names.ts'
import * as z from 'zod'
import { derivedLinesOf, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { coveredAccountTables, isAccountTable, isContactTable, isOrganisationTable, registerPersonalData, unregisterPersonalData, type PersonalDataSource } from './privacy.ts'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Personal data the plugin keeps about people, by email address (decision 0017): what to show and export when
     * someone asks, and how to erase it, or why the law keeps it (`keepReason`). Used also while the plugin is off.
     * Keys are short; SHADE registers them as `<plugin>.<key>`. Labels are admin translation keys.
     */
    personalData?: PersonalDataSource[]
  }
}

/** The sources registered through plugins, so a new load can forget them. */
let registered: string[] = []

registerManifestPart({
  key: 'personalData',
  validate: (plugin, problems) => {
    for (const source of plugin.personalData ?? []) {
      const problem = shortKeyProblem('personal data source', source.key)
      if (problem) problems.push(problem)
      if (!source.erase && !source.keepReason) problems.push(`personal data source "${source.key}" needs erase or a keepReason`)
    }
    problems.push(...repeatProblems('personal data source', (plugin.personalData ?? []).map(source => source.key)))
    // A table referring to a user's account holds that user's data: a source must find and erase it (0009), unless core
    // does so itself with the account (a profile table, 0009 point 16).
    const erased = new Set((plugin.personalData ?? []).filter(source => source.erase).flatMap(source => (source.tables ?? []).map(table => getTableName(table))))
    const covered = coveredAccountTables(plugin)
    const listed = new Set((plugin.personalData ?? []).flatMap(source => (source.tables ?? []).map(table => getTableName(table))))
    for (const table of Object.values(plugin.db?.tables ?? {})) {
      if (refersToAccount(table) && !erased.has(getTableName(table)) && !covered.has(getTableName(table))) {
        problems.push(`table "${getTableName(table)}" refers to accounts: list it in the tables of a personal data source that erases`)
      }
      // A table whose rows go with an organisation (0009 point 27): a source lists it, to find it for a person and to
      // say what happens to it (an organisation's rows go with the organisation, never with one person).
      if (refersToOrganisation(table) && !listed.has(getTableName(table))) {
        problems.push(`table "${getTableName(table)}" refers to organisations: list it in the tables of a personal data source`)
      }
      // Likewise a table referring to a contact (0002 point 24): privacy finds and erases the person by contact.
      if (refersToContact(table) && !erased.has(getTableName(table))) {
        problems.push(`table "${getTableName(table)}" refers to contacts: list it in the tables of a personal data source that erases`)
      }
    }
  },
  reset: () => {
    for (const key of registered) unregisterPersonalData(key)
    registered = []
  },
  register: (plugin) => {
    for (const source of plugin.personalData ?? []) {
      const key = pluginKey(plugin.name, source.key)
      // The plugin's code runs with the plugin's context, for the admin who asked: its own services work there.
      const { find, erase } = source
      registerPersonalData({
        ...source,
        key,
        find: (ctx, email, accountIds, contactIds) => find(forPlugin(ctx, plugin.name), email, accountIds, contactIds),
        ...(erase ? { erase: (ctx, email, accountIds, contactIds) => erase(forPlugin(ctx, plugin.name), email, accountIds, contactIds) } : {})
      })
      registered.push(key)
    }
  },
  // On the consent screen: the personal data it keeps (personalData), and its tables holding accounts' data (accounts).
  capabilityLines: (plugin) => {
    const sources = (plugin.personalData ?? []).map(source => source.key)
    const tables = Object.values(plugin.db?.tables ?? {}).filter(table => refersToAccount(table) || refersToContact(table) || refersToOrganisation(table)).map(table => `table ${getTableName(table)}`)
    return { ...(sources.length ? { personalData: sources } : {}), ...(tables.length ? { accounts: tables } : {}) }
  }
})

// The personalData entry (decision 0011 point 11): its sources, by key. Trusted plugins only; never optional, since core
// finds, exports and erases what the sources keep whether or not the plugin is on.
registerCapability<Record<string, never>>({
  name: 'personalData',
  untrusted: false,
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'personalData'),
  canBeOptional: false,
  available: () => true
})

/** True when one of the table's foreign keys points at a table of contacts (`contactReference`, 0002 point 24). */
function refersToContact(table: PgTable): boolean {
  return getTableConfig(table).foreignKeys.some(key => isContactTable(key.reference().foreignTable))
}

/** True when the table's rows go with an organisation: a foreign key to organisations that cascades (`organisationReference`). */
function refersToOrganisation(table: PgTable): boolean {
  return getTableConfig(table).foreignKeys.some(key => isOrganisationTable(key.reference().foreignTable) && key.onDelete === 'cascade')
}

/** True when one of the table's foreign keys points at a table of people's accounts (`accountReference`). */
function refersToAccount(table: PgTable): boolean {
  return getTableConfig(table).foreignKeys.some(key => isAccountTable(key.reference().foreignTable))
}
