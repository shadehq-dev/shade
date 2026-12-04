import { advisoryLock } from '../../../kernel/db/index.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { and, count, desc, eq, getTableName, isNotNull, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { takeOAuthGrantsForUninstall } from './oauth.ts'
import { forPlugin, inTransaction, systemContext, type ServiceContext, withDb } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { fittingLanguage } from '../../../kernel/languages.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { pluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import type { PluginGuard, ShadePlugin } from '../../../kernel/plugins/define.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { recordAudit, recordAuditAlone } from '../../audit/server/index.ts'
import { getCollection } from '../../entries/shared/index.ts'
import { composeEmail, isEmailConfigured, languageGroups, sendEmail } from '../../email/server/index.ts'
import { uncheckedEntries, resolveModel } from '../../entries/server/index.ts'
import { SetPluginEnabledInput, UninstallPluginInput, TurnOffPluginInput, type PluginBackupSummary, type PluginImpact, type PluginInfo } from '../shared/plugins.ts'
import { enabledDependents, pluginInfo, pluginNamed, switchPlugin } from './plugins.ts'
import { languagesOf, publicAddresses } from '../../paths/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { activeAdmins } from '../../team/server/index.ts'
import { pluginOwnedRows, pluginSettingsWithoutSecrets } from './export-data.ts'
import { pluginBackups, plugins as pluginsTable } from './plugins.sql.ts'
import { untrustedPlugins } from './untrusted.sql.ts'
import { log } from '../../../kernel/log.ts'
import { db } from './data.ts'

/*
 * Turning a plugin off is a guided flow (decision 0011): the impact report, the plugin's guards, an optional export. Nothing is deleted, so nothing is typed. Uninstall is the only destructive step, and asks for the plugin's name typed:
 * it backs the data up (`plugin_backups`), then deletes it with the plugin's settings.
 */

async function tableCounts(db: DbOrTx, plugin: ShadePlugin): Promise<PluginImpact['data']> {
  const out: PluginImpact['data'] = []
  for (const table of Object.values(plugin.db?.tables ?? {})) {
    const [row] = await db.select({ value: count() }).from(table)
    out.push({ table: getTableName(table), rows: row?.value ?? 0 })
  }
  return out
}

async function itemCounts(db: DbOrTx, plugin: ShadePlugin): Promise<PluginImpact['items']> {
  const out: PluginImpact['items'] = []
  for (const collection of plugin.collections ?? []) {
    if (!getCollection(collection.slug)) continue
    const [row] = await db.select({ value: count() }).from(resolveModel(collection.slug).main.table)
    out.push({ collection: collection.slug, label: collection.labels.plural, count: row?.value ?? 0 })
  }
  return out
}

/** The public item pages (every language) of the plugin's collections: their paths. */
async function itemPagePaths(ctx: ServiceContext, plugin: ShadePlugin): Promise<string[]> {
  const ids = new Set<string>()
  for (const collection of plugin.collections ?? []) {
    if (!getCollection(collection.slug)?.itemPages) continue
    const main = resolveModel(collection.slug).main.table
    for (const row of await db(ctx).select({ id: sql<string>`id` }).from(main)) ids.add(String(row.id))
  }
  if (!ids.size) return []
  // Read as the system: the site's addresses are public, whoever asks.
  const addresses = await publicAddresses(systemContext(ctx, 'plugins.addresses', ctx.via), languagesOf(await readSiteSettings(ctx)))
  return addresses.filter(address => ids.has(address.id)).map(address => address.path)
}

async function guardsOf(ctx: ServiceContext, plugin: ShadePlugin): Promise<PluginGuard[]> {
  try {
    return await plugin.guards?.(forPlugin(ctx, plugin.name)) ?? []
  } catch (error) {
    // A guard that fails must not let the plugin be switched off unchecked.
    log.error(`${plugin.name} guards failed`, { error })
    return [{ level: 'block', message: `The ${plugin.name} plugin could not check its open business. Try again later.` }]
  }
}

/**
 * What switching a plugin off (or uninstalling it) affects. Permission: `plugins.manage`.
 * - Its collections' entries (their item pages disappear); plugins that are on and require it; rows in its tables;
 *   its guards.
 * - `holdsData`: something would be lost by an uninstall (which asks for the plugin's name; switching off never does).
 */
export async function getPluginImpact(ctx: ServiceContext, name: string): Promise<PluginImpact> {
  assertCan(ctx.actor, 'plugins.manage')
  const plugin = pluginNamed(name)
  const [rows, data, items, guards, itemPages] = await Promise.all([
    db(ctx).select().from(pluginsTable),
    tableCounts(db(ctx), plugin),
    itemCounts(db(ctx), plugin),
    guardsOf(ctx, plugin),
    itemPagePaths(ctx, plugin)
  ])
  const on = new Set(rows.filter(row => row.enabled).map(row => row.name))
  return {
    plugin: name,
    enabled: on.has(name),
    items,
    itemPages: itemPages.length,
    requiredBy: enabledDependents(name, new Map(rows.map(row => [row.name, row]))),
    data,
    guards,
    holdsData: data.some(table => table.rows > 0) || items.some(item => item.count > 0)
  }
}

/**
 * Switches a plugin off, the guided way.
 * - Permission: `plugins.manage`. CONFLICT when a guard blocks or a plugin that is on requires it.
 * - `redirectItemsTo`: every public item page of its collections should redirect there (302) while it is off. The
 *   switch's event (`plugins.plugin.switched`) carries it with the item pages' paths, and the plugin that keeps redirects (the
 *   website plugin, decision 0012) makes them, and removes them when the plugin is switched on again.
 * - Audit `plugins.disable` with the choices.
 * - Afterwards the other active admins get an email saying who switched it off and what was chosen (decision 0011,
 *   step 6), in their own admin language. Best effort: without email, or when it fails, the switch still stands.
 */
export async function turnOffPlugin(ctx: ServiceContext, name: string, input: z.input<typeof TurnOffPluginInput>): Promise<PluginImpact> {
  assertCan(ctx.actor, 'plugins.manage')
  const choices = parseInput(TurnOffPluginInput, input)
  const impact = await getPluginImpact(ctx, name)
  if (!impact.enabled) return impact
  const refuseBlocked = (guards: PluginGuard[]) => {
    const blocking = guards.filter(guard => guard.level === 'block')
    if (blocking.length) throw conflict(blocking.map(guard => guard.message).join(' '))
  }
  refuseBlocked(impact.guards)

  // The item pages' paths, while they still exist: the switch's hook carries them to the plugin that redirects.
  const paths = choices.redirectItemsTo ? await itemPagePaths(ctx, pluginNamed(name)) : []
  // The guards again, in the switch's transaction under its lock: business that came in since the check above (a
  // booking made meanwhile) still blocks. Best effort: a plugin's own writes don't wait for the switch.
  const guardAgain = async (tx: DbOrTx) => refuseBlocked(await guardsOf(Object.create(ctx, { db: { value: tx } }) as ServiceContext, pluginNamed(name)))
  await switchPlugin(ctx, name, false, { exported: choices.exported ?? false, redirectItemsTo: choices.redirectItemsTo ?? null, redirected: paths.length }, guardAgain, { redirectItemsTo: choices.redirectItemsTo ?? null, itemPaths: paths })
  await notifyAdmins(ctx, name, { redirectItemsTo: choices.redirectItemsTo ?? null, redirected: paths.length })
  return getPluginImpact(ctx, name)
}

/** The line about the item pages' redirect, in the email's language; the rest of the email's wording an admin may edit. */
const REDIRECTED = {
  nl: (count: number, to: string) => `${count} itempagina('s) verwijzen door naar ${to}.`,
  en: (count: number, to: string) => `${count} item page(s) redirect to ${to}.`
}

/** Tells the other active admins that a plugin was switched off (decision 0011, step 6), in the wording an admin may edit (decision 0013 point 23). Never throws. */
async function notifyAdmins(ctx: ServiceContext, name: string, done: { redirectItemsTo: string | null, redirected: number }): Promise<void> {
  try {
    if (!await isEmailConfigured(ctx)) return
    const admins = await activeAdmins(ctx)
    const others = admins.filter(admin => admin.id !== ctx.actor?.id).map(admin => admin.email)
    for (const { language, to } of await languageGroups(ctx, others)) {
      // The line is the admin's text (English and Dutch, decision 0017); the email's language may be any.
      const redirected = REDIRECTED[fittingLanguage(language, ['en', 'nl']) === 'nl' ? 'nl' : 'en']
      const redirects = done.redirectItemsTo && done.redirected ? redirected(done.redirected, done.redirectItemsTo) : ''
      const mail = await composeEmail(ctx, 'alerts.plugin-switched-off', language, { who: ctx.actor?.name ?? 'SHADE', plugin: name, redirects })
      await sendEmail(systemContext(ctx, 'plugins', ctx.via), { to, ...mail }, { source: 'plugins' })
    }
  } catch (error) {
    log.error(`could not tell the other admins that ${name} was switched off`, { error })
  }
}

/**
 * Everything the plugin stores, as JSON: settings without secrets, every row of its tables and its collections'
 * entries. Permission: `plugins.manage` (the data may be personal). Audit `plugins.export`.
 */
export async function exportPluginData(ctx: ServiceContext, name: string): Promise<{ data: Record<string, unknown>, rows: number }> {
  assertCan(ctx.actor, 'plugins.manage')
  const result = await collectPluginData(ctx, pluginNamed(name))
  await recordAuditAlone(ctx, ctx, { action: 'plugins.export', targetType: 'plugin', targetId: name, summary: `Exported the data of the ${name} plugin`, meta: { rows: result.rows } })
  return result
}

async function collectPluginData(ctx: ServiceContext, plugin: ShadePlugin): Promise<{ data: Record<string, unknown>, rows: number }> {
  const tablesData: Record<string, unknown[]> = {}
  let rows = 0
  for (const table of Object.values(plugin.db?.tables ?? {})) {
    const all = await db(ctx).select().from(table)
    tablesData[getTableName(table)] = all
    rows += all.length
  }
  const collections: Record<string, unknown[]> = {}
  for (const collection of plugin.collections ?? []) {
    if (!getCollection(collection.slug)) continue
    const entries: unknown[] = []
    for (let page = 1; ; page++) {
      // Unchecked: a plugin that is off refuses its own permissions; the caller checked `plugins.manage`.
      const batch = await uncheckedEntries.list(ctx, collection.slug, { page, perPage: 100 } as never)
      entries.push(...batch.items)
      if (batch.items.length < 100) break
    }
    collections[collection.slug] = entries
    rows += entries.length
  }
  // What core keeps for it in its own tables (`registerPluginOwnedData`): kv, files, holds, time rules, notifications, roles.
  for (const [table, kept] of Object.entries(await pluginOwnedRows(ctx, plugin))) {
    tablesData[table] = kept
    rows += kept.length
  }
  return {
    rows,
    data: {
      plugin: plugin.name,
      version: plugin.version,
      exportedAt: new Date().toISOString(),
      settings: await pluginSettingsWithoutSecrets(ctx, plugin),
      tables: tablesData,
      collections
    }
  }
}

/**
 * Uninstalls a plugin: backs up its data, then deletes its tables' rows and its settings (secrets included).
 * - Permission: `plugins.manage`. CONFLICT while it is on, or while a plugin that is on requires it (decision 0012);
 *   VALIDATION unless `confirm` is its name.
 * - Its tables stay (empty), so switching it on again starts fresh. Its collections' entries are deleted too (with
 *   their versions and translations); their item pages were already gone when it was switched off, redirected
 *   if the admin chose so.
 * - The plugin's `onUninstall` runs after the backup, before anything is removed; if it throws, nothing is.
 * - Its connected OAuth2 accounts go, never backed up, and their tokens are revoked at the providers once the
 *   uninstall committed (decision 0002 point 9.9).
 * - So do the memberships of its user roles (decision 0009), its kv (decision 0013 point 14) and its private files
 *   (point 21), backed up with its data, and its queued jobs that had not finished (decision 0007 point 8.4).
 * - Audit `plugins.uninstall` with the backup id and how many rows went.
 */
export async function uninstallPlugin(ctx: ServiceContext, name: string, input: z.input<typeof UninstallPluginInput>): Promise<PluginBackupSummary> {
  assertCan(ctx.actor, 'plugins.manage')
  const { confirm } = parseInput(UninstallPluginInput, input)
  const plugin = pluginNamed(name)
  if (plugin.sandbox) throw conflict({ key: 'pluginManager.errors.untrustedRemove', params: { plugin: name } }, `"${name}" is an untrusted plugin: remove it instead`)
  if (confirm !== name) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'confirm', message: `Type "${name}" to confirm` }])

  const done = await inTransaction(ctx, async (txCtx) => {
    const tx = db(txCtx)
    await advisoryLock(tx, 'plugins')
    const rows = await tx.select().from(pluginsTable)
    const row = rows.find(candidate => candidate.name === name)
    if (row?.enabled) throw conflict({ key: 'pluginManager.errors.switchOffFirst', params: { plugin: name } }, `Switch the ${name} plugin off before uninstalling it`)
    // Plugins that build on it (decision 0012) would lose what they use: they go first.
    const dependents = enabledDependents(name, new Map(rows.map(candidate => [candidate.name, candidate])))
    if (dependents.length) throw conflict({ key: 'pluginManager.errors.neededBy', params: { plugins: dependents.map(other => `"${other}"`).join(', '), plugin: name } }, `${dependents.map(other => `"${other}"`).join(', ')} need "${name}": switch them off first`)
    // Read under the lock, in the transaction that deletes: nothing written before the switch was held is left out.
    const backup = await collectPluginData(txCtx, plugin)
    const [saved] = await tx.insert(pluginBackups).values({ plugin: name, version: plugin.version, rows: backup.rows, data: backup.data, createdBy: teamMemberIdOf(ctx) }).returning()
    // The plugin's own clean-up (decision 0011), with the backup safe; if it fails, nothing is removed.
    if (plugin.onUninstall) await plugin.onUninstall(forPlugin(txCtx, name))
    const pluginTables = Object.values(plugin.db?.tables ?? {})
    // Emptied with DELETE, never TRUNCATE, which row-level security does not apply to (decision 0007 point 9); in one
    // statement, so references between the plugin's own tables are checked only once every row is gone.
    if (pluginTables.length) {
      const [last, ...first] = pluginTables.map(table => sql.identifier(getTableName(table))).reverse()
      const before = first.map((table, index) => sql`${sql.identifier(`emptied_${index}`)} as (delete from ${table})`)
      await tx.execute(sql`${before.length ? sql`with ${sql.join(before, sql`, `)} ` : sql``}delete from ${last!}`)
    }
    // What core keeps for it (`registerPluginOwnedData`), backed up above: installed again, it starts with none.
    const forgotten: Record<string, number> = {}
    for (const owned of pluginOwnedData()) Object.assign(forgotten, await owned.forget(tx, name))
    // Its connected OAuth2 accounts: never backed up, revoked at the providers once this commits (decision 0002 point 9.9).
    const oauth = await takeOAuthGrantsForUninstall(tx, txCtx, plugin)
    if (oauth.count) forgotten.oauthAccounts = oauth.count
    // Collections: deleting the main rows deletes their versions, items and translations (cascade).
    for (const collection of plugin.collections ?? []) {
      if (getCollection(collection.slug)) await tx.delete(resolveModel(collection.slug).main.table)
    }
    await tx.delete(pluginsTable).where(eq(pluginsTable.name, name))
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'plugins.uninstall',
      targetType: 'plugin',
      targetId: name,
      summary: `Uninstalled the ${name} plugin (${backup.rows} rows backed up)`,
      meta: { backupId: saved!.id, rows: backup.rows, ...forgotten }
    })
    return { summary: summaryOf(saved!), revoke: oauth.revoke }
  })
  // Revoked at the providers only once nothing can roll the uninstall back; failures are audited, never thrown.
  await done.revoke()
  return done.summary
}

function summaryOf(row: typeof pluginBackups.$inferSelect): PluginBackupSummary {
  return { id: row.id, plugin: row.plugin, version: row.version, rows: row.rows, createdAt: toIso(row.createdAt) }
}

/** Backups made by uninstalls, newest first. Permission: `plugins.manage`. */
export async function listPluginBackups(ctx: ServiceContext): Promise<PluginBackupSummary[]> {
  assertCan(ctx.actor, 'plugins.manage')
  const rows = await db(ctx).select().from(pluginBackups).orderBy(desc(pluginBackups.createdAt))
  return rows.map(summaryOf)
}

/** One backup's data, to download. Permission: `plugins.manage`. Audit `plugins.backup.download`. */
export async function getPluginBackup(ctx: ServiceContext, id: string): Promise<Record<string, unknown>> {
  assertCan(ctx.actor, 'plugins.manage')
  const key = normalizeUuid(id)
  const [row] = key ? await db(ctx).select().from(pluginBackups).where(eq(pluginBackups.id, key)) : []
  if (!row) throw notFound({ key: 'pluginManager.errors.backupNotFound' }, 'Backup not found')
  await recordAuditAlone(ctx, ctx, { action: 'plugins.backup.download', targetType: 'plugin', targetId: row.plugin, summary: `Downloaded a backup of the ${row.plugin} plugin` })
  return row.data
}

/** Deletes a backup for good. Permission: `plugins.manage`. Audit `plugins.backup.delete`. */
export async function deletePluginBackup(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'plugins.manage')
  const key = normalizeUuid(id)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = key ? await tx.delete(pluginBackups).where(eq(pluginBackups.id, key)).returning() : []
    if (!row) throw notFound({ key: 'pluginManager.errors.backupNotFound' }, 'Backup not found')
    await recordAudit(withDb(ctx, tx), ctx, { action: 'plugins.backup.delete', targetType: 'plugin', targetId: row.plugin, summary: `Deleted a backup of the ${row.plugin} plugin` })
  })
}

/**
 * Switches a plugin on or off.
 * - Permission: `plugins.manage`. NOT_FOUND for names outside the catalog.
 * - On: CONFLICT while it needs setup, or while a plugin it requires is off.
 * - Off goes through the guided turn-off (`turnOffPlugin`), with its checks.
 */
export async function setPluginEnabled(ctx: ServiceContext, name: string, input: z.input<typeof SetPluginEnabledInput>): Promise<PluginInfo> {
  assertCan(ctx.actor, 'plugins.manage')
  const { enabled } = parseInput(SetPluginEnabledInput, input)
  // NOT_FOUND for names outside the catalog, before anything changes.
  await pluginInfo(db(ctx), name)
  // Switching an untrusted plugin on again clears why the sandbox stopped it (decision 0011).
  if (enabled) {
    await switchPlugin(ctx, name, true, undefined, async (tx) => {
      await tx.update(untrustedPlugins).set({ stoppedReason: null }).where(and(eq(untrustedPlugins.name, name), isNotNull(untrustedPlugins.stoppedReason)))
    })
  } else await turnOffPlugin(ctx, name, {})
  return pluginInfo(db(ctx), name)
}
