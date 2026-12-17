/*
 * The module SDK's test harness (`@shadestack/module-sdk/testing`, decision 0012): a test database and the switches
 * a module's tests set up core with. Tests drive core's services through the public core entry
 * (`@shadestack/core/services`); the rest of core stays out of reach for them too.
 */
import { eq } from 'drizzle-orm'
import { asModule, type ServiceContext } from '../kernel/context.ts'
import type { ServiceContext as ModuleServiceContext } from './server.ts'
import { useLink, viewLink } from '../modules/business/codes/server/index.ts'
import type { LinkView } from '../modules/business/codes/shared/index.ts'
import type { ShadeModule } from '../kernel/modules/define.ts'
import { notFound } from '../kernel/errors.ts'
import { loadModules } from '../kernel/modules/loader.ts'
import { SYSTEM_ACTOR_ID, type Actor } from '../kernel/actor.ts'
import { bindPrincipal, forModule } from '../kernel/context.ts'
import { registerServicePortsFor, type ServicePorts } from '../kernel/service-ports.ts'
import type { Database } from '../kernel/db/index.ts'
import { createTestDatabase, ownerOfTestDatabase } from '../kernel/db/testing.ts'
import { MAIN_TENANT, scopedDb } from '../kernel/data/scoped.ts'
import { resetPermissions } from '../kernel/permissions.ts'
// The modules and their permissions, as at start: `resetPermissions` keeps them.
import '../exports/register-modules.ts'
import { setInstalledModuleSwitch } from '../kernel/modules/switch.ts'
import { createVault } from '../kernel/vault.ts'
import { readLocales, setModuleMessages } from '../kernel/messages.ts'
import { builtinCollections, clearCollections, registerCollectionActions, registerCollections, type CollectionConfig } from '../modules/content/entries/shared/index.ts'
import { moduleCapabilities as moduleCapabilitiesTable, modules as modulesTable, programs as programsTable, settings as settingsTable } from '../exports/tables-all.ts'
import { withProcessConnections } from '../modules/packages/packages/server/connections.ts'
import { refreshInstalledModuleSwitch as refreshSwitch } from '../exports/core.ts'
import { handleFirst } from './handle-first.ts'
import { memoryProgramHost } from '../modules/programs/programs/server/memory-host.ts'
import { ProgramDeclaration } from '../modules/programs/programs/shared/programs.ts'
import type { ProgramHost, ProgramHostCall } from '../kernel/ports.ts'
import { rebuildPage } from '../modules/search/search/server/index.ts'
import { loadCustomRoles, syncModuleRoles } from '../modules/team/team/server/roles.ts'

export { createTestDatabase, type TestDatabase } from '../kernel/db/testing.ts'
// Core's tables, to seed and check an instance in tests; module code itself uses the services (decision 0012).
export * as tables from '../exports/tables-all.ts'
export { log } from '../kernel/log.ts'
export { trace } from '../kernel/trace.ts'
/**
 * A context for a module's own tests, as core makes one when it calls the module (routes, events, data sources): the
 * given actor stays, and the module's code may read its own settings (`getModuleSettings`), which it may only on a
 * context core made for it (decision 0011). `moduleContext(ctx, 'shop')`.
 */
export { forModule as moduleContext } from '../kernel/context.ts'
/**
 * The context a module's account route gets when `account` calls it (decision 0009), for testing services that give
 * account roles: `assignAccountRole` gives only as the account of the request its context was made for.
 * `accountRouteContext(moduleContext(ctx, 'shop'), request.account)`.
 */
export { accountRouteContext } from '../kernel/context.ts'
/**
 * A context for a module's session route, as the module dispatcher hands it for a team member signed in with the cookie
 * (decision 0010 point 11): `sessionRouteContext(moduleContext(memberCtx, 'import'))`, so `startMemberRun` can start a run.
 */
export { sessionRouteContext } from '../kernel/context.ts'
export { createVault } from '../kernel/vault.ts'
/**
 * Reads a module's texts for visitors from `dir` (its `locales/<language>.json`) in place of those it loaded with (batch
 * ES2): a test proves a language needs only a file, `setModuleLocales('shop', folderWithAGermanFile)`, and puts the
 * module's own back after with its own folder.
 */
export function setModuleLocales(plugin: string, dir: string): void {
  setModuleMessages(plugin, readLocales(dir))
}
// Stand-ins for the network under `moduleFetch` (a resolver, the connection): module tests never call the internet.
export { stubModuleNetwork } from '../modules/packages/packages/server/network.ts'
// The country of an IP address from a test's own data (decision 0002 point 21.3): `stubIpCountries(packIpCountries(csv, month))`,
// and the shipped data again with null.
export { packIpCountries, useIpCountryData as stubIpCountries, type IpCountryData } from '../modules/business/locations/server/ip-countries.ts'
// VIES from a test's own stand-in for the connection (decision 0002 point 21.6): `stubVies({ send })`, and `stubVies({})` after.
export { setTaxSeams as stubVies } from '../modules/business/tax/server/vies.ts'
export type { OutboundRequest, OutboundSeams } from '../kernel/outbound.ts'
// The team's custom roles (`setCustomRoles([{ key, actions }])`), for tests of what a module lets each role do; `resetPermissions` forgets them.
export { resetPermissions } from '../kernel/permissions.ts'
export { registerCollectionActions } from '../modules/content/entries/shared/permissions.ts'
export { setCustomRoles } from '../modules/team/team/shared/roles.ts'
export { builtinCollections, clearCollections, registerCollections } from '../modules/content/entries/shared/index.ts'
export { isInstalledModuleOn, setInstalledModuleSwitch, validateModule } from '../exports/installed-all.ts'

/**
 * Core's `loadModules`, but on a test database (`createTestDatabase`) it migrates as the database's owner when `owner`
 * is not given: `db` is the running role, which may not create a table (decision 0007 point 9).
 */
function loadModulesForTests(...[plugins, options]: Parameters<typeof loadModules>): ReturnType<typeof loadModules> {
  const owner = options.owner ?? (options.migrate ? ownerOfTestDatabase(options.db) : undefined)
  return loadModules(plugins, { ...options, ...owner ? { owner } : {} })
}
export { loadModulesForTests as loadModules }
// What `shade-module build` and the API find wrong with a module's files: a site head part without consent (decision 0017 point 6).
export { folderProblems } from '../exports/installed-all.ts'
// A module's texts in both admin languages, as SHADE checks its own (tools/texts.ts).
export { checkModuleTexts } from './tools/texts.ts'
export type { EmailDriver } from '../modules/email/email/server/drivers/types.ts'
// Rereads which modules are on after a test switched one in the database: handle first, as modules' tests call it.
export const refreshInstalledModuleSwitch = handleFirst(refreshSwitch)

/*
 * Core's services that module tests drive, the way an instance would: content, modules (switch, settings, turning
 * off), privacy, retention, redirects and the audit log. For tests only: less stable than the SDK itself,
 * since they follow core's own services.
 */
export {
  createChannel,
  createEntry,
  deleteModuleBackup,
  erasePersonalData,
  exportModuleData,
  findPersonalData,
  getEntry,
  getModuleBackup,
  getModuleImpact,
  getRetention,
  listAudit,
  listEntries,
  listModuleBackups,
  listInstalledModules,
  listPublicEntries,
  publishEntry,
  purgeExpired,
  resolveDataSource,
  setModuleEnabled,
  turnOffModule,
  uninstallModule,
  updateEmailSettings,
  updateModuleSettings
} from '../exports/core.ts'

// What the read API's manifest part and the paths registry need in a module's tests (decision 0012): where entries live, the
// moves that follow a publish, preview tokens and worker checks as the API makes them.
export { createPreviewTokens, getPublicSite, readModuleModel, updateSettings, uploadMedia } from '../exports/core.ts'
export { followPublicPaths } from '../modules/content/paths/server/moves.ts'
export { moduleReader } from '../kernel/actor.ts'
export { sendDueNotifications } from '../modules/notify/notify/server/index.ts'
export { setChannelSeams } from '../modules/channels/channels/server/index.ts'

// A module's jobs (decision 0007 point 8.4) run in its tests as the worker runs them: every due job, one try each.
export { runQueuedJobs } from '../kernel/queue/queue.ts'

/**
 * What SHADE's signed link at `url` (as a module's mail holds it) shows, or does when the person presses its button
 * (`followLink`, with the option chosen): the same `LinkView` its page shows (decision 0002 point 21.8). Experimental.
 */
export async function openLink(ctx: ModuleServiceContext, url: string): Promise<LinkView> {
  return viewLink(ctx, linkFields(url))
}
export async function followLink(ctx: ModuleServiceContext, url: string, choice?: string): Promise<LinkView> {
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
export async function indexSearch(ctx: ModuleServiceContext, collection: string): Promise<void> {
  let after: string | null = null
  do after = await rebuildPage(ctx, collection, after)
  while (after !== null)
}

/**
 * Runs one of a module's processes once, in this thread, as the worker would (decision 0013 point 12): as the module's
 * own actor, with a signal that aborts after `forMs` (default 100), then waits its `stopTimeoutMs` (from the manifest's
 * `process` capability, default 10 000) for it to return. For a module's own tests: that its process does its work as
 * its own actor, and honours its signal. `runProcessOnce(ctx, module, 'presence', { forMs: 1000 })`.
 */
export async function runProcessOnce(ctx: ModuleServiceContext, plugin: ShadeModule, name: string, options: { forMs?: number } = {}): Promise<ProcessRunOnce> {
  const process = plugin.processes?.find(candidate => candidate.name === name)
  if (!process) throw notFound(`The ${plugin.name} plugin has no process named ${name}`)
  const params = (plugin.capabilities?.process as { processes?: Record<string, { stopTimeoutMs?: number }> } | undefined)?.processes?.[name]
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // The process's own connections, as its thread has them (decision 0014 point 13); closed when it stops, however it ended.
  const own = withProcessConnections(asModule(ctx, plugin.name))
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
  /** Each module's own folder, by name, or one folder holding a folder per module (`loadModules`'). */
  moduleDirs?: Readonly<Record<string, string>>
  modulesDir?: string
  /** The site's settings, over the harness's (site name Voorbeeld, Dutch, at https://example.org). */
  site?: Record<string, unknown>
  /** Each module's stored settings, by name: every module given is installed and on. */
  settings?: Readonly<Record<string, Record<string, unknown>>>
  /** What every context carries besides the harness's (a mail driver, messages). */
  context?: () => Partial<ModuleServiceContext> & ServicePorts
}

export interface TestInstance {
  db: Database
  /**
   * The database owner's handle, past row-level security: for a test's own set-up and checks of rows (core's tables, or
   * the module's own outside its code). The module's code gets `ctx()`, whose statements run as the module.
   */
  owner: Database
  /**
   * A context as the module's code gets it, acting for `role` (`null`: nobody signed in): the module's own (`plugin`,
   * default the first given), with files refused, a rebuild that does nothing and the harness's vault.
   */
  ctx: (role?: 'admin' | 'editor' | 'ai' | null, options?: { plugin?: string, extra?: Partial<ModuleServiceContext> & ServicePorts }) => ModuleServiceContext
  /** Switches the modules off, forgets their collections and permissions, and drops the database. */
  close: () => Promise<void>
}

/**
 * An instance for a module's tests (review modules 18): a fresh test database with core's and the modules' tables
 * (migrated), their collections and permissions registered, the modules installed and on with `settings`, and the
 * site's settings. `beforeAll(async () => { shop = await testInstance([commerce], { modulesDir }) })`,
 * `afterAll(() => shop.close())`, then `shop.ctx()` for an admin's context. What a test needs besides (entries, a
 * payment provider) it adds itself.
 */
export async function testInstance(plugins: readonly ShadeModule[], options: TestInstanceOptions = {}): Promise<TestInstance> {
  const collections = [...builtinCollections, ...plugins.flatMap(plugin => (plugin.collections ?? []) as CollectionConfig[])]
  registerCollections(collections)
  registerCollectionActions(collections)
  const test = await createTestDatabase()
  const names = plugins.map(plugin => plugin.name)
  try {
    await loadModules(plugins, { db: test.db, owner: test.owner, migrate: true, ...(options.moduleDirs ? { moduleDirs: options.moduleDirs } : {}), ...(options.modulesDir ? { modulesDir: options.modulesDir } : {}) })
    // Their team roles (module roles), as the API keeps them at start: a context's actor may hold one.
    await syncModuleRoles(test, plugins)
    await loadCustomRoles(test)
    setInstalledModuleSwitch(names, names)
    // Seeded by the database's owner, as core's own tests seed: the rows belong to the settings and modules modules.
    await test.owner.insert(settingsTable).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' }, ...options.site } as never
    })
    for (const name of names) await test.owner.insert(modulesTable).values({ name, enabled: true, settings: options.settings?.[name] ?? {} })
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
      // RS10f: the service ports are no fields of the context. The ones `extra` (or the instance's `context`) names
      // are registered for the context made here, so the module's code reads them as the SDK promises on `ctx`;
      // without them the harness registers a no-op rebuild trigger and no files driver (reading the port throws).
      // Split by descriptor, not by value: a getter in `extra` must stay a getter, not run here.
      const merged: PropertyDescriptorMap = { ...Object.getOwnPropertyDescriptors(options.context?.() ?? {}), ...Object.getOwnPropertyDescriptors(extra) }
      const actorDescriptor = merged.actor
      const actor = actorDescriptor ? (actorDescriptor.value as Actor) : role ? { id: SYSTEM_ACTOR_ID, role, name: 'Test' } : null
      const portKeys = new Set(['files', 'rebuild', 'mail', 'previews', 'programHost'])
      const portDescriptors: PropertyDescriptorMap = { rebuild: { value: { request: () => {}, flush: async () => {} }, enumerable: true } }
      const restDescriptors: PropertyDescriptorMap = {}
      for (const [key, descriptor] of Object.entries(merged)) {
        if (key === 'actor') continue
        if (portKeys.has(key)) Object.assign(portDescriptors, { [key]: descriptor })
        else restDescriptors[key] = descriptor
      }
      const made = bindPrincipal(Object.defineProperties({
        db: test.db,
        actor: null,
        via: role ? 'admin' : 'api',
        vault,
        apiUrl: 'https://admin.example.org'
      }, restDescriptors) as ServiceContext as unknown as ModuleServiceContext, actor)
      return forModule(registerServicePortsFor(made, Object.defineProperties({}, portDescriptors)), plugin)
    },
    close: async () => {
      setInstalledModuleSwitch([], [])
      clearCollections()
      resetPermissions()
      await test.drop()
    }
  }
}

/** What a stand-in service answers one call (`fakeProgramHost`): a status (200 by default), headers and a body. */
export type FakeProgramAnswer = (call: ProgramHostCall) => { status?: number, headers?: Record<string, string>, body?: string | Uint8Array }

export interface FakeProgramHost {
  /** The host to give the context: `testInstance(modules, { context: () => ({ programHost: fake.programHost }) })`. */
  programHost: ProgramHost
  /** Every call it got, in order, with the service's name. */
  calls: (ProgramHostCall & { name: string })[]
}

/**
 * A stand-in for the host of the client's programs (decision 0006 point 2), for a module's tests of its `callProgram` calls:
 * each service named is approved in the test database and running on the host, and answers what its function says (an
 * echo of the method and path by default). The module's `programs` capability still decides what it may call.
 * `const fake = await fakeProgramHost(shop.db, { 'price-model': () => ({ body: '{"price":12}' }) })`, then
 * `shop.ctx('admin', { extra: { programHost: fake.programHost } })`.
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
    await memory.programHost.register(declaration)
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

// Two writes at once, in a set order: a table lock held in a transaction of the test's own (the modules' concurrency tests).
export { holdLock, outcomeOf, untilWaiting } from './tools/lock-waits.ts'

/**
 * Sets a module's stored settings in a test (the whole object, as the Modules page would save it): the module's row
 * must be there (`testInstance` or an insert). Writes the table, so no audit entry or settings check: for the tests'
 * set-up, not for what a settings save does.
 */
export async function setModuleSettings(db: Database, plugin: string, settings: Record<string, unknown>): Promise<void> {
  // As the modules module saves them: the row is its own under row-level security.
  await scopedDb(db, { owner: 'packages', tenant: MAIN_TENANT }).update(modulesTable).set({ settings }).where(eq(modulesTable.name, plugin))
}

/** Agrees to a capability for a module in a test, as an admin does on the consent screen: active, with its parameters. */
export async function grantCapability(db: Database, plugin: string, capability: string, params: Record<string, unknown> = {}): Promise<void> {
  await scopedDb(db, { owner: 'packages', tenant: MAIN_TENANT }).insert(moduleCapabilitiesTable).values({ module: plugin, capability, state: 'active', params })
    .onConflictDoUpdate({ target: [moduleCapabilitiesTable.module, moduleCapabilitiesTable.capability], set: { state: 'active', reason: null, params } })
}
