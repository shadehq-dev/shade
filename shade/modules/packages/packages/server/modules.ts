import { advisoryLock } from '../../../../kernel/db/index.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db, own } from './data.ts'
import * as z from 'zod'
import { forModule, inTransaction, moduleOfContext, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { assertUnchangedSince, conflict, forbidden, fromZodError, notFound, parseInput } from '../../../../kernel/errors.ts'
import { assertCan, assertSignedIn } from '../../../../kernel/permissions.ts'
import { capabilityRefusal, settingsOfCapabilities } from '../../../../kernel/modules/capabilities/index.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { modulesRequiring, requiredModules } from '../../../../kernel/modules/requires.ts'
import type { ShadeModule } from '../../../../kernel/modules/define.ts'
import type { ModuleTrust } from '../../../../kernel/modules/trust.ts'
import { setCatalogSwitch } from '../../../../kernel/modules/switch.ts'
import { openSealed } from '../../../../kernel/vault.ts'
import { getCollection } from '../../../content/entries/shared/index.ts'
import { settingsSchema } from './settings-schema.ts'
import { resolveModel } from '../../../content/entries/server/index.ts'
import { UpdateModuleSettingsInput, type InstalledModuleInfo } from '../shared/modules.ts'
import type { UntrustedModuleInfo } from '../shared/untrusted.ts'
import { defineEvent, emitEvent, emitEvents, recordAudit, subscribe } from '../../../../kernel/events/index.ts'
import { isSwitchableModule } from '../../../../kernel/module-switch.ts'
import { enableModuleSwitchInTransaction, moduleSwitchRow, refreshModuleSwitch } from '../../../../kernel/modules/module-switches.ts'
import { followEveryAddress } from '../../../content/paths/server/index.ts'
import { buildsHere } from '../../../../kernel/rebuild-lease.ts'
import { rebuildPortQuiet } from '../../../../kernel/service-ports.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
import { readModulesOnWith, readyProviders, withProviderLock } from '../../../../kernel/providers/index.ts'
import { listOffModules } from '../../../settings/settings/server/index.ts'
import { modules as modulesTable } from './modules.sql.ts'
import { moduleApprovals } from './approvals.sql.ts'
import { modulePackages } from './packages.sql.ts'
import { teamMemberNames } from '../../../team/team/server/index.ts'
import { moduleTrustView } from './trust-info.ts'
import { log } from '../../../../kernel/log.ts'

/*
 * Switching modules on and off, and their settings (decision 0011). Every module of the catalog is loaded at
 * start; the `plugins` table says which are on, and the module switch (kernel/modules/switch.ts) enforces it.
 */

type ModuleRow = typeof modulesTable.$inferSelect

export function moduleNamed(name: string): ShadeModule {
  const plugin = installedModules().find(candidate => candidate.name === name)
  if (!plugin) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  return plugin
}

/** The item paths one `packages.module.switched` carries: a module may have thousands, and an event is at most 64 KB. */
export const ITEM_PATHS_PER_EVENT = 300

declare module '../../../../kernel/events/shared' {
  interface EventPayloads {
    'packages.module.switched': ModuleSwitchedData
    /** The names of the settings that changed, never a value. */
    'packages.module.settings-changed': { plugin: string, changed: string[] }
  }
}

/** A module switched on or off: switching off, where its item pages go meanwhile (or null) and their paths. */
export interface ModuleSwitchedData {
  plugin: string
  enabled: boolean
  redirectItemsTo: string | null
  itemPaths: string[]
}

// A module was switched on or off (decisions 0011, 0012, 0014). Switching off: `redirectItemsTo` is where the admin chose
// to send its item pages while it is off (or null), `itemPaths` their paths, every language counted, in parts of
// `ITEM_PATHS_PER_EVENT`; the website module's redirects follow them, and remove them when it is switched on again.
defineEvent({
  name: 'packages.module.switched',
  source: 'packages',
  description: 'A plugin was switched on or off',
  data: z.strictObject({ plugin: z.string(), enabled: z.boolean(), redirectItemsTo: z.string().nullable(), itemPaths: z.array(z.string()).max(ITEM_PATHS_PER_EVENT) }),
  external: z.object({ plugin: z.string(), enabled: z.boolean() }),
  // Its own switch-off waited while it was off: a module never hears that.
  notHeardBy: (event) => {
    const switched = event.data as { plugin: string, enabled: boolean }
    return switched.enabled ? null : switched.plugin
  },
  // Audited by the bus when emitted (decision 0019 point 9, RS4c), once for the whole batch of parts: the switch's own entry.
  audit: {
    action: data => `packages.${(data as { enabled: boolean }).enabled ? 'enable' : 'disable'}`,
    summary: (data) => {
      const { plugin, enabled } = data as { plugin: string, enabled: boolean }
      return `Switched the ${plugin} plugin ${enabled ? 'on' : 'off'}`
    }
  }
})
// A module's settings were saved: the names of those that changed, never a value (decision 0014).
defineEvent({
  name: 'packages.module.settings-changed',
  source: 'packages',
  description: 'A plugin\'s settings were saved',
  data: z.strictObject({ plugin: z.string(), changed: z.array(z.string()) }),
  external: true,
  // Audited by the bus when emitted (decision 0019 point 9, RS4c): the settings change's own entry.
  audit: {
    action: 'packages.settings',
    summary: data => `Changed the settings of the ${(data as { plugin: string }).plugin} plugin`
  }
})

async function rows(db: DbOrTx): Promise<Map<string, ModuleRow>> {
  return new Map((await db.select().from(modulesTable)).map(row => [row.name, row]))
}

/**
 * Reads which modules are on and sets the module switch: at start, after each change, when another container announces
 * one (the `packages` message) and at the 60-second safety re-read (decision 0007 point 3).
 */
// The provider registry asks Postgres which modules are on (under its lock), not this container's switch: a module
// switched on elsewhere a moment ago still needs its providers (decision 0013).
readModulesOnWith(own(async db => [...(await rows(db)).values()].filter(row => row.enabled).map(row => row.name)))

export async function refreshInstalledModuleSwitch(ctx: DataContext): Promise<void> {
  const enabled = [...(await rows(db(ctx))).values()].filter(row => row.enabled).map(row => row.name)
  setCatalogSwitch(installedModules().map(plugin => plugin.name), enabled)
}

// A module switched on or off brings its sources' addresses or takes them away: every address is followed again (the
// address list leaves a switched-off module's out at once; this brings a module's back once it is on). The switch is
// read first, since the worker that delivers this may not have heard of the change yet. On the worker that builds, like
// the path moves (`kernel/rebuild-lease.ts`).
subscribe('packages.module.switched', 'packages.addresses', async (ctx) => {
  await refreshInstalledModuleSwitch(ctx)
  await followEveryAddress(ctx)
}, { claimsHere: ctx => buildsHere(rebuildPortQuiet(ctx)) })

/**
 * What the admin switches on and off: the installed modules and the ones that are on, and the switchable modules
 * that are off (decision 0003 point 20.5), so their screens are hidden. Any signed-in user.
 */
export async function getSwitches(ctx: ServiceContext): Promise<{ known: string[], plugins: string[], offModules: string[] }> {
  // Every installed module, whatever kind (a server package, a development folder, a sandbox package): the admin's switch
  // knows them all, so a module that is off is off there too (cleanup step 6).
  return { known: installedModules().map(plugin => plugin.name), plugins: await listEnabledModules(ctx), offModules: await listOffModules(ctx) }
}

const secretNames = (plugin: ShadeModule) => new Set(plugin.settings?.secrets ?? [])

/** The settings as the module's fields see them, with set secrets as a placeholder (to check completeness). */
function completeness(plugin: ShadeModule, row: ModuleRow | undefined) {
  const fields = plugin.settings?.fields ?? []
  const values: Record<string, unknown> = { ...row?.settings }
  for (const name of secretNames(plugin)) values[name] = row?.secrets[name] ? 'secret' : null
  return settingsSchema(fields, 'publish').safeParse(values)
}

// A module whose capabilities need settings that are not set up needs setup (provider settings, decision
// 0011 point 11; the provider registry, `readyProviders`): email and accounts' accounts for its required capabilities.
const missingCapabilities = (plugin: ShadeModule, ready: ReadonlySet<string>) => settingsOfCapabilities(plugin.capabilities).filter(name => !ready.has(name))

function needsSetup(plugin: ShadeModule, row: ModuleRow | undefined, ready: ReadonlySet<string>): boolean {
  return (!!plugin.settings && !completeness(plugin, row).success) || missingCapabilities(plugin, ready).length > 0
}

function infoOf(plugin: ShadeModule, all: Map<string, ModuleRow>, data: boolean, ready: ReadonlySet<string>, trust: Readonly<Record<string, ModuleTrust>>, approvers: ReadonlyMap<string, string> = new Map()): InstalledModuleInfo {
  const row = all.get(plugin.name)
  const secrets = secretNames(plugin)
  return {
    name: plugin.name,
    version: plugin.version,
    description: plugin.description,
    enabled: row?.enabled ?? false,
    holdsData: data,
    needsSetup: needsSetup(plugin, row, ready),
    missingCapabilities: missingCapabilities(plugin, ready),
    requires: Object.keys(requiredModules(plugin)),
    requiredBy: modulesRequiring(installedModules(), plugin.name).filter(other => all.get(other)?.enabled),
    builtOnBy: modulesRequiring(installedModules(), plugin.name),
    settings: plugin.settings
      ? {
          fields: plugin.settings.fields,
          // What applies, as the module reads it: a setting never saved shows its default, not an empty field.
          values: Object.fromEntries(Object.entries(withDefaults(plugin, row?.settings ?? {})).filter(([name]) => !secrets.has(name))),
          secrets: Object.fromEntries([...secrets].map(name => [name, !!row?.secrets[name]])),
          updatedAt: row ? row.updatedAt.toISOString() : null
        }
      : null,
    trust: moduleTrustView(plugin, trust, approvers),
    untrusted: plugin.sandbox
      ? { author: plugin.sandbox.author, capabilities: [...plugin.sandbox.capabilities] as UntrustedModuleInfo['capabilities'], hosts: [...plugin.sandbox.hosts], installedAt: plugin.sandbox.installedAt, stoppedReason: plugin.sandbox.stoppedReason ?? null, signedBy: plugin.sandbox.signedBy ?? null }
      : null
  }
}

/**
 * Every module of the catalog with its state. `trust`: what the API worked out at start for its trusted modules (name →
 * `trustOf`'s answer), for their badges; an untrusted module's comes from its sandbox package. Permission:
 * `packages.read`.
 */
export async function listInstalledModules(ctx: ServiceContext, trust: Readonly<Record<string, ModuleTrust>> = {}): Promise<InstalledModuleInfo[]> {
  assertCan(ctx.actor, 'packages.read')
  const all = await rows(db(ctx))
  const ready = await readyProviders(db(ctx))
  // An approved module's badge names who approved it (decision 0011 point 6): their name, never their id.
  const approverIds = [...new Set(Object.values(trust).flatMap(known => known.level === 'trusted' && known.by === 'approval' && known.approvedBy ? [known.approvedBy] : []))]
  const approvers = await teamMemberNames(ctx, approverIds)
  return Promise.all(installedModules().map(async plugin => infoOf(plugin, all, await holdsData(db(ctx), plugin), ready, trust, approvers)))
}

/** Names of the modules that are on, for the admin's module switch. Any signed-in user. */
export async function listEnabledModules(ctx: ServiceContext): Promise<string[]> {
  assertSignedIn(ctx.actor)
  const all = await rows(db(ctx))
  // A module counts as off while a module it requires is off (decision 0012), as the server's switch has it.
  const on = (name: string, seen: ReadonlySet<string> = new Set()): boolean => {
    const plugin = installedModules().find(candidate => candidate.name === name)
    if (!plugin || !all.get(name)?.enabled || seen.has(name)) return false
    return Object.keys(requiredModules(plugin)).every(required => on(required, new Set([...seen, name])))
  }
  return [...all.values()].filter(row => on(row.name)).map(row => row.name)
}

/** A module as the Modules screen shows it. NOT_FOUND for names outside the catalog. */
export async function moduleInfo(db: DbOrTx, name: string): Promise<InstalledModuleInfo> {
  const plugin = moduleNamed(name)
  return infoOf(plugin, await rows(db), await holdsData(db, plugin), await readyProviders(db), {})
}

/**
 * Switches a module, after the caller checked permissions (and, for off, the turn-off steps).
 * - On: CONFLICT while it needs setup, or while a module it requires is off.
 * - Off: CONFLICT while a module that is on requires it.
 * - Audit `packages.enable` / `packages.disable` (with `meta`); `alsoInTransaction` runs in the same transaction.
 * - Then the switch is refreshed, `onEnable`/`onDisable` run, the other modules hear it (`packages.module.switched`, with the
 *   turn-off's `redirectItemsTo` and item page paths: the website module's redirects follow it, decision 0012), and the
 *   site rebuilds when the module shows anything there (a head part, collections, user routes).
 */
export async function switchInstalledModule(
  ctx: ServiceContext,
  name: string,
  enabled: boolean,
  meta?: Record<string, unknown>,
  alsoInTransaction?: (tx: DbOrTx) => Promise<void>,
  turnOff: { redirectItemsTo: string | null, itemPaths: string[] } = { redirectItemsTo: null, itemPaths: [] }
): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  const plugin = moduleNamed(name)
  const changed = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // One switch at a time, so two admins cannot switch a module and its requirement off together; and none while a
    // provider it may need is switched or set up (the provider lock, decision 0013), always taken in this order.
    await advisoryLock(tx, 'packages')
    await withProviderLock(tx)
    const all = await rows(tx)
    const row = all.get(name)
    if ((row?.enabled ?? false) === enabled) return false
    if (enabled) {
      const ready = await readyProviders(tx)
      const notSetUp = missingCapabilities(plugin, ready)
      // Accounts' accounts are the accounts capability's setting (module platform design §3.4): said in its own sentence.
      if (notSetUp.includes('accounts')) throw conflict(capabilityRefusal(name, 'accounts', 'not-set-up'))
      if (notSetUp.length) throw conflict({ key: 'packages.errors.needsSetUp', params: { plugin: name, services: notSetUp.join(', ') } }, `"${name}" needs ${notSetUp.join(', ')} to be set up first`)
      if (needsSetup(plugin, row, ready)) throw conflict({ key: 'packages.errors.needsSettings', params: { plugin: name } }, `"${name}" needs setup first: fill in its required settings`)
      // A required built-in module that is off is switched on with this one (the cascade, decision 0019 point 15.4);
      // a required installed module must be on first, as before.
      const required = Object.keys(requiredModules(plugin))
      const cascade: string[] = []
      for (const builtIn of required) {
        if (!isSwitchableModule(builtIn)) continue
        if (!(await moduleSwitchRow(tx, builtIn))?.enabled) cascade.push(builtIn)
      }
      const missing = required.filter(needed => !cascade.includes(needed) && !all.get(needed)?.enabled && !isSwitchableModule(needed))
      if (missing.length) throw conflict({ key: 'packages.errors.needsModules', params: { plugin: name, plugins: missing.map(required => `"${required}"`).join(', ') } }, `"${name}" needs ${missing.map(required => `"${required}"`).join(', ')} to be on first`)
      for (const builtIn of cascade) {
        await enableModuleSwitchInTransaction(tx, builtIn, teamMemberIdOf(ctx))
        await recordAudit(withDb(ctx, tx), ctx, {
          action: 'modules.enable',
          targetType: 'module',
          targetId: builtIn,
          summary: `Switched the ${builtIn} module on: the ${name} module requires it`,
          meta: { requiredBy: name }
        })
      }
      // A package whose approval was revoked (decision 0011 point 6) stays off: its code is loaded until the restart.
      const [revoked] = await tx.select({ at: moduleApprovals.revokedAt }).from(modulePackages)
        .innerJoin(moduleApprovals, eq(moduleApprovals.id, modulePackages.approvalId))
        .where(and(eq(modulePackages.name, name), isNotNull(moduleApprovals.revokedAt)))
      if (revoked) throw conflict({ key: 'packages.errors.approvalRevoked', params: { plugin: name } }, `"${name}" can't be switched on: its approval was revoked. An admin approves it again first`)
    } else {
      const dependents = enabledDependents(name, all)
      if (dependents.length) throw conflict({ key: 'packages.errors.neededBy', params: { plugins: dependents.map(other => `"${other}"`).join(', '), plugin: name } }, `${dependents.map(other => `"${other}"`).join(', ')} need "${name}": switch them off first`)
    }
    await tx.insert(modulesTable).values({ name, enabled, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: modulesTable.name, set: { enabled, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    // Audited by the `packages.module.switched` event's audit line, once per switch: `packages.enable`/`packages.disable`.
    await alsoInTransaction?.(tx)
    // The other modules hear it (decision 0012): its item pages are gone or back. A switch-off's paths in parts, each
    // event under 64 KB (decision 0014).
    const paths = enabled ? [] : turnOff.itemPaths
    const parts: string[][] = []
    for (let at = 0; at === 0 || at < paths.length; at += ITEM_PATHS_PER_EVENT) parts.push(paths.slice(at, at + ITEM_PATHS_PER_EVENT))
    await emitEvents(withDb(ctx, tx), parts.map(itemPaths => ({ name: 'packages.module.switched', subject: { type: 'package', id: name }, data: { plugin: name, enabled, redirectItemsTo: enabled ? null : turnOff.redirectItemsTo, itemPaths } })))
    return true
  })

  if (changed) {
    await refreshInstalledModuleSwitch(ctx)
    // The cascade may have switched a built-in module on: re-read that switch too, and the others hear both messages.
    await refreshModuleSwitch(db(ctx))
    // Every other container re-reads the switch and brings its sandbox in line (decision 0007 point 3).
    announce(ctx, 'packages', enabled ? 'enabled' : 'disabled')
    announce(ctx, 'modules', enabled ? 'enabled' : 'disabled')
    try {
      await (enabled ? plugin.onEnable : plugin.onDisable)?.(forModule(ctx, name))
    } catch (error) {
      log.error(`${name} ${enabled ? 'onEnable' : 'onDisable'} failed`, { error })
    }
    const onSite = !!plugin.collections?.length || (plugin.server?.routes ?? []).some(route => route.auth === 'public')
    if (onSite) rebuildPortQuiet(ctx).request(`Module ${name} switched ${enabled ? 'on' : 'off'}`, ctx.actor.id ?? null)
  }
}

/**
 * The modules that are on and build on `name` (`requires`, decision 0012): while there is one, `name` can't be switched
 * off, uninstalled or removed. `rows` is the `plugins` table by name.
 */
export function enabledDependents(name: string, rows: ReadonlyMap<string, { enabled: boolean }>): string[] {
  return modulesRequiring(installedModules(), name).filter(other => rows.get(other)?.enabled)
}

/** True when the module's tables or collections hold rows ("Off, data kept"; uninstall would delete them). */
async function holdsData(db: DbOrTx, plugin: ShadeModule): Promise<boolean> {
  for (const table of Object.values(plugin.db?.tables ?? {})) {
    if ((await db.select({ one: sql`1` }).from(table).limit(1)).length) return true
  }
  for (const collection of plugin.collections ?? []) {
    if (!getCollection(collection.slug)) continue
    const table = resolveModel(collection.slug).main.table
    if ((await db.select({ one: sql`1` }).from(table).limit(1)).length) return true
  }
  return false
}

/**
 * Saves a module's settings.
 * - Permission: `packages.manage`. NOT_FOUND; CONFLICT for a module without settings.
 * - Values are checked against the module's fields (drafts may be incomplete). A module that is on must stay
 *   complete: VALIDATION when a required setting would become empty.
 * - Secrets (`settings.secrets`): a string replaces the stored value (sealed with `ctx.vault`), `null` clears it,
 *   leaving it out keeps it. Audit `packages.settings` names the changed settings, never their values.
 * - CONFLICT (`common.errors.changedMeanwhile`) when `baseUpdatedAt` is sent and the row was saved since: the form
 *   sends every value, and would put back what someone else changed meanwhile.
 * - With it, the event `packages.module.settings-changed` tells the modules that hear it which settings changed.
 */
export async function updateModuleSettings(ctx: ServiceContext, name: string, input: z.input<typeof UpdateModuleSettingsInput>): Promise<InstalledModuleInfo> {
  assertCan(ctx.actor, 'packages.manage')
  const { values, baseUpdatedAt } = parseInput(UpdateModuleSettingsInput, input)
  const plugin = moduleNamed(name)
  if (!plugin.settings) throw conflict({ key: 'packages.errors.noSettings', params: { plugin: name } }, `"${name}" has no settings`)
  const secrets = secretNames(plugin)
  const fields = plugin.settings.fields

  const plain = Object.fromEntries(Object.entries(values).filter(([key]) => !secrets.has(key)))
  const parsed = settingsSchema(fields.filter(field => !secrets.has(field.name)), 'draft').safeParse(plain)
  if (!parsed.success) throw fromZodError(parsed.error)
  const secretFields = fields.filter(field => secrets.has(field.name))
  // `patch`: secrets left out stay as they are.
  const secretSchema = settingsSchema(secretFields, 'patch')
  const secretInput = Object.fromEntries(Object.entries(values).filter(([key, value]) => secrets.has(key) && value !== undefined))
  const checkedSecrets = (secretSchema as z.ZodType<Record<string, string | null>>).safeParse(secretInput)
  if (!checkedSecrets.success) throw fromZodError(checkedSecrets.error)

  const saved = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await advisoryLock(tx, 'packages')
    const [row] = await tx.select().from(modulesTable).where(eq(modulesTable.name, name))
    assertUnchangedSince(baseUpdatedAt, row?.updatedAt ?? null)
    const sealed = new Map(Object.entries(row?.secrets ?? {}))
    const changedSecrets: string[] = []
    for (const [key, value] of Object.entries(checkedSecrets.data)) {
      if (typeof value === 'string' && value.trim()) {
        if (!ctx.vault) throw new Error('Saving secret settings needs a vault in the ServiceContext')
        sealed.set(key, ctx.vault.seal(value.trim()))
        changedSecrets.push(key)
      } else if ((value === null || value === '') && sealed.delete(key)) {
        changedSecrets.push(key)
      }
    }
    const nextSecrets = Object.fromEntries(sealed)
    const nextSettings = parsed.data as Record<string, unknown>
    const changed = [
      ...fields.filter(field => !secrets.has(field.name) && JSON.stringify(nextSettings[field.name] ?? null) !== JSON.stringify(row?.settings[field.name] ?? null)).map(field => field.name),
      ...changedSecrets
    ]
    if (!changed.length) return null

    const next = { name, enabled: row?.enabled ?? false, settings: nextSettings, secrets: nextSecrets } as ModuleRow
    if (next.enabled) {
      const check = completeness(plugin, next)
      if (!check.success) throw fromZodError(check.error, `"${name}" is on, so its required settings cannot be empty`)
    }
    await tx.insert(modulesTable).values({ name, settings: nextSettings, secrets: nextSecrets, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: modulesTable.name, set: { settings: nextSettings, secrets: nextSecrets, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    // Audited by the `packages.module.settings-changed` event's audit line: `packages.settings`.
    // The modules hear which settings changed (a module follows its own: planned reminders move with their hours).
    await emitEvent(withDb(ctx, tx), 'packages.module.settings-changed', { type: 'package', id: name }, { plugin: name, changed })
    return changed
  })
  // A module's settings may hold an address the admin frames (the website module's Preview address, `adminFrames`):
  // every container reads the framed origins again (decision 0007 point 3).
  if (saved) {
    announce(ctx, 'site', 'module-settings')
  }
  return infoOf(plugin, await rows(db(ctx)), await holdsData(db(ctx), plugin), await readyProviders(db(ctx)), {})
}

/**
 * A module's settings with secrets decrypted, for the module's own server code (the module SDK's
 * `getModuleSettings`). No permission check: never return this to a client.
 * - Only on a context core made for that module (`forModule`, `asModule`; `moduleOfContext`, decision 0011):
 *   any other context is FORBIDDEN, so module code can't name another module through a copied context
 *   (`{ ...ctx, module }`), leave the name out (`{ ...ctx, module: undefined }`) or build one (`{ db, vault }`).
 *   Module tests make such a context with `moduleContext` from `@shadestack/module-sdk/testing`.
 */
export async function getModuleSettings<V extends Record<string, unknown> = Record<string, unknown>>(ctx: Pick<ServiceContext, 'db' | 'vault' | 'plugin'>, name: string): Promise<V> {
  const caller = moduleOfContext(ctx)
  if (caller !== name) throw forbidden(caller ? `The ${caller} plugin may read only its own settings` : 'Only the plugin itself may read its settings')
  return withDefaults(moduleNamed(name), await readModuleSettings(ctx, name)) as V
}

/**
 * The settings as the module's fields define them (the review's modules 4): a stored value that still fits its field
 * as it is, checked and normalised (an address list trimmed and lowercased); a missing one, or one that no longer fits
 * (a field whose kind changed), the field's `defaultValue`, else its empty value. Secrets stay as stored.
 */
function withDefaults(plugin: ShadeModule, values: Record<string, unknown>): Record<string, unknown> {
  const secrets = secretNames(plugin)
  const out: Record<string, unknown> = { ...values }
  for (const field of plugin.settings?.fields ?? []) {
    if (secrets.has(field.name)) continue
    const schema = settingsSchema([field], 'draft')
    const stored = schema.safeParse(field.name in values && values[field.name] !== null ? { [field.name]: values[field.name] } : {})
    out[field.name] = (stored.success ? stored.data : schema.parse({}))[field.name as never]
  }
  return out
}

/**
 * Any module's settings with secrets decrypted, for core's own code (the route dispatcher's webhook signing secrets).
 * Not in the module SDK: module code reads its settings with `getModuleSettings`. No permission check: never return
 * this to a client.
 */
export async function readModuleSettings(ctx: { db: DbOrTx, vault?: ServiceContext['vault'] }, name: string): Promise<Record<string, unknown>> {
  const plugin = moduleNamed(name)
  const [row] = await db(ctx).select().from(modulesTable).where(eq(modulesTable.name, name))
  const values: Record<string, unknown> = { ...row?.settings }
  for (const key of secretNames(plugin)) {
    values[key] = openSealed(ctx.vault, row?.secrets[key])
  }
  return values
}
