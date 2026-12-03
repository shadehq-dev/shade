import { SHADE_VERSION } from '../version.ts'
import { isVersionRange, satisfiesVersion } from './compat.ts'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getTableName } from 'drizzle-orm'
import { forPlugin, type ServiceContext } from '../context.ts'
import { forbidden, notFound, serviceUnavailable } from '../errors.ts'
import type { Database } from '../db/index.ts'
import { runMigrations } from '../db/migrate.ts'
import { teamRoleProblems } from './team-roles.ts'
import { actionClassesProblem, assertModulesDeclared, clearPluginGrants, declaredNamespaces, forgetPluginGrants, listActions, pluginUseProblem, registerActions, setPluginGrants, unregisterActions } from '../permissions.ts'
import { CORE_PARTS, declaredActionsOf, PLUGIN_ROUTE_AUTHS, routeAuthKind, routeCacheProblems, routeRealtimeProblems, type AnyPlugin, type PluginRoute, type PluginRouteAuthKind, type PluginThreadTask, type ShadePlugin } from './define.ts'
import { namespaceProblem, pluginKey, repeatProblems, shortKeyProblem, snakeName } from './names.ts'
import { manifestParts } from './manifest-parts.ts'
import { capabilityProblems, settingsOfCapabilities, untrustedPartProblems } from './capabilities/index.ts'
import { trustClaimProblems, TRUST_CLAIM_KEYS, type PluginTrustLevel } from './trust.ts'
import { orderByRequirements, requiredPlugins, requirementProblems, requiresShapeProblems } from './requires.ts'
import { isPluginOn, setPluginRequirements, setPluginCapabilityNeeds, switchEpoch } from './switch.ts'
import { knownModules, knownParts } from '../module-switch.ts'
import { ContentSources, mergeContentSources } from '../content-sources.ts'
import { isPlainObject, abilityRef } from './account-roles.ts'
import { parseCron, timeZoneProblem } from '../schedules/cron.ts'
import * as z from 'zod'
import { answerType, type AnswerType } from './answers.ts'
import { providesShapeProblems, type PluginCallContract } from './calls.ts'
import { contributionsAmong, contributionShapeProblems, type ContributionIssue, type PluginContribution } from './contributions.ts'
import type { UpgradeBackup } from '../upgrades/backup.ts'
import { WEBHOOK_SCHEMES } from '../protection/webhooks.ts'
import { readLocales, setPluginMessages, type MessageCatalogue } from '../messages.ts'
import { pendingMigrations, pluginMigrationsTable, type MigrationSources } from '../upgrades/migrations.ts'
import { applyRowSecurity, registeredCoreTables } from '../upgrades/row-security.ts'
import { pluginRowTables, pluginViewReaders } from './row-tables.ts'

export interface LoadedPlugins {
  plugins: readonly ShadePlugin[]
  /** Route table keyed by `<METHOD> /<plugin-name><path>`, matched by the API's dispatcher. */
  routes: ReadonlyMap<string, { plugin: string, route: PluginRoute }>
  /** Schedules of every plugin, prefixed with the plugin name (`commerce.release-reservations`). */
  schedules: readonly BackgroundSchedule[]
  /** The plugins' migrations this load applied, by plugin (only those that had any; empty without `migrate`). */
  migrated: Readonly<Record<string, string[]>>
}

/**
 * Periodic work: a plugin's schedule or one of core's own jobs (retention, email retries, …). A plugin's schedule names
 * its plugin and skips its ticks while it is off; core's jobs have none. The worker container role runs them on the
 * kernel's `Scheduler` (kernel/schedules/scheduler.ts); `signal` aborts when the run's lease is lost.
 */
export type BackgroundSchedule = {
  name: string
  plugin?: string
  /** The core feature it belongs to: its runs are skipped while an admin has that module switched off (decision 0003 point 20.5). */
  feature?: string
  run: (ctx: ServiceContext, signal: AbortSignal) => Promise<void>
} & ({ intervalMs: number } | { cron: string, timeZone?: string | undefined })

/** The longest wait a timer takes: 2^31 - 1 ms. */
const MAX_INTERVAL_MS = 2 ** 31 - 1

/**
 * What is wrong with when a plugin's schedule runs (decision 0013 points 10 and 13): an interval of whole
 * milliseconds, at least one, or a five-field cron expression (`parseCron`) with an optional IANA time zone; one of the
 * two, and a time zone only with a cron expression.
 */
export function scheduleTimingProblems(schedule: Readonly<{ name?: unknown, intervalMs?: unknown, cron?: unknown, timeZone?: unknown }>): string[] {
  const name = String(schedule.name)
  const hasInterval = schedule.intervalMs !== undefined
  const hasCron = schedule.cron !== undefined
  if (hasInterval && hasCron) return [`schedule "${name}" gives both intervalMs and cron: give one`]
  if (!hasInterval && !hasCron) return [`schedule "${name}" needs intervalMs or cron`]
  if (hasInterval) {
    const problems: string[] = []
    if (!Number.isInteger(schedule.intervalMs) || (schedule.intervalMs as number) < 1) problems.push(`schedule "${name}": intervalMs must be a whole number of milliseconds, at least 1`)
    // A timer waits at most 2^31 - 1 ms (about 24.8 days); a longer one fires at once. A longer wait is a cron expression.
    else if ((schedule.intervalMs as number) > MAX_INTERVAL_MS) problems.push(`schedule "${name}": intervalMs is at most ${MAX_INTERVAL_MS} (about 24 days); use a cron expression for a longer wait`)
    if (schedule.timeZone !== undefined) problems.push(`schedule "${name}": a time zone goes with a cron expression, not an interval`)
    return problems
  }
  const problems: string[] = []
  try {
    parseCron(schedule.cron as string)
  } catch (error) {
    problems.push(`schedule "${name}": ${error instanceof Error ? error.message : String(error)}`)
  }
  if (schedule.timeZone !== undefined) {
    const problem = timeZoneProblem(schedule.timeZone)
    if (problem) problems.push(`schedule "${name}": ${problem}`)
  }
  return problems
}

/** The plugins loaded at start (packages, development folders; on or off), for the plugins service. Empty until `loadPlugins` ran. */
let startPlugins: readonly ShadePlugin[] = []
/** Untrusted plugins (decision 0011), set at start and after every change by `setUntrustedPlugins`. */
let untrusted: readonly ShadePlugin[] = []
/** The route table of the last `loadPlugins`, which `setUntrustedPlugins` adds the untrusted plugins' routes to. */
let routeTable: Map<string, { plugin: string, route: PluginRoute }> | undefined
/** The actions the last load registered, forgotten before the plugins load again (like every feature part's registrations). */
let loadedActions: string[] = []

/** Counts every change of the installed plugins (a load, the untrusted plugins set); caches of what they declare follow it. */
let installedEpoch = 0

/** Every installed plugin: those loaded at start (server packages, development folders), then the untrusted ones. */
export function installedPlugins(): readonly ShadePlugin[] {
  return [...startPlugins, ...untrusted]
}

/**
 * The tables row-level security guards in this process: core's and those of the plugins loaded at start. The start
 * refuses to serve while one of them has it off (`assertRowSecurity`), and the doctor says which.
 */
export function guardedTableNames(): string[] {
  return [...registeredCoreTables(), ...startPlugins.flatMap(pluginRowTables)].map(table => table.table)
}

/** A route visitors may call (decision 0014): a `account` or `public` route of a plugin that is on. */
export interface VisitorRoute {
  plugin: string
  method: PluginRoute['method']
  /** As the manifest declares it: `/items/:id`. */
  path: string
  auth: 'account' | 'public'
  /** What it declares it answers, as the expressions' type (`answers.ts`); none when it declares nothing. */
  answer?: AnswerType
}

/** Each route's answer type, worked out once (the loader has refused routes whose answer has none). */
const answerTypes = new WeakMap<PluginRoute, AnswerType | null>()
function answerOf(route: PluginRoute): AnswerType | undefined {
  if (!route.answer) return undefined
  if (!answerTypes.has(route)) {
    const found = answerType(route.answer)
    answerTypes.set(route, 'type' in found ? found.type : null)
  }
  return answerTypes.get(route) ?? undefined
}

/**
 * Every route visitors may call, of the installed plugins that are on: what a client island's `callRoute` may name
 * (decision 0015), offered by the website editor.
 */
export function visitorRouteList(): VisitorRoute[] {
  return installedPlugins().filter(plugin => isPluginOn(plugin.name)).flatMap(plugin => (plugin.server?.routes ?? []).flatMap((route) => {
    const auth = routeAuthKind(route)
    if (auth !== 'account' && auth !== 'public') return []
    const answer = answerOf(route)
    return [{ plugin: plugin.name, method: route.method, path: route.path, auth, ...(answer ? { answer } : {}) }]
  }))
}

/**
 * A plugin's visitor route `method path`, when a plugin that is on has it (`/items/featured` matches `/items/:id`), with
 * what it answers: `validateTree`'s `visitorRoutes`, when a tree with route calls or answer states is saved.
 */
export function findVisitorRoute(plugin: string, method: string, path: string): { answer?: AnswerType } | undefined {
  const list = visitorRouteList().filter(route => route.plugin === plugin)
  const routes = new Map(list.map(route => [`${route.method} ${route.path}`, { plugin, route: { method: route.method, path: route.path } as PluginRoute }]))
  const match = matchPluginRoute(routes, method, plugin, path)
  if (!match) return undefined
  const found = list.find(route => route.method === match.route.method && route.path === match.route.path)
  return found?.answer ? { answer: found.answer } : {}
}

/**
 * What the installed plugins that are on contribute to `receiver` under `key` (decision 0012, `contributions.ts`), each
 * parsed by the receiver's schema; nothing while the receiver is off. What doesn't fit is `contributionIssues`'. `T` is
 * what that schema gives (`pluginContributions<ContributedStarter[]>('website', 'starters')`): only what fits it comes.
 */
export function pluginContributions<T = unknown>(receiver: string, key: string): PluginContribution<T>[] {
  return contributionsOf(receiver, key).contributions.map(contribution => ({ ...contribution })) as PluginContribution<T>[]
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}

/**
 * What `contributionsAmong` made for each receiver and key, until the installed plugins or the switch change: the plugins
 * that are on are the same until then, so is every parse. Callers get copies, never the cached lists.
 */
let contributionCache = new Map<string, ReturnType<typeof contributionsAmong>>()
let contributionCacheAt = ''
function contributionsOf(receiver: string, key: string): ReturnType<typeof contributionsAmong> {
  const at = `${installedEpoch}:${switchEpoch()}`
  if (at !== contributionCacheAt) {
    contributionCache = new Map()
    contributionCacheAt = at
  }
  const id = JSON.stringify([receiver, key])
  let found = contributionCache.get(id)
  if (!found) {
    const made = contributionsAmong(installedPlugins().filter(plugin => isPluginOn(plugin.name)), receiver, key)
    // Shared by every caller until the cache drops: a copy of what the schema parsed (it may hand back the giver's own
    // data), frozen all the way down.
    found = { contributions: made.contributions.map(contribution => ({ ...contribution, value: deepFreeze(structuredClone(contribution.value)) })), issues: made.issues }
    contributionCache.set(id, found)
  }
  return found
}

/** The contributions to `receiver` under `key` left out because they don't fit its schema, with why. */
export function contributionIssues(receiver: string, key: string): ContributionIssue[] {
  return contributionsOf(receiver, key).issues.map(issue => ({ ...issue }))
}

/**
 * A thread task of a plugin loaded at start (decision 0013 point 21): those are the trusted plugins, so an untrusted
 * plugin's name finds none. Undefined when the plugin or its task isn't there.
 */
export function loadedThreadTask(plugin: string, task: string): PluginThreadTask | undefined {
  const loaded = startPlugins.find(candidate => candidate.name === plugin)
  return loaded && threadTaskOf(loaded, task)
}

/**
 * Calls `name` of the plugin `plugin` offers (`provides`; decision 0012 point 25, D8; experimental) from the plugin whose
 * code `ctx` runs: only a plugin that requires it, only while it is on, and both trusted (loaded at start). The input
 * is checked by the caller's contract and by the offering plugin's own schema, the answer by both again, so neither
 * side trusts the other's types. The handler runs for whoever caused the call (`forPlugin`), in the caller's
 * transaction, and is told who called: the offering plugin keeps each caller to its own records.
 */
export async function callPlugin<C extends PluginCallContract, K extends keyof C & string>(ctx: ServiceContext, plugin: string, contract: C, name: K, input: z.input<C[K]['input']>): Promise<z.output<C[K]['answer']>> {
  const caller = ctx.plugin
  const calling = caller ? startPlugins.find(candidate => candidate.name === caller) : undefined
  if (!caller || !calling) throw forbidden(`Only a trusted plugin's code calls another plugin (${plugin}.${name})`)
  if (!Object.hasOwn(requiredPlugins(calling), plugin)) throw forbidden(`Plugin "${caller}" calls "${plugin}" without requiring it (requires)`)
  const offering = startPlugins.find(candidate => candidate.name === plugin)
  const call = offering?.provides && Object.hasOwn(offering.provides, name) ? offering.provides[name] : undefined
  if (!offering || !call) throw notFound(`Plugin "${plugin}" offers no call "${name}"`)
  if (!isPluginOn(plugin)) throw serviceUnavailable(`Plugin "${plugin}" is off`)
  const parsed = call.input.parse(contract[name]!.input.parse(input))
  const answer = call.answer.parse(await call.handler(forPlugin(ctx, plugin), parsed, { caller }))
  return contract[name]!.answer.parse(answer) as z.output<C[K]['answer']>
}

/**
 * A thread task of a plugin's manifest: one of its `threadTasks`, or `searchText:<field check>`, its `searchText` for a
 * json field (decision 0008 point 12), which takes `{ value, language }`. The worker thread resolves a task the same way.
 */
export function threadTaskOf(plugin: Pick<ShadePlugin, 'threadTasks' | 'searchText'>, task: string): PluginThreadTask | undefined {
  const prefix = 'searchText:'
  if (task.startsWith(prefix)) {
    const name = task.slice(prefix.length)
    const text = plugin.searchText && Object.hasOwn(plugin.searchText, name) ? plugin.searchText[name] : undefined
    return text && ((input: unknown) => text((input as { value: unknown }).value, { language: (input as { language: string }).language }))
  }
  const tasks = plugin.threadTasks
  return tasks && Object.hasOwn(tasks, task) ? tasks[task] : undefined
}

/** True for an untrusted plugin (it runs in the sandbox). */
export function isUntrustedPlugin(name: string): boolean {
  return untrusted.some(plugin => plugin.name === name)
}

/**
 * Replaces the untrusted plugins (decision 0011): they join the plugins loaded at start (the Plugins screen, the switch, settings),
 * the route table and the events they hear, without a restart. What each may have is `validatePlugin`'s for an untrusted plugin,
 * its parts included (`untrustedPartProblems`: what its capabilities allow). A name a plugin loaded at start has, or
 * one that fails `validatePlugin`, is refused (Error) and nothing changes.
 */
/** What follows the untrusted plugins whenever they are set (the event bus subscribes their `on`), at import. */
const untrustedFollowers: ((plugins: readonly ShadePlugin[]) => void)[] = []

/** Calls `follow` with the untrusted plugins each time they are set (`setUntrustedPlugins`), and with today's at once. */
export function onUntrustedPlugins(follow: (plugins: readonly ShadePlugin[]) => void): void {
  untrustedFollowers.push(follow)
  follow(untrusted)
}

export function setUntrustedPlugins(plugins: readonly ShadePlugin[]): void {
  for (const plugin of plugins) {
    if (startPlugins.some(other => other.name === plugin.name)) throw new Error(`Untrusted plugin "${plugin.name}" has the name of a trusted plugin`)
    // Its parts and capabilities against its trust (decision 0011): a sandbox package asking for what only trusted
    // plugins have is refused at install already; this is the second wall.
    validatePlugin(plugin, 'untrusted')
  }
  if (routeTable) {
    for (const [key, entry] of routeTable) if (untrusted.some(plugin => plugin.name === entry.plugin)) routeTable.delete(key)
    for (const plugin of plugins) {
      for (const route of plugin.server?.routes ?? []) routeTable.set(`${route.method} /${plugin.name}${route.path}`, { plugin: plugin.name, route })
    }
  }
  for (const plugin of untrusted) if (!plugins.some(other => other.name === plugin.name)) forgetPluginGrants(plugin.name)
  untrusted = plugins
  installedEpoch++
  if (routeTable) routeIndexes.delete(routeTable)
  for (const plugin of plugins) setPluginGrants(plugin.name, untrustedUses(plugin))
  setPluginCapabilityNeeds(installedPlugins().map(plugin => [plugin.name, settingsOfCapabilities(plugin.capabilities)] as const))
  for (const follow of untrustedFollowers) follow(plugins)
}

/**
 * The untrusted plugins' schedules (decision 0011 point 20), named as the trusted plugins' (`<plugin>.<name>`): the
 * worker's scheduler runs them beside the schedules loaded at start, kept in line at each reload of the untrusted
 * plugins. Each run is a call into the plugin's sandbox.
 */
export function untrustedSchedules(): BackgroundSchedule[] {
  return untrusted.flatMap(plugin => (plugin.schedules ?? []).map(schedule => ({ ...schedule, name: pluginKey(plugin.name, schedule.name), plugin: plugin.name })))
}

export interface LoadPluginsOptions {
  db: Database
  /** Apply each plugin's migrations (production start; dev uses `pnpm db:migrate`). */
  migrate: boolean
  /**
   * With `migrate`: the owner's handle the migrations run on (decision 0007 point 9). `db` is the running role's, which
   * owns nothing and may not create a table.
   */
  owner?: Database
  /** Each plugin's own folder (an unpacked package, a development folder): name → folder. Manifest paths are relative to it. */
  pluginDirs?: Readonly<Record<string, string>>
  /** Otherwise a folder holding one folder per plugin (`<pluginsDir>/<name>/`), as core's tests keep their fixtures. */
  pluginsDir?: string
  /**
   * With `migrate`: the kernel's port for the backup before migrations (decision 0004 point 6), called with the plugins'
   * pending migrations once every check passed and before any runs. When it throws, nothing is migrated or loaded.
   */
  backup?: Pick<UpgradeBackup, 'before'>
}

/** A plugin's own folder: where it was unpacked or found, else `<pluginsDir>/<name>`. */
function dirOf(plugin: ShadePlugin, options: Pick<LoadPluginsOptions, 'pluginsDir' | 'pluginDirs'>): string {
  const dir = options.pluginDirs?.[plugin.name] ?? (options.pluginsDir ? resolve(options.pluginsDir, plugin.name) : undefined)
  if (!dir) throw new Error(`Plugin "${plugin.name}": no folder to find its migrations in`)
  return dir
}

/**
 * What the feature parts find wrong with a plugin's files (`validateFolder`: a site head part without consent,
 * decision 0017 point 6), every problem at once. `shade-plugin build` refuses with them, and `loadPlugins` too.
 */
export function folderProblems(plugin: ShadePlugin, dir: string): string[] {
  const problems: string[] = []
  for (const part of manifestParts()) part.validateFolder?.(plugin, dir, problems)
  return problems
}

/**
 * Where each plugin with migrations keeps them (its `db.migrationsFolder` in its own folder), as the kernel's
 * `pendingMigrations` reads them: what the API waits for on a container that does not migrate.
 */
export function pluginMigrationSources(plugins: readonly AnyPlugin[], options: Pick<LoadPluginsOptions, 'pluginsDir' | 'pluginDirs'>): NonNullable<MigrationSources['plugins']> {
  return (plugins as readonly ShadePlugin[]).flatMap(plugin => plugin.db ? [{ name: plugin.name, folder: resolve(dirOf(plugin, options), plugin.db.migrationsFolder) }] : [])
}

/**
 * Names a plugin may not take besides the modules' own words (`reservedNames`): the API's URL prefixes, and the first
 * word of every core table (`reserved-names.test.ts` holds this list to `exports/tables-all.ts`), since a plugin's
 * tables start with its own name.
 */
const RESERVED_WORDS: readonly string[] = [
  'account', 'visitor', 'public', 'api', 'auth', 'mcp', 'core', 'shade', 'admin',
  // The account API's sign-in routes (decision 0010), beside the plugins' account routes under `/api/v1/account/<name>`.
  'session', 'sign-in', 'sign-up', 'sign-out', 'password-reset', 'delete', 'confirm', 'consent-receipt',
  // Organisations (decision 0009): core's tables and the account API's `/organisations` routes.
  'organisation', 'organisations',
  // The areas for managing plugins under `/api/plugins` (cleanup step 7b; `capabilities`, decision 0011; `trust` and
  // `approvals`, decision 0011; `processes`, decision 0013 point 12; `health`, decision 0013 point 19).
  // `untrusted`, the untrusted plugins' own area (decisions 0003 point 18 and 0011); `oauth`, plugins' OAuth2
  // connections (decision 0002 point 9.9); `setup`, the first-run plugin step (decision 0011 point 10).
  'catalog', 'setup', 'packages', 'untrusted', 'capabilities', 'trust', 'approvals', 'processes', 'health', 'outbound', 'oauth',
  // Core tables' first words.
  'audit', 'backup', 'channel', 'channels', 'codes', 'contacts', 'links', 'custom', 'entry', 'error', 'events', 'fiscal', 'frontends', 'hold', 'holds', 'idempotency', 'instance', 'limit', 'locations', 'mailing', 'media', 'module',
  'notification', 'notifications', 'notify', 'number', 'permission', 'plugin', 'preview', 'provider', 'purge', 'queue', 'search', 'security', 'settings', 'tax', 'terms', 'time',
  'untrusted', 'upgrade', 'vat', 'webhook'
]

/**
 * Names a plugin may not take: every module's name and part (`exports/modules.ts`), every declared action namespace
 * (the kernel's and the modules', `declaredNamespaces`), and `RESERVED_WORDS`. Read when asked, from what the modules
 * registered at start.
 */
export function reservedNames(): ReadonlySet<string> {
  assertModulesDeclared()
  return new Set([...RESERVED_WORDS, ...knownModules(), ...knownParts(), ...declaredNamespaces()])
}

/** Core's own table names (`registerCoreTables`, from `exports/plugins-all.ts`): a plugin's tables never reach into them. */
const coreTables = new Set<string>()

/** Tells the loader core's tables, so a plugin's table prefix (`<snake_name>_`) can't start one (`error-log` and `error_log_hours`). */
export function registerCoreTables(names: Iterable<string>): void {
  for (const name of names) coreTables.add(name)
}

/** A core table the plugin's table prefix would reach into, if any. */
function coreTableUnder(name: string): string | undefined {
  const prefix = `${snakeName(name)}_`
  for (const table of coreTables) if (table.startsWith(prefix) || `${table}_` === prefix) return table
  return undefined
}

/** The manifest keys a plugin sets. */
const partsOf = (plugin: ShadePlugin) => Object.entries(plugin).filter(([, value]) => value !== undefined).map(([key]) => key)

/**
 * Checks a manifest before anything is registered. Throws an Error listing every problem:
 * - Every key is a core part (`CORE_PARTS`) or the key of a registered feature part (`manifest-parts.ts`): a part whose feature
 *   isn't loaded is refused, never ignored.
 * - `name` is kebab-case, not reserved (`reservedNames`), and its table prefix starts no core table (`registerCoreTables`).
 * - No `trust`, `trusted` or `approval` key (`trustClaimProblems`): SHADE works trust out itself (decision 0011). No
 *   `sandbox` either unless `trust` is untrusted: only the code that builds a sandbox package's plugin sets it.
 * - `capabilities` (decision 0011) names capabilities and parameters SHADE knows, and asks for no required one the
 *   plugin's trust doesn't allow or SHADE doesn't offer yet (`capabilityProblems`; `trust` is untrusted for the sandbox's
 *   plugins). The manifest's `services` is gone: a plugin declares the email or accounts capability instead.
 * - Table names start with `<snake_name>_`.
 * - Every action starts with `<name>.`; grants only reference the plugin's own actions, and never to the `plugin` role.
 * - `uses` (decision 0011) lists core actions, collections' actions and the plugin's own, each once, none that stays
 *   with admins (`pluginUseProblem`); whether each exists is checked once the catalog is registered.
 * - Route paths start with `/`, method + path unique; every route has a known auth mode; public routes declare a
 *   rate limit, and only account routes count per account (decision 0014).
 * - Then each feature part's own checks (collections, publish checks, MCP tools, settings, consent, the admin's
 *   pages, sidebar, widgets, panels and settings sections, …).
 */
export function validatePlugin(plugin: ShadePlugin, trust: PluginTrustLevel = 'trusted'): void {
  const problems = pluginProblems(plugin, trust)
  if (problems.length) throw new Error(`Plugin "${plugin.name}" is invalid:\n- ${problems.join('\n- ')}`)
}

/** Everything `validatePlugin` finds wrong with a plugin, at once, without throwing: the console's `plugin check`. */
export function pluginProblems(plugin: ShadePlugin, trust: PluginTrustLevel = 'trusted'): string[] {
  const { name } = plugin
  const problems: string[] = []
  const featureParts = manifestParts()
  problems.push(...nameProblems(plugin))
  problems.push(...partKeyProblems(plugin, featureParts.map(part => part.key), trust))
  // The capabilities declaration (decision 0011): strict, and checked against the plugin's trust (§3.5 of the plugin
  // platform design): a required capability its trust doesn't allow, or this SHADE doesn't offer yet, is refused.
  problems.push(...capabilityProblems(plugin, trust))
  // An untrusted plugin's parts, by what their capabilities allow (decision 0011; batch B4a of decision 0002).
  if (trust === 'untrusted') problems.push(...untrustedPartProblems(plugin, partsOf(plugin).filter(key => !(TRUST_CLAIM_KEYS as readonly string[]).includes(key))))

  problems.push(...tableAndSourceProblems(plugin))
  const actions = ownActionsOf(plugin)
  problems.push(...actionProblems(plugin, actions))
  problems.push(...scheduleProblems(plugin))
  problems.push(...processProblems(plugin, trust))
  problems.push(...threadTaskProblems(plugin, trust))
  if (plugin.health !== undefined && typeof plugin.health !== 'function') problems.push('health must be a function (ctx, signal) => Promise<{ ok, note? }>')
  problems.push(...grantProblems(plugin, actions))
  // Its team roles name only its own actions and its own roles (plugin roles).
  problems.push(...teamRoleProblems(name, plugin.permissions?.roles, actions))
  problems.push(...usesProblems(plugin, actions))

  const routeKeys = new Set<string>()
  for (const route of plugin.server?.routes ?? []) problems.push(...routeProblems(route, routeKeys))

  problems.push(...requiresShapeProblems(plugin))
  problems.push(...providesShapeProblems(plugin))
  problems.push(...contributionShapeProblems(plugin))
  problems.push(...sharesProblems(plugin))
  for (const part of featureParts) part.validate?.(plugin, problems)
  return problems
}

/** What is wrong with the plugin's name, and with the SHADE versions it says it works with. */
function nameProblems(plugin: ShadePlugin): string[] {
  const { name } = plugin
  const problems: string[] = []
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) problems.push(`name "${name}" must be kebab-case`)
  if (reservedNames().has(name)) problems.push(`name "${name}" is reserved by core`)
  else {
    const table = coreTableUnder(name)
    if (table) problems.push(`name "${name}" is reserved by core: its tables would start like core's ${table}`)
  }
  if (plugin.shade !== undefined && !isVersionRange(plugin.shade)) problems.push(`shade "${plugin.shade}" must be a version range such as ^${SHADE_VERSION}`)
  return problems
}

/** The manifest keys that claim trust or that no loaded feature owns; `knownParts` are the feature parts' keys. */
function partKeyProblems(plugin: ShadePlugin, knownParts: readonly string[], trust: PluginTrustLevel): string[] {
  const known = new Set([...CORE_PARTS, ...knownParts])
  // Trust is SHADE's to decide (decision 0011): a manifest claiming it is refused, even if a feature took the key.
  const problems = [...trustClaimProblems(plugin)]
  // A trusted plugin runs in the API's process: one setting `sandbox` would show as untrusted on the Plugins screen.
  if (trust === 'trusted' && plugin.sandbox !== undefined) problems.push('"sandbox" is not allowed: SHADE sets it for sandbox packages only, never the plugin')
  for (const key of partsOf(plugin)) {
    if ((TRUST_CLAIM_KEYS as readonly string[]).includes(key)) continue
    // The foundation services became capabilities (decision 0011 point 11).
    if (key === 'services') problems.push('services is gone: declare the email or accounts capability instead (capabilities: { email: {} })')
    else if (!known.has(key)) problems.push(`"${key}" is not a part SHADE knows (is the feature that owns it loaded? see exports/plugins-all.ts)`)
  }
  return problems
}

/** What is wrong with the plugin's table names and its `allowedSources`. */
function tableAndSourceProblems(plugin: ShadePlugin): string[] {
  const problems: string[] = []
  for (const table of Object.values(plugin.db?.tables ?? {})) {
    const problem = namespaceProblem(plugin.name, 'table', getTableName(table), 'snake')
    if (problem) problems.push(problem)
  }
  for (const side of ['site', 'admin'] as const) {
    const sources = plugin.allowedSources?.[side]
    if (sources && !ContentSources.safeParse(sources).success) problems.push(`allowedSources for the ${side} must be https:// host names, by kind (img, media, frame, connect, script, style, font), and a script source one host, without *.`)
  }
  return problems
}

/** The actions the plugin declares, none when `permissions.actions` is not an object of actions (a list, a string). */
function ownActionsOf(plugin: ShadePlugin): Set<string> {
  const actions: unknown = plugin.permissions?.actions
  const named = actions === undefined || (typeof actions === 'object' && actions !== null && !Array.isArray(actions))
  return new Set<string>(named ? declaredActionsOf(plugin.permissions) : [])
}

/** What is wrong with the shape of `permissions.actions` and with each action's name and classes. */
function actionProblems(plugin: ShadePlugin, actions: ReadonlySet<string>): string[] {
  const problems: string[] = []
  if (plugin.permissions !== undefined && (typeof plugin.permissions.actions !== 'object' || plugin.permissions.actions === null || Array.isArray(plugin.permissions.actions))) {
    problems.push('permissions.actions must name each action with its classes: { "<plugin>.<action>": [] }')
  }
  for (const action of actions) {
    const problem = namespaceProblem(plugin.name, 'action', action, 'dot') ?? actionClassesProblem(action, (plugin.permissions!.actions as Readonly<Record<string, unknown>>)[action])
    if (problem) problems.push(problem)
  }
  return problems
}

/** What is wrong with the plugin's schedules: their names and timing, and a name used twice. */
function scheduleProblems(plugin: ShadePlugin): string[] {
  const problems: string[] = []
  for (const schedule of plugin.schedules ?? []) {
    const problem = shortKeyProblem('schedule', schedule.name)
    if (problem) problems.push(problem)
    problems.push(...scheduleTimingProblems(schedule))
  }
  problems.push(...repeatProblems('schedule', (plugin.schedules ?? []).map(schedule => schedule.name)))
  return problems
}

/** What is wrong with the plugin's grants to roles: never to the plugin role, only its own actions. */
function grantProblems(plugin: ShadePlugin, actions: ReadonlySet<string>): string[] {
  const problems: string[] = []
  for (const [role, granted] of Object.entries(plugin.permissions?.grants ?? {})) {
    // A plugin's actor holds its own plugin's `uses` only (decision 0011): no plugin grants to every plugin.
    if (role === 'plugin') problems.push('permissions.grants cannot grant to the plugin role: list what the plugin itself does in uses')
    for (const action of granted ?? []) {
      if (!actions.has(action)) problems.push(`grant of "${action}" to ${role} is not one of the plugin's own actions`)
    }
  }
  return problems
}

/** What is wrong with `uses`: a list, each action allowed, each of the plugin's own declared, none twice. */
function usesProblems(plugin: ShadePlugin, actions: ReadonlySet<string>): string[] {
  if (plugin.uses === undefined) return []
  if (!Array.isArray(plugin.uses)) return ['uses must be a list of actions']
  const problems: string[] = []
  const uses = plugin.uses as readonly string[]
  for (const action of uses) {
    const problem = pluginUseProblem(plugin.name, action)
    if (problem) problems.push(problem)
    else if (action.startsWith(`${plugin.name}.`) && !actions.has(action)) problems.push(`"${action}" in uses is not one of the plugin's own actions`)
  }
  problems.push(...repeatProblems('use', uses))
  return problems
}

/** What is wrong with one route; `seen` holds the `METHOD path` keys of the routes before it. */
function routeProblems(route: PluginRoute, seen: Set<string>): string[] {
  const problems: string[] = []
  if (!route.path.startsWith('/')) problems.push(`route "${route.path}" must start with /`)
  const key = `${route.method} ${route.path}`
  if (seen.has(key)) problems.push(`route ${key} is declared twice`)
  seen.add(key)
  const auth = routeAuthKind(route)
  problems.push(...routeAuthProblems(route, key, auth), ...routeLimitProblems(route, key, auth), ...routeWebhookProblems(route, key, auth), ...routeAnswerProblems(route, key, auth))
  return problems
}

/** What is wrong with how a route says who may call it: cross-origin, personal, cache, realtime and the auth mode. */
function routeAuthProblems(route: PluginRoute, key: string, auth: PluginRouteAuthKind): string[] {
  const problems: string[] = []
  if (route.crossOrigin && auth !== 'public') problems.push(`route ${key}: only public routes may be cross-origin`)
  // Only a team member's session can be refused a token (decision 0010 point 14).
  if (route.personal !== undefined && (route.personal !== true || auth !== 'session')) problems.push(`route ${key}: only a session route is personal (personal: true)`)
  // Answers that know who is calling are never kept by a cache (decision 0013 point 18).
  for (const problem of routeCacheProblems(route, route.cache)) problems.push(`route ${key}: ${problem}`)
  for (const problem of routeRealtimeProblems(route, route.realtime)) problems.push(`route ${key}: ${problem}`)
  if (typeof route.auth === 'object' && route.auth !== null) problems.push(...accountAbilityAuthProblems(key, route.auth))
  else if (route.auth !== undefined && !PLUGIN_ROUTE_AUTHS.includes(auth)) problems.push(`route ${key}: auth "${String(route.auth)}" is not one of ${PLUGIN_ROUTE_AUTHS.join(', ')}, or { account: '<ability>' }`)
  return problems
}

/** What is wrong with a route's rate limit and body limit. */
function routeLimitProblems(route: PluginRoute, key: string, auth: PluginRouteAuthKind): string[] {
  const problems: string[] = []
  // Anyone on the internet can call a public route: it needs a limit, as an untrusted plugin's does (decision 0014).
  if (auth === 'public' && !route.rateLimit) problems.push(`route ${key}: a public route needs a rate limit`)
  if (route.rateLimit) problems.push(...rateLimitProblems(key, auth, route.rateLimit))
  if (route.bodyLimit !== undefined) {
    if (auth !== 'session') problems.push(`route ${key}: bodyLimit is for session routes only`)
    if (typeof route.bodyLimit !== 'number' || !Number.isSafeInteger(route.bodyLimit) || route.bodyLimit < 1 || route.bodyLimit > PLUGIN_ROUTE_MAX_BODY) problems.push(`route ${key}: bodyLimit must be a whole number of bytes from 1 to ${PLUGIN_ROUTE_MAX_BODY} (10 MB)`)
  }
  return problems
}

/** What is wrong with a route that is a webhook. */
function routeWebhookProblems(route: PluginRoute, key: string, auth: PluginRouteAuthKind): string[] {
  const problems: string[] = []
  // A webhook is called by a provider's server, never by an account's browser.
  if (auth === 'account' && route.webhook) problems.push(`route ${key}: an account route cannot be a webhook`)
  if (route.webhook) problems.push(...webhookProblems(key, route.webhook))
  // A webhook is deduplicated by its delivery id, never by a key the caller picks.
  if (route.webhook && route.idempotent) problems.push(`route ${key}: a webhook route is not idempotent by Idempotency-Key: its deliveries are kept apart by their id`)
  return problems
}

/** What is wrong with the answer a route says it gives. */
function routeAnswerProblems(route: PluginRoute, key: string, auth: PluginRouteAuthKind): string[] {
  if (route.answer === undefined) return []
  if (auth !== 'account' && auth !== 'public') return [`route ${key}: only public and account routes say what they answer (pages keep those answers)`]
  if (!(route.answer instanceof z.ZodType)) return [`route ${key}: answer must be a zod schema`]
  const found = answerType(route.answer)
  return 'problem' in found ? [`route ${key}: ${found.problem}`] : []
}

/**
 * What is wrong with an account route's `{ account: '<ability>' }` (decision 0014): only that key, naming an ability of the
 * plugin's own (`bookings.read`) or of a plugin it requires (`appointments:bookings.read`). Whether one of the plugin's
 * roles gives it, or a shared role of the required plugin, is the accounts feature part's check.
 */
function accountAbilityAuthProblems(key: string, auth: object): string[] {
  if (!isPlainObject(auth) || Object.keys(auth).some(part => part !== 'account')) return [`route ${key}: auth must be 'account' or { account: '<ability>' }, nothing else`]
  if (abilityRef(auth.account)) return []
  return [`route ${key}: { account: ${JSON.stringify(String(auth.account)).slice(0, 120)} } is not an ability: lowercase words joined by dots (bookings.read), or <plugin>:<ability> for a plugin it requires`]
}

/** What a plugin may share, each a list of its own names (decisions 0012, 0014). */
const SHARE_KINDS: Readonly<Record<string, string>> = { collections: 'collection slugs', accountRoles: 'account role names' }

/**
 * What is wrong with `shares` (decisions 0012, 0014): `collections` and `accountRoles` (shared roles), each a list of names
 * given once. Whether each is one of the plugin's own is the check of the feature part that owns them (collections, accounts). Any
 * other key is refused, never ignored.
 */
function sharesProblems(plugin: ShadePlugin): string[] {
  const shares = plugin.shares as unknown
  if (shares === undefined) return []
  if (!isPlainObject(shares)) return ['shares must be { collections: [...], accountRoles: [...] }']
  const problems = Object.keys(shares).filter(key => !Object.hasOwn(SHARE_KINDS, key)).map(key => `shares.${key}: a plugin can share only its collections and its account roles (decisions 0012, 0014)`)
  for (const [kind, what] of Object.entries(SHARE_KINDS)) {
    const names = shares[kind]
    if (names === undefined) continue
    if (!Array.isArray(names) || names.length > 500 || names.some(name => typeof name !== 'string')) problems.push(`shares.${kind} must be a list of the plugin's ${what}`)
    else problems.push(...repeatProblems(kind === 'collections' ? 'shared collection' : 'shared account role', names as string[]))
  }
  return problems
}

/** The largest request body a plugin's session route may take (`bodyLimit`): 10 MB. */
export const PLUGIN_ROUTE_MAX_BODY = 10 * 1024 * 1024

/**
 * What a route may count its rate limit by (decision 0014): a public route per IP only, since anyone can send a new
 * token or none; an account route per IP or per account; a team member's or the site build's route per IP or per token.
 */
const RATE_LIMIT_KEYS: Record<PluginRouteAuthKind, readonly string[]> = { public: ['ip'], account: ['ip', 'account'], session: ['ip', 'token'], token: ['ip', 'token'] }

/**
 * What is wrong with a route's rate limit: its key, and a limit and window an untrusted plugin's route would need too.
 * `what` names what it limits in the problems (a socket's upgrade, decision 0014 point 15).
 */
export function rateLimitProblems(key: string, auth: PluginRouteAuthKind, limit: Readonly<{ key?: unknown, limit?: unknown, windowMs?: unknown }>, what = 'route'): string[] {
  const problems: string[] = []
  // An unknown auth mode is reported on its own.
  const keys = RATE_LIMIT_KEYS[auth] as readonly string[] | undefined
  if (keys && !(typeof limit.key === 'string' && keys.includes(limit.key))) {
    problems.push(limit.key === 'account'
      ? `${what} ${key}: only account ${what}s can be limited per account`
      : `${what} ${key}: ${auth === 'account' ? 'an' : 'a'} ${auth} ${what}'s rate limit counts per ${keys.join(' or ')}, not "${String(limit.key)}"`)
  }
  if (typeof limit.limit !== 'number' || !Number.isSafeInteger(limit.limit) || limit.limit < 1) problems.push(`${what} ${key}: rateLimit.limit must be a whole number of at least 1`)
  if (typeof limit.windowMs !== 'number' || !Number.isSafeInteger(limit.windowMs) || limit.windowMs < 1000) problems.push(`${what} ${key}: rateLimit.windowMs must be a whole number of at least 1000 (one second)`)
  return problems
}

/**
 * What is wrong with a webhook route's check (decision 0002 point 9.9): a scheme SHADE knows, a header for `hmac`, and
 * secret setting names (whether they are secret settings is the settings part's to say).
 */
export function webhookProblems(key: string, webhook: Readonly<Record<string, unknown>>): string[] {
  const problems: string[] = []
  const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0
  if (!(WEBHOOK_SCHEMES as readonly unknown[]).includes(webhook.scheme)) problems.push(`route ${key}: webhook.scheme must be one of ${WEBHOOK_SCHEMES.join(', ')}`)
  if (webhook.scheme === 'hmac' && !text(webhook.header)) problems.push(`route ${key}: an hmac webhook names the header of its signature`)
  if (webhook.scheme !== 'hmac' && (webhook.header !== undefined || webhook.deliveryIdHeader !== undefined)) problems.push(`route ${key}: only an hmac webhook names its headers; ${String(webhook.scheme)} has its own`)
  if (webhook.deliveryIdHeader !== undefined && !text(webhook.deliveryIdHeader)) problems.push(`route ${key}: webhook.deliveryIdHeader must name a header`)
  if (!text(webhook.secret)) problems.push(`route ${key}: webhook.secret must name a secret setting`)
  if (webhook.previousSecret !== undefined && (!text(webhook.previousSecret) || webhook.previousSecret === webhook.secret)) problems.push(`route ${key}: webhook.previousSecret must name another secret setting`)
  return problems
}

/**
 * Loads every installed plugin once at API start (decision 0011: all are loaded, their tables exist; the
 * plugin switch decides which are on).
 *
 * Steps, in order, all before the API serves requests:
 * 1. The given plugins (packages and development folders), rejecting duplicate names, and plugins whose required
 *    plugins (`requires`, decision 0012) are not among them, are of a version outside the range, or require each
 *    other in a cycle. Required plugins come first in everything below, so their parts are registered first.
 * 2. `validatePlugin` each, and check that no action is already taken; read its texts for visitors from its folder's
 *    `locales/<language>.json` (`readLocales`; a broken file refuses the load), set once the load succeeded.
 * 3. Migrations (`options.migrate`): when any plugin's are pending, the backup port first (`options.backup`); then each
 *    plugin with `db` runs drizzle's migrator on `<pluginsDir>/<name>/<db.migrationsFolder>` with its own history table
 *    `__drizzle_migrations_<snake_name>` (`pluginMigrationsTable`); then the row-security step writes every table's
 *    policies, core's and the plugins' (`applyRowSecurity`, `pluginRowTables`).
 * 4. Permissions: `registerActions(name, permissions.actions, permissions.grants)`; once every feature part registered (the
 *    collections' actions too), the plugin's own actor gets exactly its `uses` (`setPluginGrants`, decision 0011),
 *    and an action SHADE doesn't know refuses the whole load.
 * 5. Routes: build the route table (the API dispatches `/api/plugins/<name>/*` and `/api/v1/account/<name>/*`).
 * 6. Schedules: collected into `schedules`; the worker container role runs them (`Scheduler`, through `startBackground` in apps/api) — never the admin or public role.
 * 7. Every feature part registers itself (data sources, collection tables, publish checks, MCP tools,
 *    retention, personal data, consent, the events a plugin hears in `on`; `manifest-parts.ts`). The collections feature part's `finish` registers the content model once
 *    every plugin's tables are.
 *
 * The admin's parts (pages, sidebar, widgets, panels, settings sections; decision 0012) are checked by their feature part and
 * shown by the admin: development plugins' built in by its Nuxt module (`apps/admin/modules/shade-plugins.ts`),
 * server packages' read from the API at runtime.
 * Loading is all-or-nothing: every check runs before anything is registered, so a failing plugin leaves the
 * registries untouched.
 */
export async function loadPlugins(all: readonly AnyPlugin[], options: LoadPluginsOptions): Promise<LoadedPlugins> {
  const names = new Set<string>()
  for (const plugin of all as readonly ShadePlugin[]) {
    if (names.has(plugin.name)) throw new Error(`Plugin "${plugin.name}" is given twice`)
    names.add(plugin.name)
  }
  // The plugins they build on (decision 0012): there, of a version in range, never in a cycle; and loaded first.
  const unmet = requirementProblems(all as readonly ShadePlugin[])
  if (unmet.length) throw new Error(`The plugins' requirements are not met:\n- ${[...new Set(unmet.map(entry => entry.problem))].join('\n- ')}`)
  const plugins: readonly ShadePlugin[] = orderByRequirements(all as readonly ShadePlugin[])

  // The plugins' own actions from an earlier load are not taken: they are registered again.
  const taken = new Set(listActions().filter(action => !loadedActions.includes(action)))
  // Each plugin's texts for visitors (`locales/<language>.json`, batch ES2), read before anything registers.
  const locales = new Map<string, MessageCatalogue>()
  for (const plugin of plugins) {
    validatePlugin(plugin)
    if (plugin.shade !== undefined && !satisfiesVersion(SHADE_VERSION, plugin.shade)) {
      throw new Error(`Plugin "${plugin.name}" works with SHADE ${plugin.shade}, this is SHADE ${SHADE_VERSION}`)
    }
    for (const action of declaredActionsOf(plugin.permissions)) {
      if (taken.has(action)) throw new Error(`Plugin "${plugin.name}": action "${action}" is already registered`)
    }
    for (const part of manifestParts()) {
      const [conflict] = part.conflicts?.(plugin) ?? []
      if (conflict) throw new Error(`Plugin "${plugin.name}": ${conflict}`)
    }
    // Its files, where it has a folder (an unpacked package, a development folder, a test's fixture).
    const folder = options.pluginDirs?.[plugin.name] ?? (options.pluginsDir ? resolve(options.pluginsDir, plugin.name) : undefined)
    if (folder && existsSync(folder)) {
      const [problem, ...more] = folderProblems(plugin, folder)
      if (problem) throw new Error(`Plugin "${plugin.name}": ${[problem, ...more].join('; ')}`)
      locales.set(plugin.name, readLocales(join(folder, 'locales')))
    }
    if (options.migrate && plugin.db) {
      const folder = resolve(dirOf(plugin, options), plugin.db.migrationsFolder)
      if (!existsSync(join(folder, 'meta', '_journal.json'))) {
        throw new Error(`Plugin "${plugin.name}": no migrations in ${folder} (run its db:generate)`)
      }
    }
  }

  // Checks across the plugins (the content model), before anything registers.
  const catalogProblems: string[] = []
  for (const part of manifestParts()) part.validateAll?.(plugins, catalogProblems)
  if (catalogProblems.length) throw new Error(`The plugins do not fit together:\n- ${catalogProblems.join('\n- ')}`)

  let migrated: Record<string, string[]> = {}
  if (options.migrate) {
    const owner = options.owner
    if (!owner) throw new Error('Migrating the plugins needs the database owner\'s handle (`owner`)')
    const sources = pluginMigrationSources(plugins, options)
    migrated = (await pendingMigrations(options.db, { plugins: sources })).plugins
    // The backup first (decision 0004 point 6): when it fails, nothing is migrated.
    if (Object.keys(migrated).length) await options.backup?.before({ core: [], plugins: migrated })
    for (const { name, folder } of sources) await runMigrations(owner, folder, { migrationsTable: pluginMigrationsTable(name) })
    // Every table under row-level security, core's and these plugins' policies written anew (decision 0019 point 8.2).
    await applyRowSecurity(owner, [...registeredCoreTables(), ...plugins.flatMap(pluginRowTables)], plugins.flatMap(pluginViewReaders))
  }

  let registered: ReturnType<typeof registerCatalog>
  try {
    registered = registerCatalog(plugins)
  } catch (error) {
    // All or nothing: what validation could not foresee throws here, and the plugins loaded before come back.
    registerCatalog(startPlugins)
    throw error
  }
  const { routes, schedules } = registered
  startPlugins = plugins
  installedEpoch++
  setPluginCapabilityNeeds(installedPlugins().map(plugin => [plugin.name, settingsOfCapabilities(plugin.capabilities)] as const))
  setPluginRequirements(plugins.map(plugin => [plugin.name, Object.keys(requiredPlugins(plugin))] as const))
  routeTable = routes
  for (const plugin of plugins) setPluginMessages(plugin.name, locales.get(plugin.name) ?? {})

  return { plugins, routes, schedules, migrated }
}

/**
 * What an untrusted plugin's own actor may do: it lists no `uses`, and acts only through the sandbox's calls, each of
 * which checks its capability first (`sandboxCall`: `content.*` needs `content` active, at the time of the call). Its
 * reader may read published content (`content.read`) behind that check, and nothing more.
 */
function untrustedUses(_plugin: ShadePlugin): string[] {
  return ['content.read']
}

/** Forgets what the last load registered and registers `plugins`: actions, routes, schedules and every feature part. */
function registerCatalog(plugins: readonly ShadePlugin[]): { routes: Map<string, { plugin: string, route: PluginRoute }>, schedules: BackgroundSchedule[] } {
  const routes = new Map<string, { plugin: string, route: PluginRoute }>()
  const schedules: BackgroundSchedule[] = []
  const featureParts = manifestParts()
  for (const part of featureParts) part.reset?.()
  unregisterActions(loadedActions)
  loadedActions = []
  clearPluginGrants()
  for (const plugin of plugins) {
    if (plugin.permissions) {
      registerActions(plugin.name, plugin.permissions.actions as never, plugin.permissions.grants as never)
      loadedActions.push(...declaredActionsOf(plugin.permissions))
    }
    for (const route of plugin.server?.routes ?? []) routes.set(`${route.method} /${plugin.name}${route.path}`, { plugin: plugin.name, route })
    for (const schedule of plugin.schedules ?? []) schedules.push({ ...schedule, name: pluginKey(plugin.name, schedule.name), plugin: plugin.name })
    for (const part of featureParts) part.register?.(plugin)
  }
  for (const part of featureParts) part.finish?.(plugins)
  // Only now is every action registered, collections' included: an unknown one throws, and the load is undone.
  for (const plugin of plugins) setPluginGrants(plugin.name, (plugin.uses ?? []) as readonly string[])
  // The untrusted plugins' too: clearing the grants above forgot theirs.
  for (const plugin of untrusted) setPluginGrants(plugin.name, untrustedUses(plugin))
  return { routes, schedules }
}

/**
 * What is wrong with a plugin's processes (decision 0013 point 12): trusted plugins only; each `{ name, run }` with a
 * short name, once; and each with its parameters under its name in the `process` capability, which names no process
 * the manifest doesn't have. Without them the supervisor wouldn't know its mode or limits.
 */
export function processProblems(plugin: ShadePlugin, trust: PluginTrustLevel): string[] {
  const processes = (plugin as { processes?: unknown }).processes
  if (processes === undefined) return []
  if (trust !== 'trusted') return ['processes are for trusted plugins only: an untrusted plugin cannot keep work running']
  if (!Array.isArray(processes)) return ['processes must be a list of { name, run }']
  const problems: string[] = []
  const names: string[] = []
  for (const process of processes as unknown[]) {
    if (!isPlainObject(process) || typeof process.name !== 'string' || typeof process.run !== 'function') {
      problems.push('each process must be { name, run(ctx, signal) }')
      continue
    }
    const problem = shortKeyProblem('process', process.name)
    if (problem) problems.push(problem)
    const extra = Object.keys(process).filter(key => key !== 'name' && key !== 'run')
    if (extra.length) problems.push(`process "${process.name}" has keys SHADE does not know: ${extra.join(', ')} (its parameters go in capabilities.process.processes.${process.name})`)
    names.push(process.name)
  }
  problems.push(...repeatProblems('process', names))
  const declared = (plugin.capabilities?.process as { processes?: Record<string, unknown> } | undefined)?.processes
  if (!isPlainObject(declared)) {
    if (names.length) problems.push(`processes need the process capability with each process's parameters: capabilities: { process: { processes: { ${names[0]}: { mode: 'singleton' } } } }`)
    return problems
  }
  for (const name of names) {
    if (!(name in declared)) problems.push(`process "${name}" has no parameters in capabilities.process.processes`)
  }
  for (const name of Object.keys(declared)) {
    if (!names.includes(name)) problems.push(`capabilities.process.processes names "${name}", which is not one of the manifest's processes`)
  }
  return problems
}

/**
 * What is wrong with a plugin's thread tasks (decision 0013 point 21): trusted plugins only; a record of functions,
 * each under a short name.
 */
export function threadTaskProblems(plugin: ShadePlugin, trust: PluginTrustLevel): string[] {
  const tasks = (plugin as { threadTasks?: unknown }).threadTasks
  if (tasks === undefined) return []
  if (trust !== 'trusted') return ['threadTasks are for trusted plugins only: an untrusted plugin runs in the sandbox']
  if (!isPlainObject(tasks)) return ['threadTasks must be a record of functions: { <name>: (input) => result }']
  const problems: string[] = []
  for (const [name, task] of Object.entries(tasks)) {
    const problem = shortKeyProblem('thread task', name)
    if (problem) problems.push(problem)
    if (typeof task !== 'function') problems.push(`thread task "${name}" must be a function (input) => result`)
  }
  return problems
}

/**
 * A `:param` segment, decoded; `null` for one that is malformed or names a folder step (`.`, `..`, also as `%2E%2E`):
 * passed on to a plugin's worker as a path, it would reach another of its routes.
 */
function paramValue(segment: string): string | null {
  let value: string
  try {
    value = decodeURIComponent(segment)
  } catch {
    return null
  }
  return value === '.' || value === '..' ? null : value
}

/**
 * Finds the route for a request: exact method, `:param` segments captured into `params`. The table is read-only here:
 * its index is cached per table, and only `setUntrustedPlugins` changes the loader's own table (and drops that index).
 * @returns `null` when nothing matches (the dispatcher answers 404).
 */
export function matchPluginRoute(
  routes: LoadedPlugins['routes'],
  method: string,
  pluginName: string,
  path: string
): { plugin: string, route: PluginRoute, params: Record<string, string> } | null {
  for (const entry of routeIndex(routes).get(`${method.toUpperCase()} ${pluginName}`) ?? []) {
    const params = matchPath(entry.route.path, path)
    if (params) return { plugin: entry.plugin, route: entry.route, params }
  }
  return null
}

/** A route table's entries by `METHOD plugin`, in the table's order: a request scans only its own plugin's routes. */
const routeIndexes = new WeakMap<LoadedPlugins['routes'], { size: number, index: Map<string, { plugin: string, route: PluginRoute }[]> }>()
function routeIndex(routes: LoadedPlugins['routes']): Map<string, { plugin: string, route: PluginRoute }[]> {
  const built = routeIndexes.get(routes)
  // The table changes in place only in `setUntrustedPlugins`, which drops its index; the size catches any other change.
  if (built && built.size === routes.size) return built.index
  const index = new Map<string, { plugin: string, route: PluginRoute }[]>()
  for (const entry of routes.values()) {
    const key = `${entry.route.method} ${entry.plugin}`
    index.set(key, [...index.get(key) ?? [], entry])
  }
  routeIndexes.set(routes, { size: routes.size, index })
  return index
}

/** The `:name` parameters of `path` when it is `pattern` (`/orders/:id`), else null: a plugin's routes and sockets. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const wanted = path.split('/').filter(Boolean)
  const parts = pattern.split('/').filter(Boolean)
  if (parts.length !== wanted.length) return null
  const params: Record<string, string> = {}
  const matches = parts.every((part, index) => {
    const segment = wanted[index]!
    if (part.startsWith(':')) {
      const value = paramValue(segment)
      if (value === null) return false
      params[part.slice(1)] = value
      return true
    }
    return part === segment
  })
  return matches ? params : null
}

/** The installed plugins that are on, by name: the site renders their site parts' `head` (decision 0012). */
export function pluginsOn(): string[] {
  return installedPlugins().filter(plugin => isPluginOn(plugin.name)).map(plugin => plugin.name)
}

/**
 * The outside hosts plugins add to a Content-Security-Policy: for the site, those of the plugins that are on; for the
 * admin, those of every installed plugin (the admin is one app, loaded before a plugin is switched on).
 */
export function pluginContentSources(side: 'site' | 'admin'): ContentSources {
  return mergeContentSources(installedPlugins().filter(plugin => side === 'admin' || isPluginOn(plugin.name)).map(plugin => plugin.allowedSources?.[side]))
}
