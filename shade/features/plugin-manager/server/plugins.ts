import { advisoryLock } from '../../../kernel/db/index.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db, own } from './data.ts'
import * as z from 'zod'
import { forPlugin, inTransaction, pluginOfContext, withDb, type ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'
import { assertUnchangedSince, conflict, forbidden, fromZodError, notFound, parseInput } from '../../../kernel/errors.ts'
import { assertCan, assertSignedIn } from '../../../kernel/permissions.ts'
import { capabilityRefusal, settingsOfCapabilities } from '../../../kernel/plugins/capabilities/index.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { pluginsRequiring, requiredPlugins } from '../../../kernel/plugins/requires.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import type { PluginTrust } from '../../../kernel/plugins/trust.ts'
import { setCatalogSwitch } from '../../../kernel/plugins/switch.ts'
import { openSealed } from '../../../kernel/vault.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { getCollection } from '../../entries/shared/index.ts'
import { settingsSchema } from './settings-schema.ts'
import { resolveModel } from '../../entries/server/index.ts'
import { UpdatePluginSettingsInput, type PluginInfo } from '../shared/plugins.ts'
import type { UntrustedPluginInfo } from '../shared/untrusted.ts'
import { defineEvent, emitEvent, emitEvents, subscribe } from '../../events/server/index.ts'
import { followEveryAddress } from '../../paths/server/index.ts'
import { buildsHere } from '../../../kernel/rebuild-lease.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
import { readPluginsOnWith, readyProviders, withProviderLock } from '../../../kernel/providers/index.ts'
import { listOffModules } from '../../settings/server/index.ts'
import { plugins as pluginsTable } from './plugins.sql.ts'
import { pluginApprovals } from './approvals.sql.ts'
import { pluginPackages } from './packages.sql.ts'
import { teamMemberNames } from '../../team/server/index.ts'
import { pluginTrustView } from './trust-info.ts'
import { log } from '../../../kernel/log.ts'

/*
 * Switching plugins on and off, and their settings (decision 0011). Every plugin of the catalog is loaded at
 * start; the `plugins` table says which are on, and the plugin switch (kernel/plugins/switch.ts) enforces it.
 */

type PluginRow = typeof pluginsTable.$inferSelect

export function pluginNamed(name: string): ShadePlugin {
  const plugin = installedPlugins().find(candidate => candidate.name === name)
  if (!plugin) throw notFound({ key: 'pluginManager.errors.pluginNotFound' }, 'Plugin not found')
  return plugin
}

/** The item paths one `plugins.plugin.switched` carries: a plugin may have thousands, and an event is at most 64 KB. */
export const ITEM_PATHS_PER_EVENT = 300

declare module '../../events/shared' {
  interface EventPayloads {
    'plugins.plugin.switched': PluginSwitchedData
    /** The names of the settings that changed, never a value. */
    'plugins.plugin.settings-changed': { plugin: string, changed: string[] }
  }
}

/** A plugin switched on or off: switching off, where its item pages go meanwhile (or null) and their paths. */
export interface PluginSwitchedData {
  plugin: string
  enabled: boolean
  redirectItemsTo: string | null
  itemPaths: string[]
}

// A plugin was switched on or off (decisions 0011, 0012, 0014). Switching off: `redirectItemsTo` is where the admin chose
// to send its item pages while it is off (or null), `itemPaths` their paths, every language counted, in parts of
// `ITEM_PATHS_PER_EVENT`; the website plugin's redirects follow them, and remove them when it is switched on again.
defineEvent({
  name: 'plugins.plugin.switched',
  source: 'plugins',
  description: 'A plugin was switched on or off',
  data: z.strictObject({ plugin: z.string(), enabled: z.boolean(), redirectItemsTo: z.string().nullable(), itemPaths: z.array(z.string()).max(ITEM_PATHS_PER_EVENT) }),
  external: z.object({ plugin: z.string(), enabled: z.boolean() }),
  // Its own switch-off waited while it was off: a plugin never hears that.
  notHeardBy: (event) => {
    const switched = event.data as { plugin: string, enabled: boolean }
    return switched.enabled ? null : switched.plugin
  }
})
// A plugin's settings were saved: the names of those that changed, never a value (decision 0014).
defineEvent({
  name: 'plugins.plugin.settings-changed',
  source: 'plugins',
  description: 'A plugin\'s settings were saved',
  data: z.strictObject({ plugin: z.string(), changed: z.array(z.string()) }),
  external: true
})

async function rows(db: DbOrTx): Promise<Map<string, PluginRow>> {
  return new Map((await db.select().from(pluginsTable)).map(row => [row.name, row]))
}

/**
 * Reads which plugins are on and sets the plugin switch: at start, after each change, when another container announces
 * one (the `plugins` message) and at the 60-second safety re-read (decision 0007 point 3).
 */
// The provider registry asks Postgres which plugins are on (under its lock), not this container's switch: a plugin
// switched on elsewhere a moment ago still needs its providers (decision 0013).
readPluginsOnWith(own(async db => [...(await rows(db)).values()].filter(row => row.enabled).map(row => row.name)))

export async function refreshPluginSwitch(ctx: DataContext): Promise<void> {
  const enabled = [...(await rows(db(ctx))).values()].filter(row => row.enabled).map(row => row.name)
  setCatalogSwitch(installedPlugins().map(plugin => plugin.name), enabled)
}

// A plugin switched on or off brings its sources' addresses or takes them away: every address is followed again (the
// address list leaves a switched-off plugin's out at once; this brings a plugin's back once it is on). The switch is
// read first, since the worker that delivers this may not have heard of the change yet. On the worker that builds, like
// the path moves (`kernel/rebuild-lease.ts`).
subscribe('plugins.plugin.switched', 'plugins.addresses', async (ctx) => {
  await refreshPluginSwitch(ctx)
  await followEveryAddress(ctx)
}, { claimsHere: ctx => buildsHere(ctx.rebuild) })

/**
 * What the admin switches on and off: the installed plugins and the ones that are on, and the switchable modules
 * that are off (decision 0003 point 20.5), so their screens are hidden. Any signed-in user.
 */
export async function getSwitches(ctx: ServiceContext): Promise<{ known: string[], plugins: string[], offModules: string[] }> {
  // Every installed plugin, whatever kind (a server package, a development folder, a sandbox package): the admin's switch
  // knows them all, so a plugin that is off is off there too (cleanup step 6).
  return { known: installedPlugins().map(plugin => plugin.name), plugins: await listEnabledPlugins(ctx), offModules: await listOffModules(ctx) }
}

const secretNames = (plugin: ShadePlugin) => new Set(plugin.settings?.secrets ?? [])

/** The settings as the plugin's fields see them, with set secrets as a placeholder (to check completeness). */
function completeness(plugin: ShadePlugin, row: PluginRow | undefined) {
  const fields = plugin.settings?.fields ?? []
  const values: Record<string, unknown> = { ...row?.settings }
  for (const name of secretNames(plugin)) values[name] = row?.secrets[name] ? 'secret' : null
  return settingsSchema(fields, 'publish').safeParse(values)
}

// A plugin whose capabilities need settings that are not set up needs setup (provider settings, decision
// 0011 point 11; the provider registry, `readyProviders`): email and accounts' accounts for its required capabilities.
const missingCapabilities = (plugin: ShadePlugin, ready: ReadonlySet<string>) => settingsOfCapabilities(plugin.capabilities).filter(name => !ready.has(name))

function needsSetup(plugin: ShadePlugin, row: PluginRow | undefined, ready: ReadonlySet<string>): boolean {
  return (!!plugin.settings && !completeness(plugin, row).success) || missingCapabilities(plugin, ready).length > 0
}

function infoOf(plugin: ShadePlugin, all: Map<string, PluginRow>, data: boolean, ready: ReadonlySet<string>, trust: Readonly<Record<string, PluginTrust>>, approvers: ReadonlyMap<string, string> = new Map()): PluginInfo {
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
    requires: Object.keys(requiredPlugins(plugin)),
    requiredBy: pluginsRequiring(installedPlugins(), plugin.name).filter(other => all.get(other)?.enabled),
    builtOnBy: pluginsRequiring(installedPlugins(), plugin.name),
    settings: plugin.settings
      ? {
          fields: plugin.settings.fields,
          // What applies, as the plugin reads it: a setting never saved shows its default, not an empty field.
          values: Object.fromEntries(Object.entries(withDefaults(plugin, row?.settings ?? {})).filter(([name]) => !secrets.has(name))),
          secrets: Object.fromEntries([...secrets].map(name => [name, !!row?.secrets[name]])),
          updatedAt: row ? row.updatedAt.toISOString() : null
        }
      : null,
    trust: pluginTrustView(plugin, trust, approvers),
    untrusted: plugin.sandbox
      ? { author: plugin.sandbox.author, capabilities: [...plugin.sandbox.capabilities] as UntrustedPluginInfo['capabilities'], hosts: [...plugin.sandbox.hosts], installedAt: plugin.sandbox.installedAt, stoppedReason: plugin.sandbox.stoppedReason ?? null, signedBy: plugin.sandbox.signedBy ?? null }
      : null
  }
}

/**
 * Every plugin of the catalog with its state. `trust`: what the API worked out at start for its trusted plugins (name →
 * `trustOf`'s answer), for their badges; an untrusted plugin's comes from its sandbox package. Permission:
 * `plugins.read`.
 */
export async function listPlugins(ctx: ServiceContext, trust: Readonly<Record<string, PluginTrust>> = {}): Promise<PluginInfo[]> {
  assertCan(ctx.actor, 'plugins.read')
  const all = await rows(db(ctx))
  const ready = await readyProviders(db(ctx))
  // An approved plugin's badge names who approved it (decision 0011 point 6): their name, never their id.
  const approverIds = [...new Set(Object.values(trust).flatMap(known => known.level === 'trusted' && known.by === 'approval' && known.approvedBy ? [known.approvedBy] : []))]
  const approvers = await teamMemberNames(ctx, approverIds)
  return Promise.all(installedPlugins().map(async plugin => infoOf(plugin, all, await holdsData(db(ctx), plugin), ready, trust, approvers)))
}

/** Names of the plugins that are on, for the admin's plugin switch. Any signed-in user. */
export async function listEnabledPlugins(ctx: ServiceContext): Promise<string[]> {
  assertSignedIn(ctx.actor)
  const all = await rows(db(ctx))
  // A plugin counts as off while a plugin it requires is off (decision 0012), as the server's switch has it.
  const on = (name: string, seen: ReadonlySet<string> = new Set()): boolean => {
    const plugin = installedPlugins().find(candidate => candidate.name === name)
    if (!plugin || !all.get(name)?.enabled || seen.has(name)) return false
    return Object.keys(requiredPlugins(plugin)).every(required => on(required, new Set([...seen, name])))
  }
  return [...all.values()].filter(row => on(row.name)).map(row => row.name)
}

/** A plugin as the Plugins screen shows it. NOT_FOUND for names outside the catalog. */
export async function pluginInfo(db: DbOrTx, name: string): Promise<PluginInfo> {
  const plugin = pluginNamed(name)
  return infoOf(plugin, await rows(db), await holdsData(db, plugin), await readyProviders(db), {})
}

/**
 * Switches a plugin, after the caller checked permissions (and, for off, the turn-off steps).
 * - On: CONFLICT while it needs setup, or while a plugin it requires is off.
 * - Off: CONFLICT while a plugin that is on requires it.
 * - Audit `plugins.enable` / `plugins.disable` (with `meta`); `alsoInTransaction` runs in the same transaction.
 * - Then the switch is refreshed, `onEnable`/`onDisable` run, the other plugins hear it (`plugins.plugin.switched`, with the
 *   turn-off's `redirectItemsTo` and item page paths: the website plugin's redirects follow it, decision 0012), and the
 *   site rebuilds when the plugin shows anything there (a head part, collections, user routes).
 */
export async function switchPlugin(
  ctx: ServiceContext,
  name: string,
  enabled: boolean,
  meta?: Record<string, unknown>,
  alsoInTransaction?: (tx: DbOrTx) => Promise<void>,
  turnOff: { redirectItemsTo: string | null, itemPaths: string[] } = { redirectItemsTo: null, itemPaths: [] }
): Promise<void> {
  assertCan(ctx.actor, 'plugins.manage')
  const plugin = pluginNamed(name)
  const changed = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // One switch at a time, so two admins cannot switch a plugin and its requirement off together; and none while a
    // provider it may need is switched or set up (the provider lock, decision 0013), always taken in this order.
    await advisoryLock(tx, 'plugins')
    await withProviderLock(tx)
    const all = await rows(tx)
    const row = all.get(name)
    if ((row?.enabled ?? false) === enabled) return false
    if (enabled) {
      const ready = await readyProviders(tx)
      const notSetUp = missingCapabilities(plugin, ready)
      // Accounts' accounts are the accounts capability's setting (plugin platform design §3.4): said in its own sentence.
      if (notSetUp.includes('accounts')) throw conflict(capabilityRefusal(name, 'accounts', 'not-set-up'))
      if (notSetUp.length) throw conflict({ key: 'pluginManager.errors.needsSetUp', params: { plugin: name, services: notSetUp.join(', ') } }, `"${name}" needs ${notSetUp.join(', ')} to be set up first`)
      if (needsSetup(plugin, row, ready)) throw conflict({ key: 'pluginManager.errors.needsSettings', params: { plugin: name } }, `"${name}" needs setup first: fill in its required settings`)
      const missing = Object.keys(requiredPlugins(plugin)).filter(required => !all.get(required)?.enabled)
      if (missing.length) throw conflict({ key: 'pluginManager.errors.needsPlugins', params: { plugin: name, plugins: missing.map(required => `"${required}"`).join(', ') } }, `"${name}" needs ${missing.map(required => `"${required}"`).join(', ')} to be on first`)
      // A package whose approval was revoked (decision 0011 point 6) stays off: its code is loaded until the restart.
      const [revoked] = await tx.select({ at: pluginApprovals.revokedAt }).from(pluginPackages)
        .innerJoin(pluginApprovals, eq(pluginApprovals.id, pluginPackages.approvalId))
        .where(and(eq(pluginPackages.name, name), isNotNull(pluginApprovals.revokedAt)))
      if (revoked) throw conflict({ key: 'pluginManager.errors.approvalRevoked', params: { plugin: name } }, `"${name}" can't be switched on: its approval was revoked. An admin approves it again first`)
    } else {
      const dependents = enabledDependents(name, all)
      if (dependents.length) throw conflict({ key: 'pluginManager.errors.neededBy', params: { plugins: dependents.map(other => `"${other}"`).join(', '), plugin: name } }, `${dependents.map(other => `"${other}"`).join(', ')} need "${name}": switch them off first`)
    }
    await tx.insert(pluginsTable).values({ name, enabled, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: pluginsTable.name, set: { enabled, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(withDb(ctx, tx), ctx, {
      action: enabled ? 'plugins.enable' : 'plugins.disable',
      targetType: 'plugin',
      targetId: name,
      summary: `Switched the ${name} plugin ${enabled ? 'on' : 'off'}`,
      ...(meta ? { meta } : {})
    })
    await alsoInTransaction?.(tx)
    // The other plugins hear it (decision 0012): its item pages are gone or back. A switch-off's paths in parts, each
    // event under 64 KB (decision 0014).
    const paths = enabled ? [] : turnOff.itemPaths
    const parts: string[][] = []
    for (let at = 0; at === 0 || at < paths.length; at += ITEM_PATHS_PER_EVENT) parts.push(paths.slice(at, at + ITEM_PATHS_PER_EVENT))
    await emitEvents(withDb(ctx, tx), parts.map(itemPaths => ({ name: 'plugins.plugin.switched', subject: { type: 'plugin', id: name }, data: { plugin: name, enabled, redirectItemsTo: enabled ? null : turnOff.redirectItemsTo, itemPaths } })))
    return true
  })

  if (changed) {
    await refreshPluginSwitch(ctx)
    // Every other container re-reads the switch and brings its sandbox in line (decision 0007 point 3).
    announce(ctx, 'plugins', enabled ? 'enabled' : 'disabled')
    try {
      await (enabled ? plugin.onEnable : plugin.onDisable)?.(forPlugin(ctx, name))
    } catch (error) {
      log.error(`${name} ${enabled ? 'onEnable' : 'onDisable'} failed`, { error })
    }
    const onSite = !!plugin.collections?.length || (plugin.server?.routes ?? []).some(route => route.auth === 'public')
    if (onSite) ctx.rebuild.request(`Plugin ${name} switched ${enabled ? 'on' : 'off'}`, ctx.actor.id)
  }
}

/**
 * The plugins that are on and build on `name` (`requires`, decision 0012): while there is one, `name` can't be switched
 * off, uninstalled or removed. `rows` is the `plugins` table by name.
 */
export function enabledDependents(name: string, rows: ReadonlyMap<string, { enabled: boolean }>): string[] {
  return pluginsRequiring(installedPlugins(), name).filter(other => rows.get(other)?.enabled)
}

/** True when the plugin's tables or collections hold rows ("Off, data kept"; uninstall would delete them). */
async function holdsData(db: DbOrTx, plugin: ShadePlugin): Promise<boolean> {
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
 * Saves a plugin's settings.
 * - Permission: `plugins.manage`. NOT_FOUND; CONFLICT for a plugin without settings.
 * - Values are checked against the plugin's fields (drafts may be incomplete). A plugin that is on must stay
 *   complete: VALIDATION when a required setting would become empty.
 * - Secrets (`settings.secrets`): a string replaces the stored value (sealed with `ctx.vault`), `null` clears it,
 *   leaving it out keeps it. Audit `plugins.settings` names the changed settings, never their values.
 * - CONFLICT (`common.errors.changedMeanwhile`) when `baseUpdatedAt` is sent and the row was saved since: the form
 *   sends every value, and would put back what someone else changed meanwhile.
 * - With it, the event `plugins.plugin.settings-changed` tells the plugins that hear it which settings changed.
 */
export async function updatePluginSettings(ctx: ServiceContext, name: string, input: z.input<typeof UpdatePluginSettingsInput>): Promise<PluginInfo> {
  assertCan(ctx.actor, 'plugins.manage')
  const { values, baseUpdatedAt } = parseInput(UpdatePluginSettingsInput, input)
  const plugin = pluginNamed(name)
  if (!plugin.settings) throw conflict({ key: 'pluginManager.errors.noSettings', params: { plugin: name } }, `"${name}" has no settings`)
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
    await advisoryLock(tx, 'plugins')
    const [row] = await tx.select().from(pluginsTable).where(eq(pluginsTable.name, name))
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

    const next = { name, enabled: row?.enabled ?? false, settings: nextSettings, secrets: nextSecrets } as PluginRow
    if (next.enabled) {
      const check = completeness(plugin, next)
      if (!check.success) throw fromZodError(check.error, `"${name}" is on, so its required settings cannot be empty`)
    }
    await tx.insert(pluginsTable).values({ name, settings: nextSettings, secrets: nextSecrets, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: pluginsTable.name, set: { settings: nextSettings, secrets: nextSecrets, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'plugins.settings',
      targetType: 'plugin',
      targetId: name,
      summary: `Changed the settings of the ${name} plugin`,
      meta: { settings: changed }
    })
    // The plugins hear which settings changed (a plugin follows its own: planned reminders move with their hours).
    await emitEvent(withDb(ctx, tx), 'plugins.plugin.settings-changed', { type: 'plugin', id: name }, { plugin: name, changed })
    return changed
  })
  // A plugin's settings may hold an address the admin frames (the website plugin's Preview address, `adminFrames`):
  // every container reads the framed origins again (decision 0007 point 3).
  if (saved) {
    announce(ctx, 'site', 'plugin-settings')
  }
  return infoOf(plugin, await rows(db(ctx)), await holdsData(db(ctx), plugin), await readyProviders(db(ctx)), {})
}

/**
 * A plugin's settings with secrets decrypted, for the plugin's own server code (the plugin SDK's
 * `getPluginSettings`). No permission check: never return this to a client.
 * - Only on a context core made for that plugin (`forPlugin`, `asPlugin`; `pluginOfContext`, decision 0011):
 *   any other context is FORBIDDEN, so plugin code can't name another plugin through a copied context
 *   (`{ ...ctx, plugin }`), leave the name out (`{ ...ctx, plugin: undefined }`) or build one (`{ db, vault }`).
 *   Plugin tests make such a context with `pluginContext` from `@shadestack/plugin-sdk/testing`.
 */
export async function getPluginSettings<V extends Record<string, unknown> = Record<string, unknown>>(ctx: Pick<ServiceContext, 'db' | 'vault' | 'plugin'>, name: string): Promise<V> {
  const caller = pluginOfContext(ctx)
  if (caller !== name) throw forbidden(caller ? `The ${caller} plugin may read only its own settings` : 'Only the plugin itself may read its settings')
  return withDefaults(pluginNamed(name), await readPluginSettings(ctx, name)) as V
}

/**
 * The settings as the plugin's fields define them (the review's plugins 4): a stored value that still fits its field
 * as it is, checked and normalised (an address list trimmed and lowercased); a missing one, or one that no longer fits
 * (a field whose kind changed), the field's `defaultValue`, else its empty value. Secrets stay as stored.
 */
function withDefaults(plugin: ShadePlugin, values: Record<string, unknown>): Record<string, unknown> {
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
 * Any plugin's settings with secrets decrypted, for core's own code (the route dispatcher's webhook signing secrets).
 * Not in the plugin SDK: plugin code reads its settings with `getPluginSettings`. No permission check: never return
 * this to a client.
 */
export async function readPluginSettings(ctx: { db: DbOrTx, vault?: ServiceContext['vault'] }, name: string): Promise<Record<string, unknown>> {
  const plugin = pluginNamed(name)
  const [row] = await db(ctx).select().from(pluginsTable).where(eq(pluginsTable.name, name))
  const values: Record<string, unknown> = { ...row?.settings }
  for (const key of secretNames(plugin)) {
    values[key] = openSealed(ctx.vault, row?.secrets[key])
  }
  return values
}
