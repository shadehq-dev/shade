/*
 * The plugin SDK's test harness (`@shadestack/plugin-sdk/testing`, decision 0009): a test database and the switches
 * a plugin's tests set up core with. Tests drive core's services through the public core entry
 * (`@shadestack/core/services`); the rest of core stays out of reach for them too.
 */
// Core's blocks register themselves, as in the running server: pages built in tests can use them.
import '../blocks'
import { matchPluginRead, pluginReadPath, pluginReadRoutes, readPluginModel } from '../exports/core'
import { installedPlugins } from '../exports/plugins'
import { asPlugin as pluginContext, asPluginItself, type ServiceContext } from '../kernel/context'
import type { ShadePlugin } from '../kernel/plugins/define'
import { notFound } from '../kernel/errors'

export { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../kernel/db/testing'
// Core's tables, to seed and check an instance in tests; plugin code itself uses the services (decision 0009).
export * as tables from '../exports/tables'
export { noopHooks } from '../kernel/hooks'
/**
 * A context for a plugin's own tests, as core makes one when it calls the plugin (routes, hooks, data sources): the
 * given actor stays, and the plugin's code may read its own settings (`getPluginSettings`), which it may only on a
 * context core made for it (decision 0008). `pluginContext(ctx, 'shop')`.
 */
export { asPlugin as pluginContext } from '../kernel/context'
/**
 * The context a plugin's user route gets when `user` calls it (decision 0011), for testing services that give
 * user roles: `assignUserRole` gives only as the user of the request its context was made for.
 * `userRouteContext(pluginContext(ctx, 'shop'), request.user)`.
 */
export { userRouteContext } from '../kernel/context'
export { createVault } from '../kernel/vault'
// Stand-ins for the network under `pluginFetch` (a resolver, the connection): plugin tests never call the internet.
export { stubPluginNetwork } from '../features/plugin-manager/server/network'
export type { OutboundRequest, OutboundSeams } from '../kernel/outbound'
export { registerCollectionActions, resetPermissions } from '../kernel/permissions'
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

// What the read API's manifest part and the paths registry need in a plugin's tests (decision 0013): where entries live, the
// moves that follow a publish, preview tokens and worker checks as the API makes them.
export { createPreviewTokens, createThreadChecks, followPublicPaths, getPublicSite, inThreadChecks, pluginReader, readPluginModel, updateSettings, uploadMedia } from '../exports/core'

/*
 * Names 0.1.0 had for the website's read models and redirects, which the website plugin keeps since decision 0013.
 * They keep working for as long as the contract keeps them (decision 0009), through what plugins add: the read API's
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
 * @deprecated Since 0.1.0: the site's pages are the website plugin's read models (decision 0013); read them as the
 * read API does, under the plugin's prefix: `readPluginModel(ctx, '/<plugin>/pages/by-slug', { slug, locale })`.
 */
export function getPublicPage(ctx: ServiceContext, slug: string, locale?: string): Promise<unknown> {
  return readFromThePluginServing(ctx, '/pages/by-slug', { slug, ...(locale ? { locale } : {}) })
}

/** @deprecated Since 0.1.0: `readPluginModel(ctx, '/<plugin>/pages')` (decision 0013). */
export function listPublicPages(ctx: ServiceContext): Promise<unknown> {
  return readFromThePluginServing(ctx, '/pages')
}

/** @deprecated Since 0.1.0: `readPluginModel(ctx, '/<plugin>/redirects')` (decision 0013). */
export function listPublicRedirects(ctx: ServiceContext): Promise<unknown> {
  return readFromThePluginServing(ctx, '/redirects')
}

/**
 * @deprecated Since 0.1.0: redirects are the website plugin's (decision 0013); call its service. Until then this adds one
 * through the route of an installed plugin that takes `POST /redirects`, as the editor would.
 */
export async function createRedirect(ctx: ServiceContext, input: { from: string, to: string, status?: 301 | 302, note?: string }): Promise<unknown> {
  for (const plugin of installedPlugins()) {
    const route = plugin.server?.routes.find(candidate => candidate.method === 'POST' && candidate.path === '/redirects' && (candidate.auth ?? 'session') === 'session')
    if (route) return route.handler(pluginContext(ctx, plugin.name), { params: {}, query: {}, body: input, headers: {}, ip: null })
  }
  throw notFound('No installed plugin keeps redirects')
}

/** How a process ended in `runProcessOnce`. */
export interface ProcessRunOnce {
  /**
   * `stopped`: it returned after its signal aborted, as a process should. `ended`: it returned before that, which the
   * worker counts as a crash. `threw`: it threw before its signal aborted (`error`), a crash too. `timeout`: it was
   * still running its stop timeout after the signal aborted, and the worker would have terminated its thread.
   */
  ended: 'stopped' | 'ended' | 'threw' | 'timeout'
  error?: unknown
}

/**
 * Runs one of a plugin's processes once, in this thread, as the worker would (decision 0010 point 16): as the plugin's
 * own actor, with a signal that aborts after `forMs` (default 100), then waits its `stopTimeoutMs` (from the manifest's
 * `process` capability, default 10 000) for it to return. For a plugin's own tests: that its process does its work as
 * its own actor, and honours its signal. `runProcessOnce(ctx, plugin, 'presence', { forMs: 1000 })`.
 */
export async function runProcessOnce(ctx: ServiceContext, plugin: ShadePlugin, name: string, options: { forMs?: number } = {}): Promise<ProcessRunOnce> {
  const process = plugin.processes?.find(candidate => candidate.name === name)
  if (!process) throw notFound(`The ${plugin.name} plugin has no process named ${name}`)
  const params = (plugin.capabilities?.process as { processes?: Record<string, { stopTimeoutMs?: number }> } | undefined)?.processes?.[name]
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const result = process.run(asPluginItself(ctx, plugin.name), stop.signal).then(
    (): ProcessRunOnce => ({ ended: stop.signal.aborted ? 'stopped' : 'ended' }),
    (error: unknown): ProcessRunOnce => (stop.signal.aborted ? { ended: 'stopped', error } : { ended: 'threw', error })
  )
  const aborted = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      stop.abort()
      resolve()
    }, options.forMs ?? 100)
  })
  const first = await Promise.race([result, aborted.then(() => null)])
  if (first) {
    clearTimeout(timer)
    return first
  }
  let waited: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<ProcessRunOnce>((resolve) => {
    waited = setTimeout(() => resolve({ ended: 'timeout' }), params?.stopTimeoutMs ?? 10_000)
  })
  const ended = await Promise.race([result, timeout])
  clearTimeout(waited)
  return ended
}
