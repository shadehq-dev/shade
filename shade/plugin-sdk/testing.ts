/*
 * The plugin SDK's test harness (`@shadestack/plugin-sdk/testing`, decision 0031): a test database and the switches
 * a plugin's tests set up core with. Tests drive core's services through the public core entry
 * (`@shadestack/core/services`); the rest of core stays out of reach for them too.
 */
// Core's blocks register themselves, as in the running server: pages built in tests can use them.
import '../blocks'

export { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../platform/db/testing'
// Core's tables, to seed and check an instance in tests; plugin code itself uses the services (decision 0050).
export * as tables from '../exports/tables'
export { noopHooks } from '../platform/hooks'
/**
 * A context for a plugin's own tests, as core makes one when it calls the plugin (routes, hooks, data sources): the
 * given actor stays, and the plugin's code may read its own settings (`getPluginSettings`), which it may only on a
 * context core made for it (decision 0055). `pluginContext(ctx, 'shop')`.
 */
export { asPlugin as pluginContext } from '../platform/context'
/**
 * The context a plugin's visitor route gets when `visitor` calls it (decision 0070), for testing services that give
 * visitor groups: `assignVisitorGroup` gives only as the visitor of the request its context was made for.
 * `visitorRouteContext(pluginContext(ctx, 'shop'), request.visitor)`.
 */
export { visitorRouteContext } from '../platform/context'
export { createVault } from '../platform/vault'
export { registerCollectionActions, resetPermissions } from '../platform/permissions'
export { builtinCollections, clearCollections, registerCollections } from '../features/entries/shared'
export { isPluginOn, loadPlugins, setPluginSwitch, validatePlugin } from '../exports/plugins'
// A plugin's texts in both admin languages, as SHADE checks its own (tools/texts.ts).
export { checkPluginTexts } from './tools/texts'
export type { EmailDriver } from '../features/email/server/drivers/types'
export type { PaymentProvider } from '../features/payments/server/providers/types'

/*
 * Core's services that plugin tests drive, the way an instance would: content, plugins (switch, settings, turning
 * off), payments, privacy, retention, redirects and the audit log. For tests only: less stable than the SDK itself,
 * since they follow core's own services.
 */
export {
  createEntry,
  createRedirect,
  deletePluginBackup,
  deliverMissedPaymentStatuses,
  erasePersonalData,
  exportPluginData,
  findPersonalData,
  getEntry,
  getPluginBackup,
  getPluginImpact,
  getPublicPage,
  getRetention,
  handlePaymentWebhook,
  listAudit,
  listEntries,
  listPayments,
  listPluginBackups,
  listPlugins,
  listPublicEntries,
  listPublicPages,
  listPublicRedirects,
  publishEntry,
  purgeExpired,
  refreshPluginSwitch,
  resolveDataSource,
  setPluginEnabled,
  turnOffPlugin,
  uninstallPlugin,
  updateEmailSettings,
  updatePaymentSettings,
  updatePluginSettings
} from '../exports/core'
