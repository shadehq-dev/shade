import { ilike, lt, sql } from 'drizzle-orm'
import { tables } from '../../../platform/db'
import { likePattern, toIso } from '../../../platform/service-helpers'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'

/*
 * What the plugin manager keeps about people, and for how long (decisions 0019, 0026): the backups of uninstalled
 * plugins. Registered by the plugin manager itself (cleanup step 5), so privacy and retention never read its tables.
 */

// The backup of an uninstalled plugin holds its rows as they were. Searched as text; never edited (a backup is a
// copy to restore from, and holds other people's data too): it goes as a whole with its retention (decision 26).
registerPersonalData({
  key: 'plugin-backups',
  label: 'privacy.kinds.pluginBackups',
  keepReason: 'privacy.kinds.pluginBackupsKept',
  find: async (ctx, email) => (await ctx.db.select({ plugin: tables.pluginBackups.plugin, version: tables.pluginBackups.version, createdAt: tables.pluginBackups.createdAt })
    .from(tables.pluginBackups).where(ilike(sql`${tables.pluginBackups.data}::text`, likePattern(email))))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

// The backup made when a plugin is uninstalled (decision 26): long enough to change your mind, then it goes.
registerRetention({
  key: 'plugin-backups',
  label: 'retention.kinds.pluginBackups',
  help: 'retention.kinds.pluginBackupsHelp',
  defaultDays: 90,
  minDays: 7,
  purge: async (db, before) => (await db.delete(tables.pluginBackups).where(lt(tables.pluginBackups.createdAt, before)).returning({ id: tables.pluginBackups.id })).length
})
