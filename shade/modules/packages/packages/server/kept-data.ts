import { lt } from 'drizzle-orm'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { mentionsAddress, registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { moduleBackups } from './modules.sql.ts'
import { db, own } from './data.ts'

/*
 * What the module manager keeps about people, and for how long (decision 0017): the backups of uninstalled
 * modules. Registered by the module manager itself (cleanup step 5), so privacy and retention never read its tables.
 */

// The backup of an uninstalled module holds its rows as they were. Searched as whole addresses in its values and keys;
// never edited (a backup is a copy to restore from, and holds other people's data too): it goes as a whole with its
// retention (decision 26).
registerPersonalData({
  key: 'plugin-backups',
  label: 'privacy.kinds.moduleBackups',
  keepReason: 'privacy.kinds.moduleBackupsKept',
  find: async (ctx, email) => (await db(ctx).select({ plugin: moduleBackups.module, version: moduleBackups.version, createdAt: moduleBackups.createdAt })
    .from(moduleBackups).where(mentionsAddress(moduleBackups.data, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

// The backup made when a module is uninstalled (decision 26): long enough to change your mind, then it goes.
registerRetention({
  key: 'plugin-backups',
  label: 'retention.kinds.moduleBackups',
  help: 'retention.kinds.moduleBackupsHelp',
  defaultDays: 90,
  minDays: 7,
  purge: own(async (db, before) => (await db.delete(moduleBackups).where(lt(moduleBackups.createdAt, before)).returning({ id: moduleBackups.id })).length)
})
