/*
 * Core's tables under row-level security (decision 0019 point 8.2): each table's owner is the module whose part lists it
 * in its `feature.ts` (the kernel's own are `KERNEL_TABLES`), opened to other owners only by the part's `policies`.
 * Registered at start with the modules (`register-modules.ts`); the row-security step (`kernel/upgrades/row-security.ts`)
 * writes the policies from it. Every table of `tables-all.ts` has exactly one owner, or `coreRowTables` throws.
 */
import { getTableName, isTable } from 'drizzle-orm'
import type { FeatureManifest, TablePolicy } from '../kernel/feature.ts'
import { KERNEL_TABLES, type RowTable } from '../kernel/upgrades/row-security.ts'
import codesFeature from '../modules/business/codes/feature.ts'
import countryFeature from '../modules/business/country/feature.ts'
import fiscalRecordsFeature from '../modules/business/fiscal-records/feature.ts'
import holdsFeature from '../modules/business/holds/feature.ts'
import lifecycleFeature from '../modules/business/lifecycle/feature.ts'
import locationsFeature from '../modules/business/locations/feature.ts'
import mailingListsFeature from '../modules/business/mailing-lists/feature.ts'
import moneyFeature from '../modules/business/money/feature.ts'
import numberingFeature from '../modules/business/numbering/feature.ts'
import taxFeature from '../modules/business/tax/feature.ts'
import termsFeature from '../modules/business/terms/feature.ts'
import timeRulesFeature from '../modules/business/time-rules/feature.ts'
import accountsFeature from '../modules/accounts/accounts/feature.ts'
import aiFeature from '../modules/ai/ai/feature.ts'
import auditFeature from '../modules/audit/audit/feature.ts'
import backupsFeature from '../modules/backups/backups/feature.ts'
import cacheFeature from '../modules/cache/cache/feature.ts'
import channelsFeature from '../modules/channels/channels/feature.ts'
import consentFeature from '../features/consent/feature.ts'
import contactsFeature from '../modules/contacts/contacts/feature.ts'
import countryNlFeature from '../modules/country-nl/country-nl/feature.ts'
import contentDeliveryFeature from '../modules/delivery/content-delivery/feature.ts'
import dashboardFeature from '../modules/admin-shell/dashboard/feature.ts'
import dataMigrationsFeature from '../modules/operations/data-migrations/feature.ts'
import dataFeature from '../features/data/feature.ts'
import emailFeature from '../modules/email/email/feature.ts'
import entriesFeature from '../modules/content/entries/feature.ts'
import errorsFeature from '../modules/errors/errors/feature.ts'
import filesFeature from '../modules/files/files/feature.ts'
import healthFeature from '../modules/operations/health/feature.ts'
import instanceExportFeature from '../features/instance-export/feature.ts'
import kvFeature from '../modules/kv/kv/feature.ts'
import limitsFeature from '../modules/operations/limits/feature.ts'
import mediaFeature from '../modules/media/media/feature.ts'
import notifyFeature from '../modules/notify/notify/feature.ts'
import pathsFeature from '../modules/content/paths/feature.ts'
import packagesFeature from '../modules/packages/packages/feature.ts'
import presenceFeature from '../modules/content/presence/feature.ts'
import previewFeature from '../modules/content/preview/feature.ts'
import privacyFeature from '../features/privacy/feature.ts'
import programsFeature from '../modules/programs/programs/feature.ts'
import queueFeature from '../modules/operations/queue/feature.ts'
import realtimeFeature from '../modules/realtime/realtime/feature.ts'
import referencesFeature from '../modules/content/references/feature.ts'
import retentionFeature from '../features/retention/feature.ts'
import searchFeature from '../modules/search/search/feature.ts'
import settingsFeature from '../modules/settings/settings/feature.ts'
import statusFeature from '../modules/operations/status/feature.ts'
import teamFeature from '../modules/team/team/feature.ts'
import trashFeature from '../modules/content/trash/feature.ts'
import upgradesFeature from '../modules/operations/upgrades/feature.ts'
import webhooksFeature from '../modules/webhooks/webhooks/feature.ts'
import fieldsFeature from '../modules/content/fields/feature.ts'
import { MODULES } from './modules.ts'
import * as allTables from './tables-all.ts'

/** Every part's manifest, by folder name. */
export const FEATURES: Readonly<Record<string, FeatureManifest>> = {
  'codes': codesFeature,
  'country': countryFeature,
  'fiscal-records': fiscalRecordsFeature,
  'holds': holdsFeature,
  'lifecycle': lifecycleFeature,
  'locations': locationsFeature,
  'mailing-lists': mailingListsFeature,
  'money': moneyFeature,
  'numbering': numberingFeature,
  'tax': taxFeature,
  'terms': termsFeature,
  'time-rules': timeRulesFeature,
  'accounts': accountsFeature,
  'ai': aiFeature,
  'audit': auditFeature,
  'backups': backupsFeature,
  'cache': cacheFeature,
  'channels': channelsFeature,
  'consent': consentFeature,
  'contacts': contactsFeature,
  'country-nl': countryNlFeature,
  'content-delivery': contentDeliveryFeature,
  'dashboard': dashboardFeature,
  'data-migrations': dataMigrationsFeature,
  'data': dataFeature,
  'email': emailFeature,
  'entries': entriesFeature,
  'errors': errorsFeature,
  'files': filesFeature,
  'health': healthFeature,
  'instance-export': instanceExportFeature,
  'kv': kvFeature,
  'limits': limitsFeature,
  'media': mediaFeature,
  'notify': notifyFeature,
  'paths': pathsFeature,
  'packages': packagesFeature,
  'presence': presenceFeature,
  'preview': previewFeature,
  'privacy': privacyFeature,
  'programs': programsFeature,
  'queue': queueFeature,
  'realtime': realtimeFeature,
  'references': referencesFeature,
  'retention': retentionFeature,
  'search': searchFeature,
  'settings': settingsFeature,
  'status': statusFeature,
  'team': teamFeature,
  'trash': trashFeature,
  'upgrades': upgradesFeature,
  'webhooks': webhooksFeature,
  'fields': fieldsFeature
}

/**
 * Core's reads between owners (decision 0003 point 20.2): a statement of one module that reads another module's table
 * inside its own query, where going through the owner's function would cost a query per row or more. Each entry opens
 * the table, by its exported name, to `to` with the narrowest verbs and says why. A list that only shrinks: an entry
 * goes when the reading module calls the owner's function instead, and a new one is reviewed with the row-level
 * decision table's snapshot.
 */
export const CROSS_OWNER: readonly TablePolicy[] = [
  { table: 'contacts', to: 'business', verbs: ['select'], why: 'mailing lists are keyed to contacts: their screens and sends read the address in the same query' },
  { table: 'emailSuppressions', to: 'business', verbs: ['select'], why: 'a mailing list shows a standing block on a subscriber’s address in the same query that lists them' }
]

/** Core's tables, each with its owner and the owners it is opened to, by name in the database. */
export function coreRowTables(features: Readonly<Record<string, FeatureManifest>> = FEATURES, crossOwner: readonly TablePolicy[] = CROSS_OWNER): RowTable[] {
  const moduleOf = new Map(MODULES.flatMap(module => module.parts.map(part => [part, module.name] as const)))
  const exported = allTables as Record<string, unknown>
  const tables: RowTable[] = [...KERNEL_TABLES]
  for (const [part, feature] of Object.entries(features)) {
    const owner = moduleOf.get(part)
    if (!owner) throw new Error(`Row-level security: part ${part} is in no module`)
    for (const { table } of [...feature.policies ?? [], ...feature.unguarded ?? []]) {
      if (!feature.tables.includes(table)) throw new Error(`Row-level security: ${part} opens ${table}, which is not one of its tables`)
    }
    for (const name of feature.tables) {
      const table = exported[name]
      if (!isTable(table)) throw new Error(`Row-level security: ${part} lists ${name}, which is no table of tables-all.ts`)
      const opened = [...feature.policies ?? [], ...crossOwner].filter(policy => policy.table === name).map(({ to, verbs, why }) => ({ to, verbs, why }))
      const unguarded = feature.unguarded?.find(entry => entry.table === name)?.why
      tables.push({ table: getTableName(table), owner, opened, ...(unguarded === undefined ? {} : { unguarded }) })
    }
  }
  const listed = new Set(Object.values(features).flatMap(feature => feature.tables))
  for (const { table } of crossOwner) {
    if (!listed.has(table)) throw new Error(`Row-level security: CROSS_OWNER opens ${table}, which no part lists`)
  }
  const owners = new Map<string, string>()
  for (const { table, owner } of tables) {
    const before = owners.get(table)
    if (before) throw new Error(`Row-level security: table ${table} is listed by ${before} and ${owner}`)
    owners.set(table, owner)
  }
  const unowned = Object.values(exported).filter(isTable).map(table => getTableName(table)).filter(name => !owners.has(name))
  if (unowned.length) throw new Error(`Row-level security: no part lists ${unowned.join(', ')}`)
  return tables
}
