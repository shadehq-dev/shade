import { advisoryLock } from '../../../kernel/db/index.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { and, eq, notInArray, sql } from 'drizzle-orm'
import { pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { notFound, parseInput, permissionRefused, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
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
} from '../../../kernel/plugins/capabilities/index.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import type { PluginTrustLevel } from '../../../kernel/plugins/trust.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { recordPermissionRefusal } from '../../errors/server/index.ts'
import { providerStatus } from '../../providers/server/index.ts'
import {
  CapabilityNameSchema,
  isCapabilityData,
  SetOptionalCapabilityInput,
  type AcceptedCapabilities,
  type CapabilityConsent,
  type CapabilityConsentItem,
  type PluginCapabilitiesView,
  type PluginCapabilityView
} from '../shared/capabilities.ts'
import { packageCapabilities } from '../shared/packages.ts'
import { pluginCapabilities } from './capabilities.sql.ts'
import { pluginPackages } from './packages.sql.ts'
import { sandboxCapabilitiesOf } from './sandbox-capabilities.ts'
import { untrustedPlugins } from './untrusted.sql.ts'

/*
 * Each plugin's capabilities on this instance (decision 0008): the consent generated from the declaration, their
 * states (`plugin_capabilities`, recorded when an admin agrees), the optional switch on the Plugins page, and the
 * refusal of what a plugin doesn't have at run time (`requireCapability` for trusted plugins' providers,
 * `needCapability` on the sandbox's bridge).
 */

type CapabilityRow = typeof pluginCapabilities.$inferSelect

/** What a capability keeps (decision 0018), from its parameters, or null. */
const dataOf = (entry: ResolvedCapability): CapabilityConsentItem['data'] => (isCapabilityData(entry.params.data) ? entry.params.data : null)

/**
 * The consent's view model (plugin platform design §3.4), for both kinds of plugin: each capability with its lines,
 * what is new since the installed version (`installed`; null for a new install, where everything asks), what asks
 * again (`asksForMore`), why it is refused or skipped before asking, and whether an optional one is on (`on`: what the
 * admin chose for the installed version; a new one starts off).
 */
export function capabilityConsent(input: {
  plugin: string
  version: string
  trust: PluginTrustLevel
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
 * Checks what an admin agreed to against the consent (decision 0008 point 2): VALIDATION unless it names every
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
    throw validation({ key: 'pluginManager.errors.agreeMay' }, 'Agree to what this plugin may do', [{ path: 'accepted', message: `Not agreed to: ${named.join('; ')}` }])
  }
  const on = new Set<CapabilityName>()
  for (const item of consent.capabilities) {
    if (item.need !== 'optional' || item.skipped || item.refusal) continue
    if (accepted[item.name] ? accepted[item.name]!.on : item.on && !item.asksAgain) on.add(item.name)
  }
  return on
}

/**
 * Records a plugin's capability states in its install's transaction (`plugin_capabilities`): each declared
 * capability active or skipped with the reason (`trust`, `unavailable`, `invalid`, or `admin` for an optional one left
 * off), with the parameters agreed to; those it no longer declares are forgotten.
 */
export async function recordCapabilityStates(tx: DbOrTx, ctx: ServiceContext, plugin: string, consent: CapabilityConsent, resolved: ResolvedCapabilities, on: ReadonlySet<CapabilityName>): Promise<void> {
  const names = consent.capabilities.map(item => item.name)
  await tx.delete(pluginCapabilities).where(names.length ? and(eq(pluginCapabilities.plugin, plugin), notInArray(pluginCapabilities.capability, names)) : eq(pluginCapabilities.plugin, plugin))
  for (const item of consent.capabilities) {
    const skipped: CapabilitySkipReason | null = item.skipped ?? (item.need === 'optional' && !on.has(item.name) ? 'admin' : null)
    const values = { state: skipped ? 'skipped' : 'active', reason: skipped, params: resolved[item.name]?.params ?? {}, agreedBy: teamMemberIdOf(ctx), agreedAt: new Date() }
    await tx.insert(pluginCapabilities).values({ plugin, capability: item.name, ...values })
      .onConflictDoUpdate({ target: [pluginCapabilities.plugin, pluginCapabilities.capability], set: values })
  }
}

/** The optional capabilities an admin switched on for a plugin, from its recorded states. */
export async function optionalOn(db: DbOrTx, plugin: string): Promise<Set<CapabilityName>> {
  const rows = await db.select().from(pluginCapabilities).where(and(eq(pluginCapabilities.plugin, plugin), eq(pluginCapabilities.state, 'active')))
  return new Set(rows.map(row => row.capability as CapabilityName))
}

/** A plugin's declaration on this instance and its trust: what its states are worked out from. */
interface Declared {
  trust: PluginTrustLevel
  resolved: ResolvedCapabilities
}

/**
 * The declaration of a trusted plugin loaded at start, worked out once per loaded plugin (a restart loads new ones).
 * A server package's manifest declares what was signed: the loader refuses a package whose plugin.mjs needs more.
 */
const loadedDeclarations = new WeakMap<ShadePlugin, ResolvedCapabilities>()
function loadedDeclaration(loaded: ShadePlugin): ResolvedCapabilities {
  let resolved = loadedDeclarations.get(loaded)
  if (!resolved) {
    resolved = loaded.capabilities ? resolveCapabilities(loaded) : derivedCapabilities(loaded)
    loadedDeclarations.set(loaded, resolved)
  }
  return resolved
}

/**
 * A plugin's declaration as this instance knows it, or null for a plugin it doesn't know:
 * - an untrusted plugin: its sandbox package's (`sandboxCapabilitiesOf`);
 * - a server package: its signed declaration (`packageCapabilities`); only that part of the stored package is read;
 * - a development folder: its manifest's declaration, or what its parts need when it declares none.
 * `running`: for the run-time checks, a trusted plugin loaded at start is judged by the declaration of the version that
 * runs, not by an update stored since and waiting for a restart (which is what the Plugins page and its switches show).
 */
async function declaredOf(db: DbOrTx, plugin: string, which: 'stored' | 'running' = 'stored'): Promise<Declared | null> {
  const [untrusted] = await db.select({ manifest: untrustedPlugins.manifest }).from(untrustedPlugins).where(eq(untrustedPlugins.name, plugin))
  if (untrusted) {
    try {
      return { trust: 'untrusted', resolved: sandboxCapabilitiesOf(untrusted.manifest) }
    } catch {
      // A stored declaration this SHADE cannot read gives it nothing.
      return { trust: 'untrusted', resolved: {} }
    }
  }
  const loaded = installedPlugins().find(candidate => candidate.name === plugin && !candidate.sandbox)
  if (loaded && which === 'running') return { trust: 'trusted', resolved: loadedDeclaration(loaded) }
  const [stored] = await db.select({ capabilities: sql<unknown>`${pluginPackages.package} -> 'capabilities'` }).from(pluginPackages).where(eq(pluginPackages.name, plugin))
  if (stored) return { trust: 'trusted', resolved: packageCapabilities({ capabilities: stored.capabilities }) }
  if (!loaded) return null
  return { trust: 'trusted', resolved: loadedDeclaration(loaded) }
}

/**
 * One capability's state: active, or skipped and why. What a plugin may not have (its trust, this SHADE) is skipped
 * with that reason, even when required (a package stored before the rule); an optional one is active only while an
 * admin has it on.
 */
function stateOf(name: CapabilityName, entry: ResolvedCapability, trust: PluginTrustLevel, row: CapabilityRow | undefined, env: CapabilityEnvironment): { state: 'active' | 'skipped', reason: CapabilitySkipReason | null, needsSetup: boolean } {
  const verdict = judgeCapability(name, entry, trust, env)
  if (verdict.state !== 'active') return { state: 'skipped', reason: verdict.reason, needsSetup: needsSetup(name, env) }
  if (entry.need === 'optional' && row?.state !== 'active') return { state: 'skipped', reason: 'admin', needsSetup: false }
  return { state: 'active', reason: null, needsSetup: false }
}

/** Whether a capability is skipped only because its settings are not set up on this instance (accounts' accounts off). */
const needsSetup = (name: CapabilityName, env: CapabilityEnvironment) => name === 'accounts' && env.accountsOn === false

/**
 * This instance as the capabilities see it at run time: provider settings (plugin platform design §3.4) read from
 * the services, so `accounts` is set up only while accounts' accounts (`accounts`) are on.
 */
export async function instanceCapabilityEnvironment(db: DbOrTx): Promise<CapabilityEnvironment> {
  return { ...DEFAULT_CAPABILITY_ENVIRONMENT, accountsOn: (await providerStatus(db, 'accounts')).ready }
}

/** A plugin's capabilities with their states, for the Plugins page. Permission: `plugins.read`. NOT_FOUND for an unknown plugin. */
export async function capabilityStates(ctx: ServiceContext, plugin: string, given?: CapabilityEnvironment): Promise<PluginCapabilitiesView> {
  assertCan(ctx.actor, 'plugins.read')
  const declared = await declaredOf(ctx.db, plugin)
  if (!declared) throw notFound({ key: 'pluginManager.errors.pluginNotFound' }, 'Plugin not found')
  const env = given ?? await instanceCapabilityEnvironment(ctx.db)
  const rows = new Map((await ctx.db.select().from(pluginCapabilities).where(eq(pluginCapabilities.plugin, plugin))).map(row => [row.capability, row]))
  const capabilities: PluginCapabilityView[] = []
  for (const name of capabilityNames()) {
    const entry = declared.resolved[name]
    if (!entry) continue
    const row = rows.get(name)
    capabilities.push({ name, need: entry.need, ...stateOf(name, entry, declared.trust, row, env), lines: entry.lines, words: capabilityWords(name, entry.params), data: dataOf(entry), agreedAt: row?.agreedAt.toISOString() ?? null })
  }
  return { plugin, trust: declared.trust, capabilities }
}

/**
 * Switches an optional capability on or off (decision 0008 point 2). Permission: `plugins.manage`. NOT_FOUND for an
 * unknown plugin or a capability it doesn't declare; VALIDATION for a required one (it can't be switched), and for one
 * its trust or this SHADE doesn't allow (it can't be switched on). Switching on asks nothing more: the declaration
 * is the one the admin agreed to at install, and an update that widens it asks again there. Audit
 * `plugins.capability`.
 */
export async function setOptionalCapability(ctx: ServiceContext, plugin: string, capability: string, input: SetOptionalCapabilityInput, given?: CapabilityEnvironment): Promise<PluginCapabilityView> {
  assertCan(ctx.actor, 'plugins.manage')
  const { on } = parseInput(SetOptionalCapabilityInput, input)
  const name = CapabilityNameSchema.safeParse(capability)
  if (!name.success) throw notFound({ key: 'pluginManager.errors.capabilityNotFound' }, 'Capability not found')
  const view = await ctx.db.transaction(async (tx): Promise<PluginCapabilityView> => {
    // One change at a time, as installs and switches (`shade:plugins`).
    await advisoryLock(tx, 'plugins')
    const declared = await declaredOf(tx, plugin)
    const entry = declared?.resolved[name.data]
    const env = given ?? await instanceCapabilityEnvironment(tx)
    if (!declared || !entry) throw notFound({ key: 'pluginManager.errors.capabilityNotFound' }, 'Capability not found')
    if (entry.need !== 'optional') throw validation({ key: 'pluginManager.errors.capabilityRequired', params: { capability: name.data } }, `The ${name.data} capability is required: it is on while the plugin is installed`)
    const verdict = judgeCapability(name.data, entry, declared.trust, env, plugin)
    if (on && verdict.state !== 'active') throw validation(verdict.sentences.join('; '))
    const values = { state: on ? 'active' : 'skipped', reason: on ? null : 'admin', params: entry.params, agreedBy: teamMemberIdOf(ctx), agreedAt: new Date() }
    await tx.insert(pluginCapabilities).values({ plugin, capability: name.data, ...values })
      .onConflictDoUpdate({ target: [pluginCapabilities.plugin, pluginCapabilities.capability], set: values })
    await recordAudit(tx, ctx, {
      action: 'plugins.capability',
      targetType: 'plugin',
      targetId: plugin,
      summary: `${on ? 'Switched on' : 'Switched off'} the ${name.data} capability of the ${plugin} plugin`,
      meta: { capability: name.data, on, params: entry.params }
    })
    return { name: name.data, need: entry.need, state: on ? 'active' : 'skipped', reason: on ? null : 'admin', needsSetup: false, lines: entry.lines, words: capabilityWords(name.data, entry.params), data: dataOf(entry), agreedAt: values.agreedAt.toISOString() }
  })
  // What runs on a capability follows it in every container (plugin platform design §4.4: the `plugins` message).
  announce(ctx, 'plugins', 'capability')
  return view
}

/** Why a capability is missing, in the refusal's words: "not declared", "skipped: needs a trusted plugin"… */
const REASON_WORDS: Record<CapabilitySkipReason, string> = {
  admin: 'skipped: switched off by an admin',
  trust: 'skipped: its trust does not allow it',
  unavailable: 'skipped: this SHADE does not offer it yet',
  invalid: 'skipped: its parameters are not allowed for this plugin'
}

/**
 * The capability's state for a plugin: its declared entry while it is active, or why it doesn't have it. A capability
 * a plugin does not declare is missing too.
 */
async function capabilityOf(db: DbOrTx, plugin: string, capability: CapabilityName): Promise<{ entry: ResolvedCapability, why: null } | { entry: null, why: string }> {
  const declared = await declaredOf(db, plugin, 'running')
  const entry = declared?.resolved[capability]
  if (!declared || !entry) return { entry: null, why: 'not declared' }
  const env = await instanceCapabilityEnvironment(db)
  const [row] = await db.select().from(pluginCapabilities).where(and(eq(pluginCapabilities.plugin, plugin), eq(pluginCapabilities.capability, capability)))
  const state = stateOf(capability, entry, declared.trust, row, env)
  if (state.state === 'active') return { entry, why: null }
  return { entry: null, why: state.needsSetup ? 'skipped: accounts are off' : REASON_WORDS[state.reason!] }
}

/** The calls a minute to each host a plugin declared in its `network` capability (decision 0008 point 3), or null. */
export async function declaredCallsPerMinute(db: DbOrTx, plugin: string): Promise<number | null> {
  const calls = (await declaredOf(db, plugin, 'running'))?.resolved.network?.params.callsPerMinute
  return typeof calls === 'number' ? calls : null
}

/** Why a plugin doesn't have a capability, or null when it has it (`capabilityOf`). */
async function missingReason(db: DbOrTx, plugin: string, capability: CapabilityName): Promise<string | null> {
  return (await capabilityOf(db, plugin, capability)).why
}

/** The refusal (decision 0008 point 8): FORBIDDEN, naming the plugin, so it is counted for the plugin and never for an account. */
const refusal = (plugin: string, capability: CapabilityName, why: string) =>
  permissionRefused(`capability.${capability}`, `The ${plugin} plugin does not have the ${capability} capability (${why})`, { plugin, reason: why })

/** True when the plugin core made `ctx` for has `capability` active; true for core's own contexts (no plugin). */
export async function hasCapability(ctx: ServiceContext, capability: CapabilityName): Promise<boolean> {
  const plugin = pluginOfContext(ctx)
  return !plugin || (await missingReason(ctx.db, plugin, capability)) === null
}

/**
 * Refuses (FORBIDDEN) unless the plugin core made `ctx` for (`pluginOfContext`, never `ctx.plugin`) has `capability`
 * active: "The readme-cards plugin does not have the process capability (skipped: its trust does not allow it)". The
 * refusal names the plugin, so the API's error handler and `recordError` count it in `plugin_refusals` (decision 0008
 * point 8). Giving the parameters the plugin declared for the capability (normalised, as resolved), or null
 * for core's own contexts: the kernel's run-time check (`requireCapability`), so a provider below the plugin manager
 * reads its quotas from what the admin agreed to (kv's `maxKeys` and `maxValueBytes`).
 */
export async function activeCapabilityParams(ctx: ServiceContext, capability: CapabilityName): Promise<Record<string, unknown> | null> {
  const plugin = pluginOfContext(ctx)
  if (!plugin) return null
  const found = await capabilityOf(ctx.db, plugin, capability)
  if (found.why !== null) throw refusal(plugin, capability, found.why)
  return found.entry.params
}

/**
 * The bridge's check before an untrusted plugin's call (as `need()` in `sandboxCall` was): FORBIDDEN unless the plugin
 * has `capability` active. The bridge answers the sandbox, not the API's error handler, so the refusal is counted for
 * the plugin here.
 */
export async function needCapability(db: DbOrTx, plugin: string, capability: CapabilityName): Promise<void> {
  const why = await missingReason(db, plugin, capability)
  if (!why) return
  await recordPermissionRefusal(db, { kind: 'plugin', plugin, action: `capability.${capability}`, reason: why })
  throw refusal(plugin, capability, why)
}

/** Whether a plugin has `capability` active, without refusing (the dispatcher's 404 for skipped routes, the gate's hosts). */
export async function capabilityActive(db: DbOrTx, plugin: string, capability: CapabilityName): Promise<boolean> {
  return (await missingReason(db, plugin, capability)) === null
}

/** A plugin's resolved declaration and trust as this instance knows it (for the bridge's hosts), or null. */
export async function declaredCapabilities(db: DbOrTx, plugin: string): Promise<Declared | null> {
  return declaredOf(db, plugin)
}

// The providers behind a capability (email, payments, kv) sit below the plugin manager: they ask the kernel, which asks
// here.
setCapabilityCheck(activeCapabilityParams)
