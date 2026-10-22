import { and, count, desc, eq, getTableName, inArray, isNotNull, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { blockView, toNodeTree, type BlockNode } from '../../../blocks'
import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { conflict, notFound, parseInput, validation } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { installedPlugins } from '../../../kernel/plugins/loader'
import type { PluginGuard, ShadePlugin } from '../../../kernel/plugins/define'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server'
import { getCollection } from '../../entries/shared'
import { isEmailConfigured, languageGroups, sendEmail } from '../../email/server'
import { forgetKv, kvRowsOf, pluginKvData } from '../../kv/server'
import { getEntry, saveEntry, uncheckedEntries, findBlockUsers, resolveModel } from '../../entries/server'
import { forgetFormPlugin } from '../../forms/server'
import { SetPluginEnabledInput, UninstallPluginInput, TurnOffPluginInput, type PluginBackupSummary, type PluginImpact, type PluginInfo } from '../shared/plugins'
import { enabledDependents, pluginInfo, switchPlugin } from './plugins'
import { languagesOf, publicAddresses } from '../../paths/server'
import { readSiteSettings } from '../../settings/server'
import { calendarBookings, calendars as calendarsTable } from '../../scheduling/server'
import { forgetVisitorGroupsOf, visitorGroupsBackupOf, visitorMemberships } from '../../visitors/server'
import { users } from '../../users/server'
import { pluginBackups, plugins as pluginsTable } from './plugins.sql'
import { uploadedPlugins } from './uploads.sql'

/*
 * Turning a plugin off is a guided flow (decision 0007): the impact report, the plugin's guards, what happens to
 * its blocks, an optional export, a typed confirmation when it holds data. Uninstall is the only destructive step:
 * it backs the data up (`plugin_backups`), then deletes it with the plugin's settings.
 */

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)

function pluginNamed(name: string): ShadePlugin {
  const plugin = installedPlugins().find(candidate => candidate.name === name)
  if (!plugin) throw notFound('Plugin not found')
  return plugin
}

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
    for (const row of await ctx.db.select({ id: sql<string>`id` }).from(main)) ids.add(String(row.id))
  }
  if (!ids.size) return []
  // Read as the system: the site's addresses are public, whoever asks.
  const system = Object.create(ctx, { actor: { value: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'System' } } }) as ServiceContext
  const addresses = await publicAddresses(system, languagesOf(await readSiteSettings(ctx.db)))
  return addresses.filter(address => ids.has(address.id)).map(address => address.path)
}

async function guardsOf(ctx: ServiceContext, plugin: ShadePlugin): Promise<PluginGuard[]> {
  try {
    return await plugin.guards?.(ctx) ?? []
  } catch (error) {
    // A guard that fails must not let the plugin be switched off unchecked.
    console.error(`[plugins] ${plugin.name} guards failed`, error)
    return [{ level: 'block', message: `The ${plugin.name} plugin could not check its open business. Try again later.` }]
  }
}

/**
 * What switching a plugin off (or uninstalling it) affects. Permission: `plugins.manage`.
 * - Entries whose blocks use the plugin's block types; its collections' entries (their item pages disappear);
 *   plugins that are on and require it; rows in its tables; its guards.
 * - `holdsData`: something would be lost by an uninstall, so the turn-off asks for the plugin's name.
 */
export async function getPluginImpact(ctx: ServiceContext, name: string): Promise<PluginImpact> {
  assertCan(ctx.actor, 'plugins.manage')
  const plugin = pluginNamed(name)
  const [rows, data, items, blocks, guards, itemPages] = await Promise.all([
    ctx.db.select().from(pluginsTable),
    tableCounts(ctx.db, plugin),
    itemCounts(ctx.db, plugin),
    plugin.blocks?.definitions.length ? findBlockUsers(ctx.db, `${name}.`) : Promise.resolve([]),
    guardsOf(ctx, plugin),
    itemPagePaths(ctx, plugin)
  ])
  const on = new Set(rows.filter(row => row.enabled).map(row => row.name))
  return {
    plugin: name,
    enabled: on.has(name),
    blocks,
    items,
    itemPages: itemPages.length,
    requiredBy: enabledDependents(name, new Map(rows.map(row => [row.name, row]))),
    data,
    guards,
    holdsData: data.some(table => table.rows > 0) || items.some(item => item.count > 0)
  }
}

/** Removes every block of `prefix` types from a tree (children included). */
function withoutBlocks(tree: BlockNode[], prefix: string): BlockNode[] {
  return tree.filter(node => !node.type.startsWith(prefix)).map(node => node.children ? { ...node, children: withoutBlocks(node.children, prefix) } : node)
}

/**
 * Switches a plugin off, the guided way.
 * - Permission: `plugins.manage`. CONFLICT when a guard blocks or a plugin that is on requires it.
 * - VALIDATION when the plugin holds data and `confirm` is not its name.
 * - `blocks: 'hide'` keeps its blocks in pages (hidden while it is off, back when it returns); `'remove'` saves a
 *   new working copy of every entry without them (restorable from history; published versions keep them, hidden,
 *   until the entry is published again).
 * - `redirectItemsTo`: every public item page of its collections should redirect there (302) while it is off. The
 *   switch's hook (`onPluginSwitch`) carries it with the item pages' paths, and the plugin that keeps redirects (the
 *   website plugin, decision 0013) makes them, and removes them when the plugin is switched on again.
 * - Audit `plugins.disable` with the choices.
 * - Afterwards the other active admins get an email saying who switched it off and what was chosen (decision 0007,
 *   step 6), in their own admin language. Best effort: without email, or when it fails, the switch still stands.
 */
export async function turnOffPlugin(ctx: ServiceContext, name: string, input: z.input<typeof TurnOffPluginInput>): Promise<PluginImpact> {
  assertCan(ctx.actor, 'plugins.manage')
  const choices = parseInput(TurnOffPluginInput, input)
  const impact = await getPluginImpact(ctx, name)
  if (!impact.enabled) return impact
  const blocking = impact.guards.filter(guard => guard.level === 'block')
  if (blocking.length) throw conflict(blocking.map(guard => guard.message).join(' '))
  if (impact.holdsData && choices.confirm !== name) {
    throw validation('Invalid input', [{ path: 'confirm', message: `Type "${name}" to confirm` }])
  }

  let removedFrom = 0
  if (choices.blocks === 'remove') {
    for (const user of impact.blocks.filter(candidate => candidate.in.includes('latest'))) {
      const config = getCollection(user.collection)!
      const entry = await getEntry(ctx, user.collection, user.id)
      const patch: Record<string, unknown> = {}
      for (const field of config.fields) {
        // On the block view, stored as a node tree again (decision 0014).
        if (field.kind === 'blocks') patch[field.name] = toNodeTree(withoutBlocks(blockView(entry.data[field.name]), `${name}.`))
      }
      await saveEntry(ctx, user.collection, user.id, { data: { ...entry.data, ...patch }, baseVersionId: entry.meta.latestVersionId ?? null, note: `Removed the ${name} plugin's blocks` } as never)
      removedFrom++
    }
  }
  // The item pages' paths, while they still exist: the switch's hook carries them to the plugin that redirects.
  const paths = choices.redirectItemsTo ? await itemPagePaths(ctx, pluginNamed(name)) : []
  await switchPlugin(ctx, name, false, { blocks: choices.blocks, removedFrom, exported: choices.exported ?? false, redirectItemsTo: choices.redirectItemsTo ?? null, redirected: paths.length }, undefined, { redirectItemsTo: choices.redirectItemsTo ?? null, itemPaths: paths })
  await notifyAdmins(ctx, name, { blocks: choices.blocks, removedFrom, redirectItemsTo: choices.redirectItemsTo ?? null, redirected: paths.length })
  return getPluginImpact(ctx, name)
}

const OFF_WORDS = {
  nl: {
    subject: (plugin: string) => `De plug-in ${plugin} is uitgezet`,
    body: (who: string, plugin: string, choices: string[]) => [`${who} heeft de plug-in ${plugin} uitgezet.`, '', ...choices, '', 'De gegevens van de plug-in zijn bewaard. Je kunt hem weer aanzetten, exporteren of verwijderen op de pagina Plug-ins in je SHADE-beheer.'],
    hidden: 'Blokken van de plug-in zijn verborgen; ze komen terug als hij weer aangaat.',
    removed: (count: number) => `Blokken van de plug-in zijn verwijderd uit ${count} pagina('s) of item(s) (terug te halen uit de geschiedenis).`,
    redirected: (count: number, to: string) => `${count} itempagina('s) verwijzen door naar ${to}.`
  },
  en: {
    subject: (plugin: string) => `The ${plugin} plugin was switched off`,
    body: (who: string, plugin: string, choices: string[]) => [`${who} switched off the ${plugin} plugin.`, '', ...choices, '', 'The plugin\'s data is kept. You can switch it on again, export or uninstall it on the Plugins page of your SHADE admin.'],
    hidden: 'Its blocks are hidden; they come back when it is switched on again.',
    removed: (count: number) => `Its blocks were removed from ${count} page(s) or item(s) (restorable from history).`,
    redirected: (count: number, to: string) => `${count} item page(s) redirect to ${to}.`
  }
}

/** Tells the other active admins that a plugin was switched off (decision 0007, step 6). Never throws. */
async function notifyAdmins(ctx: ServiceContext, name: string, done: { blocks: 'hide' | 'remove', removedFrom: number, redirectItemsTo: string | null, redirected: number }): Promise<void> {
  try {
    if (!await isEmailConfigured(ctx.db)) return
    const admins = await ctx.db.select({ id: users.id, email: users.email }).from(users)
      .where(and(eq(users.role, 'admin'), eq(users.active, true)))
    const others = admins.filter(admin => admin.id !== ctx.actor?.id).map(admin => admin.email)
    for (const { language, to } of await languageGroups(ctx.db, others)) {
      const words = language === 'nl' ? OFF_WORDS.nl : OFF_WORDS.en
      const choices = [
        done.blocks === 'remove' ? words.removed(done.removedFrom) : words.hidden,
        ...(done.redirectItemsTo && done.redirected ? [words.redirected(done.redirected, done.redirectItemsTo)] : [])
      ]
      await sendEmail(ctx, { to, subject: words.subject(name), text: words.body(ctx.actor?.name ?? 'SHADE', name, choices).join('\n') }, 'plugins')
    }
  } catch (error) {
    console.error(`[plugins] could not tell the other admins that ${name} was switched off`, error)
  }
}

/**
 * Everything the plugin stores, as JSON: settings without secrets, every row of its tables and its collections'
 * entries. Permission: `plugins.manage` (the data may be personal). Audit `plugins.export`.
 */
export async function exportPluginData(ctx: ServiceContext, name: string): Promise<{ data: Record<string, unknown>, rows: number }> {
  assertCan(ctx.actor, 'plugins.manage')
  const result = await collectPluginData(ctx, pluginNamed(name))
  await recordAudit(ctx.db, ctx, { action: 'plugins.export', targetType: 'plugin', targetId: name, summary: `Exported the data of the ${name} plugin`, meta: { rows: result.rows } })
  return result
}

async function collectPluginData(ctx: ServiceContext, plugin: ShadePlugin): Promise<{ data: Record<string, unknown>, rows: number }> {
  const [row] = await ctx.db.select().from(pluginsTable).where(eq(pluginsTable.name, plugin.name))
  const secrets = new Set(plugin.settings?.secrets ?? [])
  const tablesData: Record<string, unknown[]> = {}
  let rows = 0
  for (const table of Object.values(plugin.db?.tables ?? {})) {
    const all = await ctx.db.select().from(table)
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
  // Calendars the plugin owns in the scheduling service (core tables), with their bookings.
  const calendarRows = await ctx.db.select().from(calendarsTable).where(eq(calendarsTable.source, plugin.name))
  const bookingRows = calendarRows.length
    ? await ctx.db.select().from(calendarBookings).where(inArray(calendarBookings.calendarId, calendarRows.map(calendar => calendar.id)))
    : []
  if (calendarRows.length) {
    tablesData[getTableName(calendarsTable)] = calendarRows
    tablesData[getTableName(calendarBookings)] = bookingRows
    rows += calendarRows.length + bookingRows.length
  }
  // Its kv (decision 0010 point 18), core's table: its own keys and its users'.
  const kvRows = await kvRowsOf(ctx.db, plugin.name)
  if (kvRows.length) {
    tablesData[getTableName(pluginKvData)] = kvRows
    rows += kvRows.length
  }
  // Who is in its visitor groups (decision 0011), core's table.
  const memberships = await visitorGroupsBackupOf(ctx.db, plugin.name)
  if (memberships.length) {
    tablesData[getTableName(visitorMemberships)] = memberships
    rows += memberships.length
  }
  return {
    rows,
    data: {
      plugin: plugin.name,
      version: plugin.version,
      exportedAt: new Date().toISOString(),
      settings: Object.fromEntries(Object.entries(row?.settings ?? {}).filter(([key]) => !secrets.has(key))),
      tables: tablesData,
      collections
    }
  }
}

/**
 * Uninstalls a plugin: backs up its data, then deletes its tables' rows and its settings (secrets included).
 * - Permission: `plugins.manage`. CONFLICT while it is on, or while a plugin that is on requires it (decision 0009);
 *   VALIDATION unless `confirm` is its name.
 * - Its tables stay (empty), so switching it on again starts fresh. Its collections' entries are deleted too (with
 *   their versions and translations); their item pages were already gone when it was switched off, redirected
 *   if the admin chose so.
 * - The plugin's `onUninstall` runs after the backup, before anything is removed; if it throws, nothing is.
 * - Its form connections go, with its deliveries that did not get through (decision 0010): installed again, it receives
 *   no submissions until an admin connects it to a form again.
 * - So do the memberships of its visitor groups (decision 0011) and its kv (decision 0010 point 18), backed up with its
 *   data.
 * - Audit `plugins.uninstall` with the backup id and how many form connections and failed deliveries went.
 */
export async function uninstallPlugin(ctx: ServiceContext, name: string, input: z.input<typeof UninstallPluginInput>): Promise<PluginBackupSummary> {
  assertCan(ctx.actor, 'plugins.manage')
  const { confirm } = parseInput(UninstallPluginInput, input)
  const plugin = pluginNamed(name)
  if (plugin.sandbox) throw conflict(`"${name}" is an untrusted plugin: remove it instead`)
  if (confirm !== name) throw validation('Invalid input', [{ path: 'confirm', message: `Type "${name}" to confirm` }])

  const backup = await collectPluginData(ctx, plugin)
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('shade:plugins'))`)
    const rows = await tx.select().from(pluginsTable)
    const row = rows.find(candidate => candidate.name === name)
    if (row?.enabled) throw conflict(`Switch the ${name} plugin off before uninstalling it`)
    // Plugins that build on it (decision 0009) would lose what they use: they go first.
    const dependents = enabledDependents(name, new Map(rows.map(candidate => [candidate.name, candidate])))
    if (dependents.length) throw conflict(`${dependents.map(other => `"${other}"`).join(', ')} need "${name}": switch them off first`)
    const [saved] = await tx.insert(pluginBackups).values({ plugin: name, version: plugin.version, rows: backup.rows, data: backup.data, createdBy: userIdOf(ctx) }).returning()
    // The plugin's own clean-up (decision 0007), with the backup safe; if it fails, nothing is removed.
    if (plugin.onUninstall) await plugin.onUninstall(Object.create(ctx, { db: { value: tx } }) as ServiceContext)
    const pluginTables = Object.values(plugin.db?.tables ?? {})
    // Together, so references between the plugin's own tables do not get in the way.
    if (pluginTables.length) await tx.execute(sql`truncate ${sql.join(pluginTables.map(table => sql.identifier(getTableName(table))), sql`, `)}`)
    // Its calendars in the scheduling service; their bookings go with them (cascade). Otherwise a reinstall would find
    // those times still taken, with no appointment to cancel.
    await tx.delete(calendarsTable).where(eq(calendarsTable.source, name))
    // Its kv (decision 0010 point 18), backed up above: installed again, it starts with none.
    const kvKeys = await forgetKv(tx, name)
    // Its visitor groups' memberships (decision 0011): installed again, nobody has its groups until they are given again.
    const groupMemberships = await forgetVisitorGroupsOf(tx, name)
    // Collections: deleting the main rows deletes their versions, items and translations (cascade).
    for (const collection of plugin.collections ?? []) {
      if (getCollection(collection.slug)) await tx.delete(resolveModel(collection.slug).main.table)
    }
    // The forms connected to it (decision 0010): installed again, it receives no submissions until an admin connects
    // it again, and nothing that failed before is sent to it.
    const forms = await forgetFormPlugin(tx, name)
    await tx.delete(pluginsTable).where(eq(pluginsTable.name, name))
    await recordAudit(tx, ctx, {
      action: 'plugins.uninstall',
      targetType: 'plugin',
      targetId: name,
      summary: `Uninstalled the ${name} plugin (${backup.rows} rows backed up)`,
      meta: { backupId: saved!.id, rows: backup.rows, ...forms, visitorGroupMemberships: groupMemberships, kvKeys }
    })
    return summaryOf(saved!)
  })
}

function summaryOf(row: typeof pluginBackups.$inferSelect): PluginBackupSummary {
  return { id: row.id, plugin: row.plugin, version: row.version, rows: row.rows, createdAt: toIso(row.createdAt) }
}

/** Backups made by uninstalls, newest first. Permission: `plugins.manage`. */
export async function listPluginBackups(ctx: ServiceContext): Promise<PluginBackupSummary[]> {
  assertCan(ctx.actor, 'plugins.manage')
  const rows = await ctx.db.select().from(pluginBackups).orderBy(desc(pluginBackups.createdAt))
  return rows.map(summaryOf)
}

/** One backup's data, to download. Permission: `plugins.manage`. Audit `plugins.backup.download`. */
export async function getPluginBackup(ctx: ServiceContext, id: string): Promise<Record<string, unknown>> {
  assertCan(ctx.actor, 'plugins.manage')
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(pluginBackups).where(eq(pluginBackups.id, key)) : []
  if (!row) throw notFound('Backup not found')
  await recordAudit(ctx.db, ctx, { action: 'plugins.backup.download', targetType: 'plugin', targetId: row.plugin, summary: `Downloaded a backup of the ${row.plugin} plugin` })
  return row.data
}

/** Deletes a backup for good. Permission: `plugins.manage`. Audit `plugins.backup.delete`. */
export async function deletePluginBackup(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'plugins.manage')
  const key = normalizeUuid(id)
  await ctx.db.transaction(async (tx) => {
    const [row] = key ? await tx.delete(pluginBackups).where(eq(pluginBackups.id, key)).returning() : []
    if (!row) throw notFound('Backup not found')
    await recordAudit(tx, ctx, { action: 'plugins.backup.delete', targetType: 'plugin', targetId: row.plugin, summary: `Deleted a backup of the ${row.plugin} plugin` })
  })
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
  // NOT_FOUND for names outside the catalog, before anything changes.
  await pluginInfo(ctx.db, name)
  // Switching an untrusted plugin on again clears why the sandbox stopped it (decision 0007).
  if (enabled) {
    await switchPlugin(ctx, name, true, undefined, async (tx) => {
      await tx.update(uploadedPlugins).set({ stoppedReason: null }).where(and(eq(uploadedPlugins.name, name), isNotNull(uploadedPlugins.stoppedReason)))
    })
  } else await turnOffPlugin(ctx, name, { blocks: 'hide' })
  return pluginInfo(ctx.db, name)
}
