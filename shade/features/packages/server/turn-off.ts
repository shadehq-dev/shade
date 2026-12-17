import { advisoryLock, tableRowsByKeyset } from '../../../kernel/db/index.ts'
import { recordAudit, recordAuditAlone } from '../../../kernel/events/index.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { and, count, desc, eq, getTableName, isNotNull, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { takeOAuthGrantsForUninstall } from './oauth.ts'
import { forModule, inTransaction, systemContext, type ServiceContext, withDb } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { fittingLanguage } from '../../../kernel/languages.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { moduleOwnedData } from '../../../kernel/modules/owned-data.ts'
import type { ModuleGuard, ShadeModule } from '../../../kernel/modules/define.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { getCollection } from '../../../modules/content/entries/shared/index.ts'
import { composeEmail, isEmailConfigured, languageGroups, sendEmail } from '../../../modules/email/email/server/index.ts'
import { uncheckedEntries, resolveModel } from '../../../modules/content/entries/server/index.ts'
import { SetModuleEnabledInput, UninstallModuleInput, TurnOffModuleInput, type ModuleBackupSummary, type ModuleImpact, type InstalledModuleInfo } from '../shared/modules.ts'
import { enabledDependents, moduleInfo, moduleNamed, switchInstalledModule } from './modules.ts'
import { languagesOf, publicAddresses } from '../../../modules/content/paths/server/index.ts'
import { readSiteSettings } from '../../../modules/settings/settings/server/index.ts'
import { activeAdmins } from '../../../modules/team/team/server/index.ts'
import { moduleOwnedRows, moduleSettingsWithoutSecrets } from './export-data.ts'
import { moduleBackups, modules as modulesTable } from './modules.sql.ts'
import { untrustedModules } from './untrusted.sql.ts'
import { log } from '../../../kernel/log.ts'
import { db } from './data.ts'

/*
 * Turning a module off is a guided flow (decision 0011): the impact report, the module's guards, an optional export. Nothing is deleted, so nothing is typed. Uninstall is the only destructive step, and asks for the module's name typed:
 * it backs the data up (`module_backups`), then deletes it with the module's settings.
 */

async function tableCounts(db: DbOrTx, plugin: ShadeModule): Promise<ModuleImpact['data']> {
  const out: ModuleImpact['data'] = []
  for (const table of Object.values(plugin.db?.tables ?? {})) {
    const [row] = await db.select({ value: count() }).from(table)
    out.push({ table: getTableName(table), rows: row?.value ?? 0 })
  }
  return out
}

async function itemCounts(db: DbOrTx, plugin: ShadeModule): Promise<ModuleImpact['items']> {
  const out: ModuleImpact['items'] = []
  for (const collection of plugin.collections ?? []) {
    if (!getCollection(collection.slug)) continue
    const [row] = await db.select({ value: count() }).from(resolveModel(collection.slug).main.table)
    out.push({ collection: collection.slug, label: collection.labels.plural, count: row?.value ?? 0 })
  }
  return out
}

/** The public item pages (every language) of the module's collections: their paths. */
async function itemPagePaths(ctx: ServiceContext, plugin: ShadeModule): Promise<string[]> {
  const ids = new Set<string>()
  for (const collection of plugin.collections ?? []) {
    if (!getCollection(collection.slug)?.itemPages) continue
    const main = resolveModel(collection.slug).main.table
    for (const row of await db(ctx).select({ id: sql<string>`id` }).from(main)) ids.add(String(row.id))
  }
  if (!ids.size) return []
  // Read as the system: the site's addresses are public, whoever asks.
  const addresses = await publicAddresses(systemContext(ctx, 'packages.addresses', ctx.via), languagesOf(await readSiteSettings(ctx)))
  return addresses.filter(address => ids.has(address.id)).map(address => address.path)
}

async function guardsOf(ctx: ServiceContext, plugin: ShadeModule): Promise<ModuleGuard[]> {
  try {
    return await plugin.guards?.(forModule(ctx, plugin.name)) ?? []
  } catch (error) {
    // A guard that fails must not let the module be switched off unchecked.
    log.error(`${plugin.name} guards failed`, { error })
    return [{ level: 'block', message: `The ${plugin.name} plugin could not check its open business. Try again later.` }]
  }
}

/**
 * What switching a module off (or uninstalling it) affects. Permission: `packages.manage`.
 * - Its collections' entries (their item pages disappear); modules that are on and require it; rows in its tables;
 *   its guards.
 * - `holdsData`: something would be lost by an uninstall (which asks for the module's name; switching off never does).
 */
export async function getModuleImpact(ctx: ServiceContext, name: string): Promise<ModuleImpact> {
  assertCan(ctx.actor, 'packages.manage')
  const plugin = moduleNamed(name)
  const [rows, data, items, guards, itemPages] = await Promise.all([
    db(ctx).select().from(modulesTable),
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
 * Switches a module off, the guided way.
 * - Permission: `packages.manage`. CONFLICT when a guard blocks or a module that is on requires it.
 * - `redirectItemsTo`: every public item page of its collections should redirect there (302) while it is off. The
 *   switch's event (`packages.module.switched`) carries it with the item pages' paths, and the module that keeps redirects (the
 *   website module, decision 0012) makes them, and removes them when the module is switched on again.
 * - Audit `packages.disable` with the choices.
 * - Afterwards the other active admins get an email saying who switched it off and what was chosen (decision 0011,
 *   step 6), in their own admin language. Best effort: without email, or when it fails, the switch still stands.
 */
export async function turnOffModule(ctx: ServiceContext, name: string, input: z.input<typeof TurnOffModuleInput>): Promise<ModuleImpact> {
  assertCan(ctx.actor, 'packages.manage')
  const choices = parseInput(TurnOffModuleInput, input)
  const impact = await getModuleImpact(ctx, name)
  if (!impact.enabled) return impact
  const refuseBlocked = (guards: ModuleGuard[]) => {
    const blocking = guards.filter(guard => guard.level === 'block')
    if (blocking.length) throw conflict(blocking.map(guard => guard.message).join(' '))
  }
  refuseBlocked(impact.guards)

  // The item pages' paths, while they still exist: the switch's hook carries them to the module that redirects.
  const paths = choices.redirectItemsTo ? await itemPagePaths(ctx, moduleNamed(name)) : []
  // The guards again, in the switch's transaction under its lock: business that came in since the check above (a
  // booking made meanwhile) still blocks. Best effort: a module's own writes don't wait for the switch.
  const guardAgain = async (tx: DbOrTx) => refuseBlocked(await guardsOf(Object.create(ctx, { db: { value: tx } }) as ServiceContext, moduleNamed(name)))
  await switchInstalledModule(ctx, name, false, { exported: choices.exported ?? false, redirectItemsTo: choices.redirectItemsTo ?? null, redirected: paths.length }, guardAgain, { redirectItemsTo: choices.redirectItemsTo ?? null, itemPaths: paths })
  await notifyAdmins(ctx, name, { redirectItemsTo: choices.redirectItemsTo ?? null, redirected: paths.length })
  return getModuleImpact(ctx, name)
}

/** The line about the item pages' redirect, in the email's language; the rest of the email's wording an admin may edit. */
const REDIRECTED = {
  nl: (count: number, to: string) => `${count} itempagina('s) verwijzen door naar ${to}.`,
  en: (count: number, to: string) => `${count} item page(s) redirect to ${to}.`
}

/** Tells the other active admins that a module was switched off (decision 0011, step 6), in the wording an admin may edit (decision 0013 point 23). Never throws. */
async function notifyAdmins(ctx: ServiceContext, name: string, done: { redirectItemsTo: string | null, redirected: number }): Promise<void> {
  try {
    if (!await isEmailConfigured(ctx)) return
    const admins = await activeAdmins(ctx)
    const others = admins.filter(admin => admin.id !== ctx.actor?.id).map(admin => admin.email)
    for (const { language, to } of await languageGroups(ctx, others)) {
      // The line is the admin's text (English and Dutch, decision 0017); the email's language may be any.
      const redirected = REDIRECTED[fittingLanguage(language, ['en', 'nl']) === 'nl' ? 'nl' : 'en']
      const redirects = done.redirectItemsTo && done.redirected ? redirected(done.redirected, done.redirectItemsTo) : ''
      const mail = await composeEmail(ctx, 'alerts.package-switched-off', language, { who: ctx.actor?.name ?? 'SHADE', module: name, redirects })
      await sendEmail(systemContext(ctx, 'packages', ctx.via), { to, ...mail }, { source: 'packages' })
    }
  } catch (error) {
    log.error(`could not tell the other admins that ${name} was switched off`, { error })
  }
}

/**
 * Everything the module stores, as JSON: settings without secrets, every row of its tables and its collections'
 * entries. Permission: `packages.manage` (the data may be personal). Audit `packages.export`.
 */
export async function exportModuleData(ctx: ServiceContext, name: string): Promise<{ data: Record<string, unknown>, rows: number }> {
  assertCan(ctx.actor, 'packages.manage')
  const result = await collectModuleData(ctx, moduleNamed(name))
  await recordAuditAlone(ctx, ctx, { action: 'packages.export', targetType: 'package', targetId: name, summary: `Exported the data of the ${name} plugin`, meta: { rows: result.rows } })
  return result
}

async function collectModuleData(ctx: ServiceContext, plugin: ShadeModule): Promise<{ data: Record<string, unknown>, rows: number }> {
  const tablesData: Record<string, unknown[]> = {}
  let rows = 0
  // RS5d: each table is read a page at a time by keyset, never whole into memory (an uninstall backup of a module with
  // 100,000 rows holds one page at a time while it is read).
  for (const table of Object.values(plugin.db?.tables ?? {})) {
    const all: unknown[] = []
    for await (const row of tableRowsByKeyset(db(ctx), table)) {
      all.push(row)
      rows++
    }
    tablesData[getTableName(table)] = all
  }
  const collections: Record<string, unknown[]> = {}
  for (const collection of plugin.collections ?? []) {
    if (!getCollection(collection.slug)) continue
    const entries: unknown[] = []
    for (let page = 1; ; page++) {
      // Unchecked: a module that is off refuses its own permissions; the caller checked `packages.manage`.
      const batch = await uncheckedEntries.list(ctx, collection.slug, { page, perPage: 100 } as never)
      entries.push(...batch.items)
      if (batch.items.length < 100) break
    }
    collections[collection.slug] = entries
    rows += entries.length
  }
  // What core keeps for it in its own tables (`registerModuleOwnedData`): kv, files, holds, time rules, notifications, roles.
  for (const [table, kept] of Object.entries(await moduleOwnedRows(ctx, plugin))) {
    tablesData[table] = kept
    rows += kept.length
  }
  return {
    rows,
    data: {
      plugin: plugin.name,
      version: plugin.version,
      exportedAt: new Date().toISOString(),
      settings: await moduleSettingsWithoutSecrets(ctx, plugin),
      tables: tablesData,
      collections
    }
  }
}

/**
 * Uninstalls a module: backs up its data, then deletes its tables' rows and its settings (secrets included).
 * - Permission: `packages.manage`. CONFLICT while it is on, or while a module that is on requires it (decision 0012);
 *   VALIDATION unless `confirm` is its name.
 * - Its tables stay (empty), so switching it on again starts fresh. Its collections' entries are deleted too (with
 *   their versions and translations); their item pages were already gone when it was switched off, redirected
 *   if the admin chose so.
 * - The module's `onUninstall` runs after the backup, before anything is removed; if it throws, nothing is.
 * - Its connected OAuth2 accounts go, never backed up, and their tokens are revoked at the providers once the
 *   uninstall committed (decision 0002 point 9.9).
 * - So do the memberships of its user roles (decision 0009), its kv (decision 0013 point 14) and its private files
 *   (point 21), backed up with its data, and its queued jobs that had not finished (decision 0007 point 8.4).
 * - Audit `packages.uninstall` with the backup id and how many rows went.
 */
export async function uninstallModule(ctx: ServiceContext, name: string, input: z.input<typeof UninstallModuleInput>): Promise<ModuleBackupSummary> {
  assertCan(ctx.actor, 'packages.manage')
  const { confirm } = parseInput(UninstallModuleInput, input)
  const plugin = moduleNamed(name)
  if (plugin.sandbox) throw conflict({ key: 'packages.errors.untrustedRemove', params: { plugin: name } }, `"${name}" is an untrusted plugin: remove it instead`)
  if (confirm !== name) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'confirm', message: `Type "${name}" to confirm` }])

  const done = await inTransaction(ctx, async (txCtx) => {
    const tx = db(txCtx)
    await advisoryLock(tx, 'packages')
    const rows = await tx.select().from(modulesTable)
    const row = rows.find(candidate => candidate.name === name)
    if (row?.enabled) throw conflict({ key: 'packages.errors.switchOffFirst', params: { plugin: name } }, `Switch the ${name} plugin off before uninstalling it`)
    // Modules that build on it (decision 0012) would lose what they use: they go first.
    const dependents = enabledDependents(name, new Map(rows.map(candidate => [candidate.name, candidate])))
    if (dependents.length) throw conflict({ key: 'packages.errors.neededBy', params: { plugins: dependents.map(other => `"${other}"`).join(', '), plugin: name } }, `${dependents.map(other => `"${other}"`).join(', ')} need "${name}": switch them off first`)
    // Read under the lock, in the transaction that deletes: nothing written before the switch was held is left out.
    const backup = await collectModuleData(txCtx, plugin)
    const [saved] = await tx.insert(moduleBackups).values({ module: name, version: plugin.version, rows: backup.rows, data: backup.data, createdBy: teamMemberIdOf(ctx) }).returning()
    // The module's own clean-up (decision 0011), with the backup safe; if it fails, nothing is removed.
    if (plugin.onUninstall) await plugin.onUninstall(forModule(txCtx, name))
    const moduleTables = Object.values(plugin.db?.tables ?? {})
    // Emptied with DELETE, never TRUNCATE, which row-level security does not apply to (decision 0007 point 9); in one
    // statement, so references between the module's own tables are checked only once every row is gone.
    if (moduleTables.length) {
      const [last, ...first] = moduleTables.map(table => sql.identifier(getTableName(table))).reverse()
      const before = first.map((table, index) => sql`${sql.identifier(`emptied_${index}`)} as (delete from ${table})`)
      await tx.execute(sql`${before.length ? sql`with ${sql.join(before, sql`, `)} ` : sql``}delete from ${last!}`)
    }
    // What core keeps for it (`registerModuleOwnedData`), backed up above: installed again, it starts with none.
    const forgotten: Record<string, number> = {}
    for (const owned of moduleOwnedData()) Object.assign(forgotten, await owned.forget(tx, name))
    // Its connected OAuth2 accounts: never backed up, revoked at the providers once this commits (decision 0002 point 9.9).
    const oauth = await takeOAuthGrantsForUninstall(tx, txCtx, plugin)
    if (oauth.count) forgotten.oauthAccounts = oauth.count
    // Collections: deleting the main rows deletes their versions, items and translations (cascade).
    for (const collection of plugin.collections ?? []) {
      if (getCollection(collection.slug)) await tx.delete(resolveModel(collection.slug).main.table)
    }
    await tx.delete(modulesTable).where(eq(modulesTable.name, name))
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.uninstall',
      targetType: 'package',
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

function summaryOf(row: typeof moduleBackups.$inferSelect): ModuleBackupSummary {
  return { id: row.id, plugin: row.module, version: row.version, rows: row.rows, createdAt: toIso(row.createdAt) }
}

/** Backups made by uninstalls, newest first. Permission: `packages.manage`. */
export async function listModuleBackups(ctx: ServiceContext): Promise<ModuleBackupSummary[]> {
  assertCan(ctx.actor, 'packages.manage')
  const rows = await db(ctx).select().from(moduleBackups).orderBy(desc(moduleBackups.createdAt))
  return rows.map(summaryOf)
}

/** One backup's data, to download. Permission: `packages.manage`. Audit `packages.backup.download`. */
export async function getModuleBackup(ctx: ServiceContext, id: string): Promise<Record<string, unknown>> {
  assertCan(ctx.actor, 'packages.manage')
  const key = normalizeUuid(id)
  const [row] = key ? await db(ctx).select().from(moduleBackups).where(eq(moduleBackups.id, key)) : []
  if (!row) throw notFound({ key: 'packages.errors.backupNotFound' }, 'Backup not found')
  await recordAuditAlone(ctx, ctx, { action: 'packages.backup.download', targetType: 'package', targetId: row.module, summary: `Downloaded a backup of the ${row.module} plugin` })
  return row.data
}

/** Deletes a backup for good. Permission: `packages.manage`. Audit `packages.backup.delete`. */
export async function deleteModuleBackup(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  const key = normalizeUuid(id)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = key ? await tx.delete(moduleBackups).where(eq(moduleBackups.id, key)).returning() : []
    if (!row) throw notFound({ key: 'packages.errors.backupNotFound' }, 'Backup not found')
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.backup.delete', targetType: 'package', targetId: row.module, summary: `Deleted a backup of the ${row.module} plugin` })
  })
}

/**
 * Switches a module on or off.
 * - Permission: `packages.manage`. NOT_FOUND for names outside the catalog.
 * - On: CONFLICT while it needs setup, or while a module it requires is off.
 * - Off goes through the guided turn-off (`turnOffModule`), with its checks.
 */
export async function setModuleEnabled(ctx: ServiceContext, name: string, input: z.input<typeof SetModuleEnabledInput>): Promise<InstalledModuleInfo> {
  assertCan(ctx.actor, 'packages.manage')
  const { enabled } = parseInput(SetModuleEnabledInput, input)
  // NOT_FOUND for names outside the catalog, before anything changes.
  await moduleInfo(db(ctx), name)
  // Switching an untrusted module on again clears why the sandbox stopped it (decision 0011).
  if (enabled) {
    await switchInstalledModule(ctx, name, true, undefined, async (tx) => {
      await tx.update(untrustedModules).set({ stoppedReason: null }).where(and(eq(untrustedModules.name, name), isNotNull(untrustedModules.stoppedReason)))
    })
  } else await turnOffModule(ctx, name, {})
  return moduleInfo(db(ctx), name)
}
