import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * The plugin SDK is a promise to plugin authors (decision 0031): what it exports changes deliberately, never as a
 * side effect of a refactor in core. Adding or removing a name means updating this list and the plugins guide.
 */

const SHARED = [
  'Calendar', 'CalendarSettings', 'ConsentText', 'GivenConsent', 'Id', 'ImageValue', 'ListQuery', 'Payment',
  'PaymentStatus', 'RichTextValue', 'Timestamp', 'defineBlock', 'defineCollection', 'displayValue', 'itemContext'
]

const SERVER = [
  ...SHARED,
  'SHADE_VERSION', 'SYSTEM_ACTOR_ID', 'ShadeError', 'addDays', 'assertCan', 'availableSlots', 'cancelBooking', 'cancelPayment',
  'conflict', 'createCheckout', 'createdAt', 'definePlugin', 'ensureCalendar', 'forbidden', 'getPaymentById',
  'getPluginSettings', 'id', 'isShadeError', 'itemPathsOf', 'languageGroups', 'likePattern', 'listPublicEntries',
  'localParts', 'normalizeUuid', 'notFound', 'pageOf', 'parseInput', 'readSiteSettings', 'recordAudit',
  'refundPayment', 'reserveSlot', 'sendEmail', 'toIso', 'toIsoOrNull', 'unauthorized', 'updateCalendar',
  'validation', 'zonedInstant',
  // Instead of core's tables (decision 0050): a column referring to an editor, and the site's addresses.
  'collectionReferences', 'isSitePath', 'userReference',
  // Data that belongs to a signed-in visitor (decision 0053).
  'ownedBy', 'visitorReference',
  // Content services, as the context's actor: the editor, or the plugin itself with its uses (decision 0055).
  'createEntry', 'deleteEntry', 'getEntry', 'listEntries', 'publishEntry', 'saveEntry', 'unpublishEntry',
  'getMedia', 'listMedia', 'uploadMedia',
  // The plugin's own actor, for a data source that reads with the plugin's grants (decision 0055).
  'actAsPlugin',
  // What a route of a plugin's settings section checks: only admins configure plugins (decision 0056).
  'assertPluginAdmin',
  // The columns of collections' tables (shade-plugin collections).
  'auditColumns', 'childColumns', 'entryId', 'linkKindCheck', 'localeColumns', 'publishingColumns', 'singletonCheck',
  'singletonId', 'versionColumns', 'versionIntegerParent', 'versionUuidParent'
]

const TESTING = [
  'TEST_DATABASE_URL', 'builtinCollections', 'clearCollections', 'createTestDatabase', 'createVault', 'isPluginOn',
  'loadPlugins', 'noopHooks', 'pluginContext', 'registerCollectionActions', 'registerCollections', 'resetPermissions',
  'setPluginSwitch', 'tables', 'validatePlugin',
  // A plugin's texts in both admin languages.
  'checkPluginTexts',
  // Core's services, for driving an instance in a plugin's tests.
  'createEntry', 'createRedirect', 'deletePluginBackup', 'deliverMissedPaymentStatuses', 'erasePersonalData',
  'exportPluginData', 'findPersonalData', 'getEntry', 'getPluginBackup', 'getPluginImpact', 'getPublicPage',
  'getRetention', 'handlePaymentWebhook', 'listAudit', 'listEntries', 'listPayments', 'listPluginBackups',
  'listPlugins', 'listPublicEntries', 'listPublicPages', 'listPublicRedirects', 'publishEntry', 'purgeExpired',
  'refreshPluginSwitch', 'resolveDataSource', 'setPluginEnabled', 'turnOffPlugin', 'uninstallPlugin',
  'updateEmailSettings', 'updatePaymentSettings', 'updatePluginSettings'
]

const names = (module: object) => Object.keys(module).sort()

describe('the plugin SDK', () => {
  it('exports exactly the shared names', async () => {
    expect(names(await import('./shared'))).toEqual([...SHARED].sort())
  })

  it('exports exactly the server names, the shared ones included', async () => {
    expect(names(await import('./server'))).toEqual([...SERVER].sort())
  })

  // The harness loads core's services: slower to import than the 5 seconds a test gets by default.
  it('exports exactly the test harness', async () => {
    expect(names(await import('./testing'))).toEqual([...TESTING].sort())
  }, 30_000)
})

describe('core’s fixture plugins, written like any plugin', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const pluginsDir = join(root, 'platform', 'plugins', 'fixtures')
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'migrations' ? [] : sources(path)
    return /\.(ts|vue|astro)$/.test(entry.name) ? [path] : []
  })

  it('reach core only through the SDK (tests also through the public core entry)', () => {
    const outside: string[] = []
    for (const dir of readdirSync(pluginsDir, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
      const pluginRoot = join(pluginsDir, dir.name)
      for (const file of sources(pluginRoot)) {
        const allowed = file.endsWith('.test.ts') ? ['plugin-sdk', join('exports', 'core.ts')] : ['plugin-sdk']
        for (const [, specifier] of readFileSync(file, 'utf8').matchAll(/\b(?:from|import)\s+['"](\.[^'"]+)['"]/g)) {
          const target = resolve(dirname(file), specifier!)
          if (target.startsWith(pluginRoot + sep)) continue
          const inShade = relative(root, target)
          if (!allowed.some(prefix => inShade === prefix || inShade.startsWith(prefix + sep) || `${inShade}.ts` === prefix)) {
            outside.push(`${relative(root, file)} → ${specifier}`)
          }
        }
      }
    }
    expect(outside).toEqual([])
  })
})
