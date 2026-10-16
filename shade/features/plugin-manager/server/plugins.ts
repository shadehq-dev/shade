import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { tables, type DbOrTx } from '../../../platform/db'
import { conflict, fromZodError, notFound, parseInput, unauthorized } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { catalogPlugins } from '../../../platform/plugins/loader'
import type { ShadePlugin } from '../../../platform/plugins/define'
import { setOwnSite, setPluginSwitch } from '../../../platform/plugins/switch'
import { openSealed } from '../../../platform/vault'
import { readSiteSettings } from '../../settings/server/settings'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { buildEntrySchema, getCollection, type CollectionConfig } from '../../entries/shared'
import { resolveModel } from '../../entries/server/model'
import type { FieldDescriptor } from '../../entries/shared/fields'
import { SetPluginEnabledInput, UpdatePluginSettingsInput, type PluginInfo } from '../shared/plugins'
import type { UploadedPluginInfo } from '../shared/uploads'
import { turnOffPlugin } from './turn-off'
import { isEmailConfigured } from '../../email/server/email'
import { deliverMissedPaymentStatuses, isPaymentsConfigured } from '../../payments/server/payments'

/*
 * Switching plugins on and off, and their settings (decision 0011). Every plugin of the catalog is loaded at
 * start; the `plugins` table says which are on, and the plugin switch (platform/plugins/switch.ts) enforces it.
 */

type PluginRow = typeof tables.plugins.$inferSelect

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)

function pluginNamed(name: string): ShadePlugin {
  const plugin = catalogPlugins().find(candidate => candidate.name === name)
  if (!plugin) throw notFound('Plugin not found')
  return plugin
}

async function rows(db: DbOrTx): Promise<Map<string, PluginRow>> {
  return new Map((await db.select().from(tables.plugins)).map(row => [row.name, row]))
}

/** Reads which plugins are on and sets the plugin switch. At start, after each change, and periodically. */
export async function refreshPluginSwitch(db: DbOrTx): Promise<void> {
  const enabled = [...(await rows(db)).values()].filter(row => row.enabled).map(row => row.name)
  setPluginSwitch(catalogPlugins().map(plugin => plugin.name), enabled)
  // Whether the instance has its own website switches the site-only features the same way (decision 0042).
  setOwnSite((await readSiteSettings(db)).ownSite)
}

/** What the admin switches on and off: the plugins that are on, and whether there is an own website. Any signed-in user. */
export async function getSwitches(ctx: ServiceContext): Promise<{ plugins: string[], ownSite: boolean }> {
  return { plugins: await listEnabledPlugins(ctx), ownSite: (await readSiteSettings(ctx.db)).ownSite }
}

const secretNames = (plugin: ShadePlugin) => new Set(plugin.settings?.secrets ?? [])

const settingsSchema = (fields: readonly FieldDescriptor[], mode: 'draft' | 'publish' | 'patch') =>
  buildEntrySchema({ slug: 'plugin-settings', labels: { singular: 'Settings', plural: 'Settings' }, fields } as unknown as CollectionConfig, mode)

/** The settings as the plugin's fields see them, with set secrets as a placeholder (to check completeness). */
function completeness(plugin: ShadePlugin, row: PluginRow | undefined) {
  const fields = plugin.settings?.fields ?? []
  const values: Record<string, unknown> = { ...row?.settings }
  for (const name of secretNames(plugin)) values[name] = row?.secrets[name] ? 'secret' : null
  return settingsSchema(fields, 'publish').safeParse(values)
}

/** Foundation services that are set up (decision 0012); a plugin needing another one needs setup. */
async function readyServices(db: DbOrTx): Promise<Set<string>> {
  const [email, payments] = await Promise.all([isEmailConfigured(db), isPaymentsConfigured(db)])
  return new Set([...email ? ['email'] : [], ...payments ? ['payments'] : []])
}

const missingServices = (plugin: ShadePlugin, ready: ReadonlySet<string>) => (plugin.services ?? []).filter(service => !ready.has(service))

function needsSetup(plugin: ShadePlugin, row: PluginRow | undefined, ready: ReadonlySet<string>): boolean {
  return (!!plugin.settings && !completeness(plugin, row).success) || missingServices(plugin, ready).length > 0
}

function infoOf(plugin: ShadePlugin, all: Map<string, PluginRow>, data: boolean, ready: ReadonlySet<string>): PluginInfo {
  const row = all.get(plugin.name)
  const secrets = secretNames(plugin)
  return {
    name: plugin.name,
    version: plugin.version,
    description: plugin.description,
    enabled: row?.enabled ?? false,
    holdsData: data,
    needsSetup: needsSetup(plugin, row, ready),
    missingServices: missingServices(plugin, ready),
    requires: [...plugin.requires ?? []],
    requiredBy: catalogPlugins().filter(other => other.requires?.includes(plugin.name) && all.get(other.name)?.enabled).map(other => other.name),
    settings: plugin.settings
      ? {
          fields: plugin.settings.fields,
          values: Object.fromEntries(Object.entries(row?.settings ?? {}).filter(([name]) => !secrets.has(name))),
          secrets: Object.fromEntries([...secrets].map(name => [name, !!row?.secrets[name]]))
        }
      : null,
    uploaded: plugin.sandbox
      ? { author: plugin.sandbox.author, capabilities: [...plugin.sandbox.capabilities] as UploadedPluginInfo['capabilities'], hosts: [...plugin.sandbox.hosts], installedAt: plugin.sandbox.installedAt, stoppedReason: plugin.sandbox.stoppedReason ?? null, signedBy: plugin.sandbox.signedBy ?? null }
      : null
  }
}

/** Every plugin of the catalog with its state. Permission: `plugins.read`. */
export async function listPlugins(ctx: ServiceContext): Promise<PluginInfo[]> {
  assertCan(ctx.actor, 'plugins.read')
  const all = await rows(ctx.db)
  const ready = await readyServices(ctx.db)
  return Promise.all(catalogPlugins().map(async plugin => infoOf(plugin, all, await holdsData(ctx.db, plugin), ready)))
}

/** Names of the plugins that are on, for the admin's plugin switch. Any signed-in user. */
export async function listEnabledPlugins(ctx: ServiceContext): Promise<string[]> {
  if (!ctx.actor) throw unauthorized()
  return [...(await rows(ctx.db)).values()].filter(row => row.enabled && catalogPlugins().some(plugin => plugin.name === row.name)).map(row => row.name)
}

/**
 * Switches a plugin on or off.
 * - Permission: `plugins.manage`. NOT_FOUND for names outside the catalog.
 * - On: CONFLICT while it needs setup, or while a plugin it requires is off.
 * - Off goes through the guided turn-off (`turnOffPlugin`, blocks kept and hidden): it refuses when the plugin
 *   holds data, which needs the typed confirmation.
 */
export async function setPluginEnabled(ctx: ServiceContext, name: string, input: z.input<typeof SetPluginEnabledInput>): Promise<PluginInfo> {
  assertCan(ctx.actor, 'plugins.manage')
  const { enabled } = parseInput(SetPluginEnabledInput, input)
  const plugin = pluginNamed(name)
  // Switching an uploaded plugin on again clears why the sandbox stopped it (decision 0040).
  if (enabled) {
    await switchPlugin(ctx, name, true, undefined, async (tx) => {
      await tx.update(tables.uploadedPlugins).set({ stoppedReason: null }).where(and(eq(tables.uploadedPlugins.name, name), isNotNull(tables.uploadedPlugins.stoppedReason)))
    })
  } else await turnOffPlugin(ctx, name, { blocks: 'hide' })
  return infoOf(plugin, await rows(ctx.db), await holdsData(ctx.db, plugin), await readyServices(ctx.db))
}

/**
 * Switches a plugin, after the caller checked permissions (and, for off, the turn-off steps).
 * - On: CONFLICT while it needs setup, or while a plugin it requires is off.
 * - Off: CONFLICT while a plugin that is on requires it.
 * - Audit `plugins.enable` / `plugins.disable` (with `meta`); `alsoInTransaction` runs in the same transaction
 *   (the turn-off's redirects). Switching on removes the redirects its switch-off made, audited, in the same
 *   transaction too. Then the switch is refreshed, `onEnable`/`onDisable` run, and the site rebuilds when the plugin
 *   shows anything there (blocks, collections, visitor routes).
 */
export async function switchPlugin(
  ctx: ServiceContext,
  name: string,
  enabled: boolean,
  meta?: Record<string, unknown>,
  alsoInTransaction?: (tx: DbOrTx) => Promise<void>
): Promise<void> {
  assertCan(ctx.actor, 'plugins.manage')
  const plugin = pluginNamed(name)
  const changed = await ctx.db.transaction(async (tx) => {
    // One switch at a time, so two admins cannot switch a plugin and its requirement off together.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('shade:plugins'))`)
    const all = await rows(tx)
    const row = all.get(name)
    if ((row?.enabled ?? false) === enabled) return false
    if (enabled) {
      const ready = await readyServices(tx)
      const services = missingServices(plugin, ready)
      if (services.length) throw conflict(`"${name}" needs ${services.join(', ')} to be set up first`)
      if (needsSetup(plugin, row, ready)) throw conflict(`"${name}" needs setup first: fill in its required settings`)
      const missing = (plugin.requires ?? []).filter(required => !all.get(required)?.enabled)
      if (missing.length) throw conflict(`"${name}" needs ${missing.map(required => `"${required}"`).join(', ')} to be on first`)
    } else {
      const dependents = catalogPlugins().filter(other => other.requires?.includes(name) && all.get(other.name)?.enabled)
      if (dependents.length) throw conflict(`${dependents.map(other => `"${other.name}"`).join(', ')} need "${name}": switch them off first`)
    }
    await tx.insert(tables.plugins).values({ name, enabled, updatedBy: userIdOf(ctx) })
      .onConflictDoUpdate({ target: tables.plugins.name, set: { enabled, updatedBy: userIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: enabled ? 'plugins.enable' : 'plugins.disable',
      targetType: 'plugin',
      targetId: name,
      summary: `Switched the ${name} plugin ${enabled ? 'on' : 'off'}`,
      ...(meta ? { meta } : {})
    })
    if (enabled) {
      // Its item pages are back: the redirects made when it was switched off go (decision 0011).
      const removed = await tx.delete(tables.redirects)
        .where(and(eq(tables.redirects.source, 'plugin'), eq(tables.redirects.note, pluginRedirectNote(name))))
        .returning({ id: tables.redirects.id, fromPath: tables.redirects.fromPath })
      // Redirects that pointed at those item pages before (re-pointed to keep the set chain-free) point there again.
      const restored = removed.length
        ? await tx.update(tables.redirects).set({ toPath: sql`${tables.redirects.repointedFrom}`, repointedFrom: null })
            .where(inArray(tables.redirects.repointedFrom, removed.map(row => row.fromPath)))
            .returning({ id: tables.redirects.id })
        : []
      if (removed.length) await recordAudit(tx, ctx, { action: 'redirects.manage', targetType: 'redirect', summary: `Removed ${removed.length} redirect(s) of the ${name} plugin's item pages`, meta: { plugin: name, redirectIds: removed.map(row => row.id), restoredIds: restored.map(row => row.id) } })
    }
    await alsoInTransaction?.(tx)
    return true
  })

  if (changed) {
    await refreshPluginSwitch(ctx.db)
    try {
      await (enabled ? plugin.onEnable : plugin.onDisable)?.(ctx)
    } catch (error) {
      console.error(`[plugins] ${name} ${enabled ? 'onEnable' : 'onDisable'} failed`, error)
    }
    // Payments that changed while it was off: the provider does not repeat its webhooks.
    if (enabled) await deliverMissedPaymentStatuses(ctx, name)
    const onSite = !!plugin.blocks?.definitions.length || !!plugin.collections?.length || (plugin.server?.routes ?? []).some(route => route.auth === 'public')
    if (onSite) ctx.deploy.request(`Plugin ${name} switched ${enabled ? 'on' : 'off'}`, ctx.actor.id)
  }
}

/** The note on redirects a plugin's switch-off made (its item pages), so switching it on removes exactly those. */
export const pluginRedirectNote = (name: string) => `Plugin ${name} is off`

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
 */
export async function updatePluginSettings(ctx: ServiceContext, name: string, input: z.input<typeof UpdatePluginSettingsInput>): Promise<PluginInfo> {
  assertCan(ctx.actor, 'plugins.manage')
  const { values } = parseInput(UpdatePluginSettingsInput, input)
  const plugin = pluginNamed(name)
  if (!plugin.settings) throw conflict(`"${name}" has no settings`)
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

  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('shade:plugins'))`)
    const [row] = await tx.select().from(tables.plugins).where(eq(tables.plugins.name, name))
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
    if (!changed.length) return

    const next = { name, enabled: row?.enabled ?? false, settings: nextSettings, secrets: nextSecrets } as PluginRow
    if (next.enabled) {
      const check = completeness(plugin, next)
      if (!check.success) throw fromZodError(check.error, `"${name}" is on, so its required settings cannot be empty`)
    }
    await tx.insert(tables.plugins).values({ name, settings: nextSettings, secrets: nextSecrets, updatedBy: userIdOf(ctx) })
      .onConflictDoUpdate({ target: tables.plugins.name, set: { settings: nextSettings, secrets: nextSecrets, updatedBy: userIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: 'plugins.settings',
      targetType: 'plugin',
      targetId: name,
      summary: `Changed the settings of the ${name} plugin`,
      meta: { settings: changed }
    })
  })
  return infoOf(plugin, await rows(ctx.db), await holdsData(ctx.db, plugin), await readyServices(ctx.db))
}

/**
 * A plugin's settings with secrets decrypted, for the plugin's own server code and the route dispatcher
 * (webhook signing secrets). No permission check: never return this to a client.
 */
export async function getPluginSettings(ctx: Pick<ServiceContext, 'db' | 'vault'>, name: string): Promise<Record<string, unknown>> {
  const plugin = pluginNamed(name)
  const [row] = await ctx.db.select().from(tables.plugins).where(eq(tables.plugins.name, name))
  const values: Record<string, unknown> = { ...row?.settings }
  for (const key of secretNames(plugin)) {
    values[key] = openSealed(ctx.vault, row?.secrets[key])
  }
  return values
}
