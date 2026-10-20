/*
 * The plugin SDK's test harness (`@shadestack/plugin-sdk/testing`, decision 0031): a test database and the switches
 * a plugin's tests set up core with. Tests drive core's services through the public core entry
 * (`@shadestack/core/services`); the rest of core stays out of reach for them too.
 */
// Core's blocks register themselves, as in the running server: pages built in tests can use them.
import '../blocks'
import { matchPluginRead, pluginReadPath, pluginReadRoutes, readPluginModel } from '../exports/core'
import { installedPlugins } from '../exports/plugins'
import { asPlugin as pluginContext, type ServiceContext } from '../platform/context'
import { notFound } from '../platform/errors'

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
  deletePluginBackup,
  deliverMissedPaymentStatuses,
  erasePersonalData,
  exportPluginData,
  findPersonalData,
  getEntry,
  getPluginBackup,
  getPluginImpact,
  getRetention,
  handlePaymentWebhook,
  listAudit,
  listEntries,
  listPayments,
  listPluginBackups,
  listPlugins,
  listPublicEntries,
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

// What the read API's slot and the paths registry need in a plugin's tests (decision 0059): where entries live, the
// moves that follow a publish, preview tokens and worker checks as the API makes them.
export { createPreviewTokens, createWorkerChecks, followPublicPaths, getPublicSite, inThreadChecks, pluginReader, readPluginModel, updateSettings, uploadMedia } from '../exports/core'

/*
 * Names 0.1.0 had for the website's read models and redirects, which the website plugin keeps since decision 0059.
 * They keep working for as long as the contract keeps them (decision 0057), through what plugins add: the read API's
 * slot and a plugin's own route. They read the route of whichever plugin that is on serves it, under that plugin's
 * prefix: core names no plugin.
 */

/** What the read model at `path` of the plugin that is on and serves one gives: `/pages` → `/<plugin>/pages`. */
async function readFromThePluginServing(ctx: ServiceContext, path: string, query: Record<string, string> = {}): Promise<unknown> {
  const found = pluginReadRoutes().find(({ plugin, route }) => route.path === path && matchPluginRead(pluginReadPath(plugin, path)))
  if (!found) throw notFound(`No plugin that is on serves ${path}`)
  return readPluginModel(ctx, pluginReadPath(found.plugin, path), query)
}

/**
 * @deprecated Since 0.1.0: the site's pages are the website plugin's read models (decision 0059); read them as the
 * read API does, under the plugin's prefix: `readPluginModel(ctx, '/<plugin>/pages/by-slug', { slug, locale })`.
 */
export function getPublicPage(ctx: ServiceContext, slug: string, locale?: string): Promise<unknown> {
  return readFromThePluginServing(ctx, '/pages/by-slug', { slug, ...(locale ? { locale } : {}) })
}

/** @deprecated Since 0.1.0: `readPluginModel(ctx, '/<plugin>/pages')` (decision 0059). */
export function listPublicPages(ctx: ServiceContext): Promise<unknown> {
  return readFromThePluginServing(ctx, '/pages')
}

/** @deprecated Since 0.1.0: `readPluginModel(ctx, '/<plugin>/redirects')` (decision 0059). */
export function listPublicRedirects(ctx: ServiceContext): Promise<unknown> {
  return readFromThePluginServing(ctx, '/redirects')
}

/**
 * @deprecated Since 0.1.0: redirects are the website plugin's (decision 0059); call its service. Until then this adds one
 * through the route of an installed plugin that takes `POST /redirects`, as the editor would.
 */
export async function createRedirect(ctx: ServiceContext, input: { from: string, to: string, status?: 301 | 302, note?: string }): Promise<unknown> {
  for (const plugin of installedPlugins()) {
    const route = plugin.server?.routes.find(candidate => candidate.method === 'POST' && candidate.path === '/redirects' && (candidate.auth ?? 'session') === 'session')
    if (route) return route.handler(pluginContext(ctx, plugin.name), { params: {}, query: {}, body: input, headers: {}, ip: null })
  }
  throw notFound('No installed plugin keeps redirects')
}
