/*
 * The plugin SDK's test harness (`@shadestack/plugin-sdk/testing`, decision 0012): a test database and the switches
 * a plugin's tests set up core with. Tests drive core's services through the public core entry
 * (`@shadestack/core/services`); the rest of core stays out of reach for them too.
 */
import { eq } from 'drizzle-orm'
import { asPlugin, type ServiceContext } from '../kernel/context.ts'
import { useLink, viewLink } from '../business/codes/server/index.ts'
import type { LinkView } from '../business/codes/shared/index.ts'
import type { ShadePlugin } from '../kernel/plugins/define.ts'
import { notFound } from '../kernel/errors.ts'
import { loadPlugins } from '../kernel/plugins/loader.ts'
import { SYSTEM_ACTOR_ID } from '../kernel/actor.ts'
import { bindPrincipal, forPlugin } from '../kernel/context.ts'
import type { Database } from '../kernel/db/index.ts'
import { createTestDatabase, ownerOfTestDatabase } from '../kernel/db/testing.ts'
import { MAIN_TENANT, scopedDb } from '../kernel/data/scoped.ts'
import { resetPermissions } from '../kernel/permissions.ts'
// The modules and their permissions, as at start: `resetPermissions` keeps them.
import '../exports/register-modules.ts'
import { setPluginSwitch } from '../kernel/plugins/switch.ts'
import { createVault } from '../kernel/vault.ts'
import { readLocales, setPluginMessages } from '../kernel/messages.ts'
import { builtinCollections, clearCollections, registerCollectionActions, registerCollections, type CollectionConfig } from '../features/entries/shared/index.ts'
import { pluginCapabilities as pluginCapabilitiesTable, plugins as pluginsTable, programs as programsTable, settings as settingsTable } from '../exports/tables-all.ts'
import { withProcessConnections } from '../features/plugin-manager/server/connections.ts'
import { refreshPluginSwitch as refreshSwitch } from '../exports/core.ts'
import { handleFirst } from './handle-first.ts'
import { memoryProgramHost } from '../features/programs/server/memory-host.ts'
import { ProgramDeclaration } from '../features/programs/shared/programs.ts'
import type { ProgramHost, ProgramHostCall } from '../kernel/ports.ts'
import { rebuildPage } from '../features/search/server/index.ts'
import { loadCustomRoles, syncPluginRoles } from '../features/team/server/roles.ts'

export { createTestDatabase, type TestDatabase } from '../kernel/db/testing.ts'
// Core's tables, to seed and check an instance in tests; plugin code itself uses the services (decision 0012).
export * as tables from '../exports/tables-all.ts'
export { log } from '../kernel/log.ts'
export { trace } from '../kernel/trace.ts'
/**
 * A context for a plugin's own tests, as core makes one when it calls the plugin (routes, events, data sources): the
 * given actor stays, and the plugin's code may read its own settings (`getPluginSettings`), which it may only on a
 * context core made for it (decision 0011). `pluginContext(ctx, 'shop')`.
 */
export { forPlugin as pluginContext } from '../kernel/context.ts'
/**
 * The context a plugin's account route gets when `account` calls it (decision 0009), for testing services that give
 * account roles: `assignAccountRole` gives only as the account of the request its context was made for.
 * `accountRouteContext(pluginContext(ctx, 'shop'), request.account)`.
 */
export { accountRouteContext } from '../kernel/context.ts'
/**
 * A context for a plugin's session route, as the plugin dispatcher hands it for a team member signed in with the cookie
 * (decision 0010 point 11): `sessionRouteContext(pluginContext(memberCtx, 'import'))`, so `startMemberRun` can start a run.
 */
export { sessionRouteContext } from '../kernel/context.ts'
export { createVault } from '../kernel/vault.ts'
/**
 * Reads a plugin's texts for visitors from `dir` (its `locales/<language>.json`) in place of those it loaded with (batch
 * ES2): a test proves a language needs only a file, `setPluginLocales('shop', folderWithAGermanFile)`, and puts the
 * plugin's own back after with its own folder.
 */
export function setPluginLocales(plugin: string, dir: string): void {
  setPluginMessages(plugin, readLocales(dir))
}
// Stand-ins for the network under `pluginFetch` (a resolver, the connection): plugin tests never call the internet.
export { stubPluginNetwork } from '../features/plugin-manager/server/network.ts'
// The country of an IP address from a test's own data (decision 0002 point 21.3): `stubIpCountries(packIpCountries(csv, month))`,
// and the shipped data again with null.
export { packIpCountries, useIpCountryData as stubIpCountries, type IpCountryData } from '../business/locations/server/ip-countries.ts'
// VIES from a test's own stand-in for the connection (decision 0002 point 21.6): `stubVies({ send })`, and `stubVies({})` after.
export { setTaxSeams as stubVies } from '../business/tax/server/vies.ts'
export type { OutboundRequest, OutboundSeams } from '../kernel/outbound.ts'
// The team's custom roles (`setCustomRoles([{ key, actions }])`), for tests of what a plugin lets each role do; `resetPermissions` forgets them.
export { resetPermissions } from '../kernel/permissions.ts'
export { registerCollectionActions } from '../features/entries/shared/permissions.ts'
export { setCustomRoles } from '../features/team/shared/roles.ts'
export { builtinCollections, clearCollections, registerCollections } from '../features/entries/shared/index.ts'
export { isPluginOn, setPluginSwitch, validatePlugin } from '../exports/plugins-all.ts'

/**
 * Core's `loadPlugins`, but on a test database (`createTestDatabase`) it migrates as the database's owner when `owner`
 * is not given: `db` is the running role, which may not create a table (decision 0007 point 9).
 */
function loadPluginsForTests(...[plugins, options]: Parameters<typeof loadPlugins>): ReturnType<typeof loadPlugins> {
  const owner = options.owner ?? (options.migrate ? ownerOfTestDatabase(options.db) : undefined)
  return loadPlugins(plugins, { ...options, ...owner ? { owner } : {} })
}
export { loadPluginsForTests as loadPlugins }
// What `shade-plugin build` and the API find wrong with a plugin's files: a site head part without consent (decision 0017 point 6).
export { folderProblems } from '../exports/plugins-all.ts'
// A plugin's texts in both admin languages, as SHADE checks its own (tools/texts.ts).
export { checkPluginTexts } from './tools/texts.ts'
export type { EmailDriver } from '../features/email/server/drivers/types.ts'
// Rereads which plugins are on after a test switched one in the database: handle first, as plugins' tests call it.
export const refreshPluginSwitch = handleFirst(refreshSwitch)

/*
 * Core's services that plugin tests drive, the way an instance would: content, plugins (switch, settings, turning
 * off), privacy, retention, redirects and the audit log. For tests only: less stable than the SDK itself,
 * since they follow core's own services.
 */
export {
  createChannel,
  createEntry,
  deletePluginBackup,
  erasePersonalData,
  exportPluginData,
  findPersonalData,
  getEntry,
  getPluginBackup,
  getPluginImpact,
  getRetention,
  listAudit,
  listEntries,
  listPluginBackups,
  listPlugins,
  listPublicEntries,
  publishEntry,
  purgeExpired,
  resolveDataSource,
  setPluginEnabled,
  turnOffPlugin,
  uninstallPlugin,
  updateEmailSettings,
  updatePluginSettings
} from '../exports/core.ts'

// What the read API's manifest part and the paths registry need in a plugin's tests (decision 0012): where entries live, the
// moves that follow a publish, preview tokens and worker checks as the API makes them.
export { createPreviewTokens, getPublicSite, readPluginModel, updateSettings, uploadMedia } from '../exports/core.ts'
export { followPublicPaths } from '../features/paths/server/moves.ts'
export { pluginReader } from '../kernel/actor.ts'
export { sendDueNotifications } from '../features/notify/server/index.ts'
export { setChannelSeams } from '../features/channels/server/index.ts'

// A plugin's jobs (decision 0007 point 8.4) run in its tests as the worker runs them: every due job, one try each.
export { runQueuedJobs } from '../kernel/queue/queue.ts'

/**
 * What SHADE's signed link at `url` (as a plugin's mail holds it) shows, or does when the person presses its button
 * (`followLink`, with the option chosen): the same `LinkView` its page shows (decision 0002 point 21.8). Experimental.
 */
export async function openLink(ctx: ServiceContext, url: string): Promise<LinkView> {
  return viewLink(ctx, linkFields(url))
}
export async function followLink(ctx: ServiceContext, url: string, choice?: string): Promise<LinkView> {
  return useLink(ctx, { ...linkFields(url), ...(choice !== undefined ? { choice } : {}) })
}
function linkFields(url: string): { owner: string, purpose: string, token: string } {
  const params = new URL(url).searchParams
  return { owner: params.get('owner') ?? '', purpose: params.get('purpose') ?? '', token: params.get('token') ?? '' }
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
 * Fills the search index of a collection from its entries now (decision 0008 point 12): in an instance a queued job does it
 * seconds after a change, which a test does not wait for. Call it after creating, saving or publishing entries and
 * before searching them (`search` on a collection list, the content API's search).
 */
export async function indexSearch(ctx: ServiceContext, collection: string): Promise<void> {
  let after: string | null = null
  do after = await rebuildPage(ctx, collection, after)
  while (after !== null)
}

/**
 * Runs one of a plugin's processes once, in this thread, as the worker would (decision 0013 point 12): as the plugin's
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
  // The process's own connections, as its thread has them (decision 0014 point 13); closed when it stops, however it ended.
  const own = withProcessConnections(asPlugin(ctx, plugin.name))
  const result = process.run(own.ctx, stop.signal).then(
    (): ProcessRunOnce => ({ ended: stop.signal.aborted ? 'stopped' : 'ended' }),
    (error: unknown): ProcessRunOnce => (stop.signal.aborted ? { ended: 'stopped', error } : { ended: 'threw', error })
  ).finally(() => own.closeAll())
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

export interface TestInstanceOptions {
  /** Each plugin's own folder, by name, or one folder holding a folder per plugin (`loadPlugins`'). */
  pluginDirs?: Readonly<Record<string, string>>
  pluginsDir?: string
  /** The site's settings, over the harness's (site name Voorbeeld, Dutch, at https://example.org). */
  site?: Record<string, unknown>
  /** Each plugin's stored settings, by name: every plugin given is installed and on. */
  settings?: Readonly<Record<string, Record<string, unknown>>>
  /** What every context carries besides the harness's (a mail driver, messages). */
  context?: () => Partial<ServiceContext>
}

export interface TestInstance {
  db: Database
  /**
   * The database owner's handle, past row-level security: for a test's own set-up and checks of rows (core's tables, or
   * the plugin's own outside its code). The plugin's code gets `ctx()`, whose statements run as the plugin.
   */
  owner: Database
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
    await loadPlugins(plugins, { db: test.db, owner: test.owner, migrate: true, ...(options.pluginDirs ? { pluginDirs: options.pluginDirs } : {}), ...(options.pluginsDir ? { pluginsDir: options.pluginsDir } : {}) })
    // Their team roles (plugin roles), as the API keeps them at start: a context's actor may hold one.
    await syncPluginRoles(test, plugins)
    await loadCustomRoles(test)
    setPluginSwitch(names, names)
    // Seeded by the database's owner, as core's own tests seed: the rows belong to the settings and plugins modules.
    await test.owner.insert(settingsTable).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' }, ...options.site } as never
    })
    for (const name of names) await test.owner.insert(pluginsTable).values({ name, enabled: true, settings: options.settings?.[name] ?? {} })
  } catch (error) {
    await test.drop()
    throw error
  }
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')
  return {
    db: test.db,
    owner: test.owner,
    ctx: (role = 'admin', { plugin = names[0]!, extra = {} } = {}) => {
      // Who acts is recorded by the kernel (`bindPrincipal`), as for a request: an `actor` in `extra` replaces the role's.
      const { actor = role ? { id: SYSTEM_ACTOR_ID, role, name: 'Test' } : null, ...rest } = { ...options.context?.(), ...extra } as Partial<ServiceContext>
      return forPlugin(bindPrincipal({
        db: test.db,
        actor: null,
        via: role ? 'admin' : 'api',
        get files(): never {
          throw new Error('The test instance has no files driver: give one in extra')
        },
        rebuild: { request: () => {}, flush: async () => {} },
        vault,
        apiUrl: 'https://admin.example.org',
        ...rest
      } as ServiceContext, actor), plugin)
    },
    close: async () => {
      setPluginSwitch([], [])
      clearCollections()
      resetPermissions()
      await test.drop()
    }
  }
}

/** What a stand-in service answers one call (`fakeProgramHost`): a status (200 by default), headers and a body. */
export type FakeProgramAnswer = (call: ProgramHostCall) => { status?: number, headers?: Record<string, string>, body?: string | Uint8Array }

export interface FakeProgramHost {
  /** The host to give the context: `testInstance(plugins, { context: () => ({ host: fake.programHost }) })`. */
  programHost: ProgramHost
  /** Every call it got, in order, with the service's name. */
  calls: (ProgramHostCall & { name: string })[]
}

/**
 * A stand-in for the host of the client's programs (decision 0006 point 2), for a plugin's tests of its `callProgram` calls:
 * each service named is approved in the test database and running on the host, and answers what its function says (an
 * echo of the method and path by default). The plugin's `programs` capability still decides what it may call.
 * `const fake = await fakeProgramHost(shop.db, { 'price-model': () => ({ body: '{"price":12}' }) })`, then
 * `shop.ctx('admin', { extra: { host: fake.programHost } })`.
 */
export async function fakeProgramHost(db: Database, answers: Readonly<Record<string, FakeProgramAnswer | undefined>>): Promise<FakeProgramHost> {
  const memory = memoryProgramHost()
  for (const name of Object.keys(answers)) {
    const declaration = ProgramDeclaration.parse({
      name,
      description: `A stand-in for ${name}`,
      image: `registry.example.org/test/${name}@sha256:${'0'.repeat(64)}`,
      limits: { cpus: 1, memoryMb: 128, diskMb: 64 },
      ports: [8080]
    })
    // As the programs module approves one: the row is its own under row-level security.
    await scopedDb(db, { owner: 'programs', tenant: MAIN_TENANT }).insert(programsTable).values({ name, description: declaration.description, declaration, imageDigest: `sha256:${'0'.repeat(64)}`, status: 'approved', approvedAt: new Date() })
      .onConflictDoUpdate({ target: programsTable.name, set: { declaration, status: 'approved' } })
    await memory.programHost.register(declaration, true)
    await memory.programHost.start(name, 'shd_a-stand-in-token-for-tests')
  }
  memory.answer = (name, call) => {
    const answer = answers[name]?.(call) ?? { headers: { 'content-type': 'text/plain' }, body: `${call.method} ${call.path}` }
    return { status: answer.status ?? 200, headers: answer.headers ?? {}, body: typeof answer.body === 'string' ? new TextEncoder().encode(answer.body) : answer.body ?? new Uint8Array() }
  }
  return { programHost: memory.programHost, calls: memory.calls }
}

/**
 * Rate-limit counters in memory, for a context a test builds (`extra: { counters: memoryCounters() }`): the fixed windows
 * are counted from the first hit, as the Redis counters do, and a new one starts empty.
 */
export function memoryCounters(): NonNullable<ServiceContext['counters']> {
  const counts = new Map<string, number>()
  return {
    hit: async (key, window) => {
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      return { count, allowed: count <= window.limit, resetAt: Date.now() + window.windowMs }
    },
    peek: async key => counts.get(key) ?? 0,
    reset: async key => void counts.delete(key),
    keys: async prefix => [...counts.keys()].filter(key => key.startsWith(prefix))
  }
}

// Two writes at once, in a set order: a table lock held in a transaction of the test's own (the plugins' concurrency tests).
export { holdLock, outcomeOf, untilWaiting } from './tools/lock-waits.ts'

/**
 * Sets a plugin's stored settings in a test (the whole object, as the Plugins page would save it): the plugin's row
 * must be there (`testInstance` or an insert). Writes the table, so no audit entry or settings check: for the tests'
 * set-up, not for what a settings save does.
 */
export async function setPluginSettings(db: Database, plugin: string, settings: Record<string, unknown>): Promise<void> {
  // As the plugins module saves them: the row is its own under row-level security.
  await scopedDb(db, { owner: 'plugins', tenant: MAIN_TENANT }).update(pluginsTable).set({ settings }).where(eq(pluginsTable.name, plugin))
}

/** Agrees to a capability for a plugin in a test, as an admin does on the consent screen: active, with its parameters. */
export async function grantCapability(db: Database, plugin: string, capability: string, params: Record<string, unknown> = {}): Promise<void> {
  await scopedDb(db, { owner: 'plugins', tenant: MAIN_TENANT }).insert(pluginCapabilitiesTable).values({ plugin, capability, state: 'active', params })
    .onConflictDoUpdate({ target: [pluginCapabilitiesTable.plugin, pluginCapabilitiesTable.capability], set: { state: 'active', reason: null, params } })
}
