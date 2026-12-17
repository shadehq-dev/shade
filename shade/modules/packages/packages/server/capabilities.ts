import { advisoryLock } from '../../../../kernel/db/index.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { and, eq, notInArray, sql } from 'drizzle-orm'
import { moduleOfContext, stepCache, type ServiceContext, withDb, inTransaction } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import type { Counters } from '../../../../kernel/ports.ts'
import { notFound, parseInput, permissionRefused, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import {
  asksForMore,
  capabilityNames,
  capabilityWords,
  DEFAULT_CAPABILITY_ENVIRONMENT,
  derivedCapabilities,
  judgeCapability,
  resolveCapabilities,
  setCapabilityCheck,
  type CapabilityEnvironment,
  type CapabilityName,
  type CapabilitySkipReason,
  type ResolvedCapabilities,
  type ResolvedCapability
} from '../../../../kernel/modules/capabilities/index.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import type { ShadeModule } from '../../../../kernel/modules/define.ts'
import type { ModuleTrustLevel } from '../../../../kernel/modules/trust.ts'
import { recordPermissionRefusal } from '../../../errors/errors/server/index.ts'
import { providerStatus } from '../../../../kernel/providers/index.ts'
import {
  CapabilityNameSchema,
  isCapabilityData,
  SetOptionalCapabilityInput,
  type AcceptedCapabilities,
  type CapabilityConsent,
  type CapabilityConsentItem,
  type ModuleCapabilitiesView,
  type ModuleCapabilityView
} from '../shared/capabilities.ts'
import { packageCapabilities } from '../shared/packages.ts'
import { moduleCapabilities } from './capabilities.sql.ts'
import { moduleOutboundLimits } from './outbound-limits.sql.ts'
import { modulePackages } from './packages.sql.ts'
import { sandboxCapabilitiesOf } from './sandbox-capabilities.ts'
import { untrustedModules } from './untrusted.sql.ts'
import { db } from './data.ts'

/*
 * Each module's capabilities on this instance (decision 0011): the consent generated from the declaration, their
 * states (`module_capabilities`, recorded when an admin agrees), the optional switch on the Modules page, and the
 * refusal of what a module doesn't have at run time (`requireCapability` for trusted modules' providers,
 * `needCapability` on the sandbox's bridge).
 */

type CapabilityRow = typeof moduleCapabilities.$inferSelect
type UntrustedManifest = typeof untrustedModules.$inferSelect['manifest']

/** What a capability keeps (decision 0017), from its parameters, or null. */
const dataOf = (entry: ResolvedCapability): CapabilityConsentItem['data'] => (isCapabilityData(entry.params.data) ? entry.params.data : null)

/**
 * The consent's view model (module platform design §3.4), for both kinds of module: each capability with its lines,
 * what is new since the installed version (`installed`; null for a new install, where everything asks), what asks
 * again (`asksForMore`), why it is refused or skipped before asking, and whether an optional one is on (`on`: what the
 * admin chose for the installed version; a new one starts off).
 */
export function capabilityConsent(input: {
  plugin: string
  version: string
  trust: ModuleTrustLevel
  resolved: ResolvedCapabilities
  installed: ResolvedCapabilities | null
  on?: ReadonlySet<CapabilityName>
  env?: CapabilityEnvironment
}): CapabilityConsent {
  const { plugin, resolved, installed, trust } = input
  const more = asksForMore(installed ?? {}, resolved)
  const refused: string[] = []
  const capabilities: CapabilityConsentItem[] = []
  for (const name of capabilityNames()) {
    const entry = resolved[name]
    if (!entry) continue
    const verdict = judgeCapability(name, entry, trust, input.env ?? DEFAULT_CAPABILITY_ENVIRONMENT, plugin)
    if (verdict.state === 'refused') refused.push(...verdict.sentences)
    const before = installed?.[name]
    const own = more.filter(item => item.startsWith(`${name}: `)).map(item => item.slice(name.length + 2))
    capabilities.push({
      name,
      need: entry.need,
      lines: entry.lines,
      newLines: before ? entry.lines.filter(line => !before.lines.includes(line)) : [...entry.lines],
      words: capabilityWords(name, entry.params),
      data: dataOf(entry),
      asksAgain: !installed || own.length > 0,
      more: own,
      refusal: verdict.state === 'refused' ? verdict.sentences.join('; ') : null,
      skipped: verdict.state === 'skipped' ? verdict.reason : null,
      on: entry.need === 'optional' && verdict.state === 'active' && !!input.on?.has(name)
    })
  }
  return { plugin, version: input.version, trust, capabilities, refused, asksForMore: !installed || more.length > 0 }
}

/**
 * Checks what an admin agreed to against the consent (decision 0011 point 12): VALIDATION unless it names every
 * capability that asks again (all of them on a new install), and refuses when a sentence refuses the install. Gives
 * the optional capabilities that are on after it: those agreed `on` now, and those on before that ask nothing again.
 */
export function agreedOptional(consent: CapabilityConsent, accepted: AcceptedCapabilities): Set<CapabilityName> {
  if (consent.refused.length) throw validation(consent.refused.join('; '), consent.refused.map(message => ({ path: 'capabilities', message })))
  const missing = consent.capabilities.filter(item => item.asksAgain && !item.refusal && !item.skipped && !accepted[item.name])
  // A required capability must be agreed to, on: an optional one may be left off.
  const off = consent.capabilities.filter(item => item.need === 'required' && !item.refusal && accepted[item.name]?.on === false)
  if (missing.length || off.length) {
    // Each named with what it asks for: "accounts (role host: bookings.cancel)", "http (new)".
    const named = [...missing, ...off].map(item => `${item.name} (${item.more.length ? item.more.join(', ') : 'new'})`)
    throw validation({ key: 'packages.errors.agreeMay' }, 'Agree to what this plugin may do', [{ path: 'accepted', message: `Not agreed to: ${named.join('; ')}` }])
  }
  const on = new Set<CapabilityName>()
  for (const item of consent.capabilities) {
    if (item.need !== 'optional' || item.skipped || item.refusal) continue
    if (accepted[item.name] ? accepted[item.name]!.on : item.on && !item.asksAgain) on.add(item.name)
  }
  return on
}

/**
 * Records a module's capability states in its install's transaction (`module_capabilities`): each declared
 * capability active or skipped with the reason (`trust`, `unavailable`, `invalid`, or `admin` for an optional one left
 * off), with the parameters agreed to; those it no longer declares are forgotten.
 */
export async function recordCapabilityStates(tx: DbOrTx, agreedBy: string | null, plugin: string, consent: CapabilityConsent, resolved: ResolvedCapabilities, on: ReadonlySet<CapabilityName>): Promise<void> {
  const names = consent.capabilities.map(item => item.name)
  await tx.delete(moduleCapabilities).where(names.length ? and(eq(moduleCapabilities.module, plugin), notInArray(moduleCapabilities.capability, names)) : eq(moduleCapabilities.module, plugin))
  for (const item of consent.capabilities) {
    const skipped: CapabilitySkipReason | null = item.skipped ?? (item.need === 'optional' && !on.has(item.name) ? 'admin' : null)
    const values = { state: skipped ? 'skipped' : 'active', reason: skipped, params: resolved[item.name]?.params ?? {}, agreedBy, agreedAt: new Date() }
    await tx.insert(moduleCapabilities).values({ module: plugin, capability: item.name, ...values })
      .onConflictDoUpdate({ target: [moduleCapabilities.module, moduleCapabilities.capability], set: values })
  }
}

/** The optional capabilities an admin switched on for a module, from its recorded states. */
export async function optionalOn(db: DbOrTx, plugin: string): Promise<Set<CapabilityName>> {
  const rows = await db.select().from(moduleCapabilities).where(and(eq(moduleCapabilities.module, plugin), eq(moduleCapabilities.state, 'active')))
  return new Set(rows.map(row => row.capability as CapabilityName))
}

/** A module's declaration on this instance and its trust: what its states are worked out from. */
interface Declared {
  trust: ModuleTrustLevel
  resolved: ResolvedCapabilities
}

/**
 * The declaration of a trusted module loaded at start, worked out once per loaded module (a restart loads new ones).
 * A server package's manifest declares what was signed: the loader refuses a package whose module.mjs needs more.
 */
const loadedDeclarations = new WeakMap<ShadeModule, ResolvedCapabilities>()
function loadedDeclaration(loaded: ShadeModule): ResolvedCapabilities {
  let resolved = loadedDeclarations.get(loaded)
  if (!resolved) {
    resolved = loaded.capabilities ? resolveCapabilities(loaded) : derivedCapabilities(loaded)
    loadedDeclarations.set(loaded, resolved)
  }
  return resolved
}

/**
 * A module's declaration as this instance knows it, or null for a module it doesn't know:
 * - an untrusted module: its sandbox package's (`sandboxCapabilitiesOf`);
 * - a server package: its signed declaration (`packageCapabilities`); only that part of the stored package is read;
 * - a development folder: its manifest's declaration, or what its parts need when it declares none.
 * What the Modules page and its switches show: the run-time checks judge a trusted module loaded at start by the
 * declaration of the version that runs instead (`readRunState`), not by an update stored since and waiting for a restart.
 */
async function declaredOf(db: DbOrTx, plugin: string): Promise<Declared | null> {
  const [untrusted] = await db.select({ manifest: untrustedModules.manifest }).from(untrustedModules).where(eq(untrustedModules.name, plugin))
  if (untrusted) {
    try {
      return { trust: 'untrusted', resolved: sandboxCapabilitiesOf(untrusted.manifest) }
    } catch {
      // A stored declaration this SHADE cannot read gives it nothing.
      return { trust: 'untrusted', resolved: {} }
    }
  }
  const loaded = installedModules().find(candidate => candidate.name === plugin && !candidate.sandbox)
  const [stored] = await db.select({ capabilities: sql<unknown>`${modulePackages.package} -> 'capabilities'` }).from(modulePackages).where(eq(modulePackages.name, plugin))
  if (stored) return { trust: 'trusted', resolved: packageCapabilities({ capabilities: stored.capabilities }) }
  if (!loaded) return null
  return { trust: 'trusted', resolved: loadedDeclaration(loaded) }
}

/**
 * One capability's state: active, or skipped and why. What a module may not have (its trust, this SHADE) is skipped
 * with that reason, even when required (a package stored before the rule); an optional one is active only while an
 * admin has it on.
 */
function stateOf(name: CapabilityName, entry: ResolvedCapability, trust: ModuleTrustLevel, row: Pick<CapabilityRow, 'state'> | undefined, env: CapabilityEnvironment): { state: 'active' | 'skipped', reason: CapabilitySkipReason | null, needsSetup: boolean } {
  const verdict = judgeCapability(name, entry, trust, env)
  if (verdict.state !== 'active') return { state: 'skipped', reason: verdict.reason, needsSetup: needsSetup(name, env) }
  if (entry.need === 'optional' && row?.state !== 'active') return { state: 'skipped', reason: 'admin', needsSetup: false }
  return { state: 'active', reason: null, needsSetup: false }
}

/** Whether a capability is skipped only because its settings are not set up on this instance (accounts' accounts off). */
const needsSetup = (name: CapabilityName, env: CapabilityEnvironment) => name === 'accounts' && env.accountsOn === false

/**
 * This instance as the capabilities see it at run time: provider settings (module platform design §3.4) read from
 * the services, so `accounts` is set up only while accounts' accounts (`accounts`) are on.
 */
async function instanceCapabilityEnvironment(db: DbOrTx): Promise<CapabilityEnvironment> {
  return { ...DEFAULT_CAPABILITY_ENVIRONMENT, accountsOn: (await providerStatus(db, 'accounts')).ready }
}

/** A module's capabilities with their states, for the Modules page. Permission: `packages.read`. NOT_FOUND for an unknown module. */
export async function capabilityStates(ctx: ServiceContext, plugin: string, given?: CapabilityEnvironment): Promise<ModuleCapabilitiesView> {
  assertCan(ctx.actor, 'packages.read')
  const declared = await declaredOf(db(ctx), plugin)
  if (!declared) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  const env = given ?? await instanceCapabilityEnvironment(db(ctx))
  const rows = new Map((await db(ctx).select().from(moduleCapabilities).where(eq(moduleCapabilities.module, plugin))).map(row => [row.capability, row]))
  const capabilities: ModuleCapabilityView[] = []
  for (const name of capabilityNames()) {
    const entry = declared.resolved[name]
    if (!entry) continue
    const row = rows.get(name)
    capabilities.push({ name, need: entry.need, ...stateOf(name, entry, declared.trust, row, env), lines: entry.lines, words: capabilityWords(name, entry.params), data: dataOf(entry), agreedAt: row?.agreedAt.toISOString() ?? null })
  }
  return { plugin, trust: declared.trust, capabilities }
}

/**
 * Switches an optional capability on or off (decision 0011 point 12). Permission: `packages.manage`. NOT_FOUND for an
 * unknown module or a capability it doesn't declare; VALIDATION for a required one (it can't be switched), and for one
 * its trust or this SHADE doesn't allow (it can't be switched on). Switching on asks nothing more: the declaration
 * is the one the admin agreed to at install, and an update that widens it asks again there. Audit
 * `packages.capability`.
 */
export async function setOptionalCapability(ctx: ServiceContext, plugin: string, capability: string, input: SetOptionalCapabilityInput, given?: CapabilityEnvironment): Promise<ModuleCapabilityView> {
  assertCan(ctx.actor, 'packages.manage')
  const { on } = parseInput(SetOptionalCapabilityInput, input)
  const name = CapabilityNameSchema.safeParse(capability)
  if (!name.success) throw notFound({ key: 'packages.errors.capabilityNotFound' }, 'Capability not found')
  const view = await inTransaction(ctx, async (inTx): Promise<ModuleCapabilityView> => {
    const tx = db(inTx)
    // One change at a time, as installs and switches (`shade:plugins`).
    await advisoryLock(tx, 'packages')
    const declared = await declaredOf(tx, plugin)
    const entry = declared?.resolved[name.data]
    const env = given ?? await instanceCapabilityEnvironment(tx)
    if (!declared || !entry) throw notFound({ key: 'packages.errors.capabilityNotFound' }, 'Capability not found')
    if (entry.need !== 'optional') throw validation({ key: 'packages.errors.capabilityRequired', params: { capability: name.data } }, `The ${name.data} capability is required: it is on while the plugin is installed`)
    const verdict = judgeCapability(name.data, entry, declared.trust, env, plugin)
    if (on && verdict.state !== 'active') throw validation(verdict.sentences.join('; '))
    const values = { state: on ? 'active' : 'skipped', reason: on ? null : 'admin', params: entry.params, agreedBy: teamMemberIdOf(ctx), agreedAt: new Date() }
    await tx.insert(moduleCapabilities).values({ module: plugin, capability: name.data, ...values })
      .onConflictDoUpdate({ target: [moduleCapabilities.module, moduleCapabilities.capability], set: values })
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.capability',
      targetType: 'package',
      targetId: plugin,
      summary: `${on ? 'Switched on' : 'Switched off'} the ${name.data} capability of the ${plugin} plugin`,
      meta: { capability: name.data, on, params: entry.params }
    })
    return { name: name.data, need: entry.need, state: on ? 'active' : 'skipped', reason: on ? null : 'admin', needsSetup: false, lines: entry.lines, words: capabilityWords(name.data, entry.params), data: dataOf(entry), agreedAt: values.agreedAt.toISOString() }
  })
  forgetCapabilityStates(ctx)
  // What runs on a capability follows it in every container (module platform design §4.4: the `packages` message).
  announce(ctx, 'packages', 'capability')
  return view
}

/** Why a capability is missing, in the refusal's words: "not declared", "skipped: needs a trusted module"… */
const REASON_WORDS: Record<CapabilitySkipReason, string> = {
  admin: 'skipped: switched off by an admin',
  trust: 'skipped: its trust does not allow it',
  unavailable: 'skipped: this SHADE does not offer it yet',
  invalid: 'skipped: its parameters are not allowed for this plugin'
}

/**
 * What the run-time checks know of one module (decision 0019 point 8.3): its declaration as it runs (`declaredOf`'s
 * `running`), the state of each capability it has a row for, and an admin's limit on its calls out. Read in one
 * statement, and kept for the request or job step it is read in (`stepCache`); the module manager's writes forget it
 * there (`forgetCapabilityStates`), and another request reads it again.
 */
interface RunState {
  declared: Declared | null
  states: Readonly<Record<string, string>>
  adminCallsPerMinute: number | null
}

const runStates = stepCache<RunState>()

/** `RunState` in one statement: the stored declaration only when no trusted module of that name was loaded at start. */
async function readRunState(db: DbOrTx, plugin: string): Promise<RunState> {
  const loaded = installedModules().find(candidate => candidate.name === plugin && !candidate.sandbox)
  const [row] = await db.execute<{ untrusted: UntrustedManifest | null, stored: { capabilities: unknown } | null, states: Record<string, string> | null, calls: number | null }>(sql`select
    (select ${untrustedModules.manifest} from ${untrustedModules} where ${untrustedModules.name} = ${plugin}) as untrusted,
    ${loaded ? sql`null` : sql`(select jsonb_build_object('capabilities', ${modulePackages.package} -> 'capabilities') from ${modulePackages} where ${modulePackages.name} = ${plugin})`} as stored,
    (select json_object_agg(${moduleCapabilities.capability}, ${moduleCapabilities.state}) from ${moduleCapabilities} where ${moduleCapabilities.module} = ${plugin}) as states,
    (select ${moduleOutboundLimits.callsPerMinute} from ${moduleOutboundLimits} where ${moduleOutboundLimits.module} = ${plugin}) as calls`)
  return { declared: runningDeclaration(row?.untrusted ?? null, row?.stored ?? null, loaded), states: row?.states ?? {}, adminCallsPerMinute: row?.calls ?? null }
}

/**
 * The declaration as it runs, from what `readRunState` read: an untrusted module's sandbox package, a trusted module
 * loaded at start as it runs, else its stored package's (`declaredOf`).
 */
function runningDeclaration(untrusted: UntrustedManifest | null, stored: { capabilities: unknown } | null, loaded: ShadeModule | undefined): Declared | null {
  if (untrusted !== null) {
    try {
      return { trust: 'untrusted', resolved: sandboxCapabilitiesOf(untrusted) }
    } catch {
      // A stored declaration this SHADE cannot read gives it nothing.
      return { trust: 'untrusted', resolved: {} }
    }
  }
  if (loaded) return { trust: 'trusted', resolved: loadedDeclaration(loaded) }
  if (stored !== null) return { trust: 'trusted', resolved: packageCapabilities(stored) }
  return null
}

/** The module's `RunState` for `ctx`'s request or step: read once there, every time without one. */
const runStateOf = (ctx: { db: DbOrTx }, plugin: string): Promise<RunState> => runStates.read(ctx, plugin, () => readRunState(db(ctx), plugin))

/**
 * Forgets what `ctx`'s request or step read of the modules' capabilities: after a write of the module manager (an
 * install, an approval, a removal, an optional capability switched, an outbound limit), so the same request reads it
 * again.
 */
export function forgetCapabilityStates(ctx: object): void {
  runStates.forget(ctx)
}

/**
 * The capability's state for a module: its declared entry while it is active, or why it doesn't have it. A capability
 * a module does not declare is missing too. The instance's environment decides only `accounts` (`judgeCapability`), so
 * only that one reads whether accounts are on.
 */
async function capabilityOf(db: DbOrTx, state: RunState, capability: CapabilityName): Promise<{ entry: ResolvedCapability, why: null } | { entry: null, why: string }> {
  const { declared } = state
  const entry = declared?.resolved[capability]
  if (!declared || !entry) return { entry: null, why: 'not declared' }
  // Only `accounts` depends on the instance (whether accounts are on); no other definition reads the environment, which
  // `capability-reads.test.ts` pins, so the others skip that read.
  const env = capability === 'accounts' ? await instanceCapabilityEnvironment(db) : DEFAULT_CAPABILITY_ENVIRONMENT
  const row = state.states[capability]
  const verdict = stateOf(capability, entry, declared.trust, row === undefined ? undefined : { state: row }, env)
  if (verdict.state === 'active') return { entry, why: null }
  return { entry: null, why: verdict.needsSetup ? 'skipped: accounts are off' : REASON_WORDS[verdict.reason!] }
}

/** The calls a minute to each host a module declared in its `network` capability (decision 0011 point 13), or null. */
export async function declaredCallsPerMinute(db: DbOrTx, plugin: string): Promise<number | null> {
  return callsOf((await readRunState(db, plugin)).declared)
}

const callsOf = (declared: Declared | null): number | null => {
  const calls = declared?.resolved.network?.params.callsPerMinute
  return typeof calls === 'number' ? calls : null
}

/**
 * A module's calls a minute as it declared them and as an admin limited them, read with its capabilities: once in
 * `ctx`'s request or step (`outboundLimitIn`).
 */
export async function outboundCallsOf(ctx: { db: DbOrTx }, plugin: string): Promise<{ declared: number | null, admin: number | null }> {
  const state = await runStateOf(ctx, plugin)
  return { declared: callsOf(state.declared), admin: state.adminCallsPerMinute }
}

/** Why a module doesn't have a capability, or null when it has it (`capabilityOf`). */
async function missingReason(db: DbOrTx, plugin: string, capability: CapabilityName): Promise<string | null> {
  return (await capabilityOf(db, await readRunState(db, plugin), capability)).why
}

/** The refusal (decision 0011 point 18): FORBIDDEN, naming the module, so it is counted for the module and never for an account. */
const refusal = (plugin: string, capability: CapabilityName, why: string) =>
  permissionRefused(`capability.${capability}`, `The ${plugin} plugin does not have the ${capability} capability (${why})`, { plugin, reason: why })

/** True when the module core made `ctx` for has `capability` active; true for core's own contexts (no module). */
export async function hasCapability(ctx: ServiceContext, capability: CapabilityName): Promise<boolean> {
  const plugin = moduleOfContext(ctx)
  return !plugin || (await capabilityOf(db(ctx), await runStateOf(ctx, plugin), capability)).why === null
}

/**
 * Refuses (FORBIDDEN) unless the module core made `ctx` for (`moduleOfContext`, never `ctx.plugin`) has `capability`
 * active: "The readme-cards module does not have the process capability (skipped: its trust does not allow it)". The
 * refusal names the module, so the API's error handler and `recordError` count it in `module_refusals` (decision 0011
 * point 18). Giving the parameters the module declared for the capability (normalised, as resolved), or null
 * for core's own contexts: the kernel's run-time check (`requireCapability`), so a provider below the module manager
 * reads its quotas from what the admin agreed to (kv's `maxKeys` and `maxValueBytes`).
 */
export async function activeCapabilityParams(ctx: ServiceContext, capability: CapabilityName): Promise<Record<string, unknown> | null> {
  const plugin = moduleOfContext(ctx)
  if (!plugin) return null
  const found = await capabilityOf(db(ctx), await runStateOf(ctx, plugin), capability)
  if (found.why !== null) throw refusal(plugin, capability, found.why)
  return found.entry.params
}

/**
 * The bridge's check before an untrusted module's call (as `need()` in `sandboxCall` was): FORBIDDEN unless the module
 * has `capability` active. The bridge answers the sandbox, not the API's error handler, so the refusal is counted for
 * the module here. Takes a context (its database and, when it has one, its counters port), so the refusal is also
 * audited once an hour.
 */
export async function needCapability(ctx: DataContext & { counters?: Counters }, plugin: string, capability: CapabilityName): Promise<void> {
  const why = await missingReason(db(ctx), plugin, capability)
  if (!why) return
  await recordPermissionRefusal(ctx, { kind: 'package', plugin, action: `capability.${capability}`, reason: why })
  throw refusal(plugin, capability, why)
}

/** Whether a module has `capability` active, without refusing (the dispatcher's 404 for skipped routes, the gate's hosts). */
export async function capabilityActive(ctx: DataContext, plugin: string, capability: CapabilityName): Promise<boolean> {
  return (await missingReason(db(ctx), plugin, capability)) === null
}

/** A module's resolved declaration and trust as this instance knows it (for the bridge's hosts), or null. */
export async function declaredCapabilities(ctx: DataContext, plugin: string): Promise<Declared | null> {
  return declaredOf(db(ctx), plugin)
}

// The providers behind a capability (email, payments, kv) sit below the module manager: they ask the kernel, which asks
// here.
setCapabilityCheck(activeCapabilityParams)
