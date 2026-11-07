/*
 * The plugin SDK's test harness (`@shadestack/plugin-sdk/testing`, decision 0009): a test database and the switches
 * a plugin's tests set up core with. Tests drive core's services through the public core entry
 * (`@shadestack/core/services`); the rest of core stays out of reach for them too.
 */
import { asPlugin, type ServiceContext } from '../kernel/context'
import type { ShadePlugin } from '../kernel/plugins/define'
import { notFound } from '../kernel/errors'
import { emptyStyleSheet, themeVariables } from '@shadestack/styles'
import { PAGE_TYPE, type TypeEnvironment } from '@shadestack/tree'
import { findDataSource } from '../features/data/server'
import { fieldsExpressionType, SITE_EXPRESSION_TYPE, sourceItemType, VISITOR_EXPRESSION_TYPE } from '../features/data/shared'
import { DEFAULT_THEME } from '../features/settings/shared/theme'
import { findVisitorRoute, loadPlugins } from '../kernel/plugins/loader'
import { SYSTEM_ACTOR_ID } from '../kernel/actor'
import { forPlugin } from '../kernel/context'
import type { Database } from '../kernel/db'
import { createTestDatabase } from '../kernel/db/testing'
import { noopHooks } from '../kernel/hooks'
import { registerCollectionActions, resetPermissions } from '../kernel/permissions'
import { setPluginSwitch } from '../kernel/plugins/switch'
import { createVault } from '../kernel/vault'
import { builtinCollections, clearCollections, registerCollections, type CollectionConfig } from '../features/entries/shared'
import { settings as settingsTable } from '../features/settings/server/settings.sql'
import { plugins as pluginsTable } from '../features/plugin-manager/server/plugins.sql'
import { memoryServiceHost } from '../features/services/server/memory-host'
import { services as servicesTable } from '../features/services/server/services.sql'
import { ServiceDeclaration } from '../features/services/shared/services'
import type { ServiceHost, ServiceHostCall } from '../kernel/ports'
import { checkComponent as checkComponentInCode, type CheckComponentOptions, type ComponentInCode } from './tools/components'

export { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../kernel/db/testing'
// Core's tables, to seed and check an instance in tests; plugin code itself uses the services (decision 0009).
export * as tables from '../exports/tables'
export { noopHooks } from '../kernel/hooks'
/**
 * A context for a plugin's own tests, as core makes one when it calls the plugin (routes, hooks, data sources): the
 * given actor stays, and the plugin's code may read its own settings (`getPluginSettings`), which it may only on a
 * context core made for it (decision 0008). `pluginContext(ctx, 'shop')`.
 */
export { forPlugin as pluginContext } from '../kernel/context'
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
// The team's custom roles (`setCustomRoles([{ key, actions }])`), for tests of what a plugin lets each role do; `resetPermissions` forgets them.
export { registerCollectionActions, resetPermissions, setCustomRoles } from '../kernel/permissions'
export { builtinCollections, clearCollections, registerCollections } from '../features/entries/shared'
export { isPluginOn, loadPlugins, setPluginSwitch, validatePlugin } from '../exports/plugins'
// A plugin's texts in both admin languages, as SHADE checks its own (tools/texts.ts).
export { checkPluginTexts } from './tools/texts'
export type { CheckComponentOptions, ComponentInCode } from './tools/components'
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
  sendDueNotifications,
  setPluginEnabled,
  turnOffPlugin,
  uninstallPlugin,
  updateEmailSettings,
  updatePaymentSettings,
  updatePluginSettings
} from '../exports/core'

// What the read API's manifest part and the paths registry need in a plugin's tests (decision 0013): where entries live, the
// moves that follow a publish, preview tokens and worker checks as the API makes them.
export { createPreviewTokens, followPublicPaths, getPublicSite, pluginReader, readPluginModel, updateSettings, uploadMedia } from '../exports/core'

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
  const result = process.run(asPlugin(ctx, plugin.name), stop.signal).then(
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

/**
 * What is wrong with a component written in code (a starter a plugin gives the website editor), as the editor would
 * refuse it when an admin adds it (review rendering 3): `expect(checkComponent(starter, { uses: STARTERS })).toEqual([])`.
 * It reads what the loaded plugins give, as the editor does: their data sources' items and their visitor routes'
 * answers, with the page's and the site's fields, so load the plugin first (`loadPlugins([plugin])`); its styles read
 * the default theme's variables, as a new site has them.
 */
export function checkComponent(component: ComponentInCode, options: CheckComponentOptions = {}): string[] {
  const styles = { ...emptyStyleSheet(), variables: [themeVariables(DEFAULT_THEME)] }
  return checkComponentInCode(component, { types: starterTypes(), visitorRoutes: findVisitorRoute, styles, ...options })
}

/**
 * What a starter's bindings read when it is added, as the website plugin types them: no fields of its own page, the
 * site, the page in each language, the visitor in a server island and the items of the data sources that are loaded.
 */
function starterTypes(): TypeEnvironment {
  const items = (name: string) => {
    const source = findDataSource(name)
    return source ? sourceItemType(source.item) : undefined
  }
  return { entry: fieldsExpressionType([]), site: SITE_EXPRESSION_TYPE, page: PAGE_TYPE, visitor: VISITOR_EXPRESSION_TYPE, sources: ({ source }) => items(source) }
}

export interface TestInstanceOptions {
  /** Each plugin's own folder, by name, or one folder holding a folder per plugin (`loadPlugins`'). */
  pluginDirs?: Readonly<Record<string, string>>
  pluginsDir?: string
  /** The site's settings, over the harness's (site name Voorbeeld, Dutch, at https://example.org). */
  site?: Record<string, unknown>
  /** Each plugin's stored settings, by name: every plugin given is installed and on. */
  settings?: Readonly<Record<string, Record<string, unknown>>>
  /** What every context carries besides the harness's (a mail driver, a payment provider, messages). */
  context?: () => Partial<ServiceContext>
}

export interface TestInstance {
  db: Database
  /**
   * A context as the plugin's code gets it, acting for `role` (`null`: nobody signed in): the plugin's own (`plugin`,
   * default the first given), with files refused, a rebuild that does nothing and the harness's vault.
   */
  ctx: (role?: 'admin' | 'editor' | 'ai' | null, options?: { plugin?: string, extra?: Partial<ServiceContext> }) => ServiceContext
  /** Switches the plugins off, forgets their collections and permissions, and drops the database. */
  close: () => Promise<void>
}

/**
 * An instance for a plugin's tests (review plugins 18): a fresh test database with core's and the plugins' tables
 * (migrated), their collections and permissions registered, the plugins installed and on with `settings`, and the
 * site's settings. `beforeAll(async () => { shop = await testInstance([commerce], { pluginsDir }) })`,
 * `afterAll(() => shop.close())`, then `shop.ctx()` for an admin's context. What a test needs besides (entries, a
 * payment provider) it adds itself.
 */
export async function testInstance(plugins: readonly ShadePlugin[], options: TestInstanceOptions = {}): Promise<TestInstance> {
  const collections = [...builtinCollections, ...plugins.flatMap(plugin => (plugin.collections ?? []) as CollectionConfig[])]
  registerCollections(collections)
  registerCollectionActions(collections)
  const test = await createTestDatabase()
  const names = plugins.map(plugin => plugin.name)
  try {
    await loadPlugins(plugins, { db: test.db, migrate: true, ...(options.pluginDirs ? { pluginDirs: options.pluginDirs } : {}), ...(options.pluginsDir ? { pluginsDir: options.pluginsDir } : {}) })
    setPluginSwitch(names, names)
    await test.db.insert(settingsTable).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' }, ...options.site } as never
    })
    for (const name of names) await test.db.insert(pluginsTable).values({ name, enabled: true, settings: options.settings?.[name] ?? {} })
  } catch (error) {
    await test.drop()
    throw error
  }
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')
  return {
    db: test.db,
    ctx: (role = 'admin', { plugin = names[0]!, extra = {} } = {}) => forPlugin({
      db: test.db,
      actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'Test' } : null,
      via: role ? 'admin' : 'api',
      get files(): never {
        throw new Error('The test instance has no files driver: give one in extra')
      },
      rebuild: { request: () => {}, flush: async () => {} },
      hooks: noopHooks,
      vault,
      apiUrl: 'https://admin.example.org',
      ...options.context?.(),
      ...extra
    } as ServiceContext, plugin),
    close: async () => {
      setPluginSwitch([], [])
      clearCollections()
      resetPermissions()
      await test.drop()
    }
  }
}

/** What a stand-in service answers one call (`fakeServiceHost`): a status (200 by default), headers and a body. */
export type FakeServiceAnswer = (call: ServiceHostCall) => { status?: number, headers?: Record<string, string>, body?: string | Uint8Array }

export interface FakeServiceHost {
  /** The host to give the context: `testInstance(plugins, { context: () => ({ host: fake.host }) })`. */
  host: ServiceHost
  /** Every call it got, in order, with the service's name. */
  calls: (ServiceHostCall & { name: string })[]
}

/**
 * A stand-in for the host of the client's services (decision 0024), for a plugin's tests of its `callService` calls:
 * each service named is approved in the test database and running on the host, and answers what its function says (an
 * echo of the method and path by default). The plugin's `services` capability still decides what it may call.
 * `const fake = await fakeServiceHost(shop.db, { 'price-model': () => ({ body: '{"price":12}' }) })`, then
 * `shop.ctx('admin', { extra: { host: fake.host } })`.
 */
export async function fakeServiceHost(db: Database, answers: Readonly<Record<string, FakeServiceAnswer | undefined>>): Promise<FakeServiceHost> {
  const memory = memoryServiceHost()
  for (const name of Object.keys(answers)) {
    const declaration = ServiceDeclaration.parse({
      name,
      description: `A stand-in for ${name}`,
      image: `registry.example.org/test/${name}@sha256:${'0'.repeat(64)}`,
      limits: { cpus: 1, memoryMb: 128, diskMb: 64 },
      ports: [8080]
    })
    await db.insert(servicesTable).values({ name, description: declaration.description, declaration, imageDigest: `sha256:${'0'.repeat(64)}`, status: 'approved', approvedAt: new Date() })
      .onConflictDoUpdate({ target: servicesTable.name, set: { declaration, status: 'approved' } })
    await memory.host.register(declaration, true)
    await memory.host.start(name, 'shd_a-stand-in-token-for-tests')
  }
  memory.answer = (name, call) => {
    const answer = answers[name]?.(call) ?? { headers: { 'content-type': 'text/plain' }, body: `${call.method} ${call.path}` }
    return { status: answer.status ?? 200, headers: answer.headers ?? {}, body: typeof answer.body === 'string' ? new TextEncoder().encode(answer.body) : answer.body ?? new Uint8Array() }
  }
  return { host: memory.host, calls: memory.calls }
}
