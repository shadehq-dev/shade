import { lt } from 'drizzle-orm'
import { toIso } from '../../../kernel/service-helpers.ts'
import { mentionsAddress, registerPersonalData } from '../../privacy/server/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { pluginBackups } from './plugins.sql.ts'
import { db, own } from './data.ts'

/*
 * What the plugin manager keeps about people, and for how long (decision 0017): the backups of uninstalled
 * plugins. Registered by the plugin manager itself (cleanup step 5), so privacy and retention never read its tables.
 */

// The backup of an uninstalled plugin holds its rows as they were. Searched as whole addresses in its values and keys;
// never edited (a backup is a copy to restore from, and holds other people's data too): it goes as a whole with its
// retention (decision 26).
registerPersonalData({
  key: 'plugin-backups',
  label: 'privacy.kinds.pluginBackups',
  keepReason: 'privacy.kinds.pluginBackupsKept',
  find: async (ctx, email) => (await db(ctx).select({ plugin: pluginBackups.plugin, version: pluginBackups.version, createdAt: pluginBackups.createdAt })
    .from(pluginBackups).where(mentionsAddress(pluginBackups.data, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

// The backup made when a plugin is uninstalled (decision 26): long enough to change your mind, then it goes.
registerRetention({
  key: 'plugin-backups',
  label: 'retention.kinds.pluginBackups',
  help: 'retention.kinds.pluginBackupsHelp',
  defaultDays: 90,
  minDays: 7,
  purge: own(async (db, before) => (await db.delete(pluginBackups).where(lt(pluginBackups.createdAt, before)).returning({ id: pluginBackups.id })).length)
})
