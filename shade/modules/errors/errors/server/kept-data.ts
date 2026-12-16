import { arrayContains, eq, lt } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { teamPeople } from './team-people.ts'
import { errorLog, errorLogHours, permissionRefusals, moduleRefusals, securityAlerts } from './errors.sql.ts'
import { db, own } from './data.ts'

/*
 * What the errors part keeps, and for how long (decisions 0017, 0018): the error log, the permission refusals
 * per account and hour, and the security alerts. Registered by the part itself, so privacy and retention never read
 * its tables.
 */

// The error log holds no personal data: bodies, headers, cookies, IP addresses and query strings are never stored,
// and email addresses are taken out of messages and stacks. Registered so the Personal data screen says so.
registerPersonalData({
  key: 'error-log',
  label: 'privacy.kinds.errorLog',
  keepReason: 'privacy.kinds.errorLogKept',
  find: async () => []
})

/** The account of an email address, if it is an editor's. */
const accountOf = async (db: DbOrTx, email: string) => {
  const id = await teamPeople().accountIdOf(db, email)
  return id ? { id } : null
}

// Refused actions per editor and hour (the surge alert), and the alerts about the editor (by the account's id, which
// the rules keep on each alert: never by the name, which other text may contain): security records, kept for the
// error log's period like the audit log is for its own.
registerPersonalData({
  key: 'security-records',
  label: 'privacy.kinds.securityRecords',
  keepReason: 'privacy.kinds.securityRecordsKept',
  find: async (ctx, email) => {
    const account = await accountOf(db(ctx), email)
    if (!account) return []
    const refusals = (await db(ctx).select({ hour: permissionRefusals.hour, count: permissionRefusals.count, lastAction: permissionRefusals.lastAction })
      .from(permissionRefusals).where(eq(permissionRefusals.actorId, account.id)))
      .map(row => ({ kind: 'refused actions', hour: toIso(row.hour), count: row.count, lastAction: row.lastAction }))
    const alerts = (await db(ctx).select({ rule: securityAlerts.rule, items: securityAlerts.items, firstAt: securityAlerts.firstAt })
      .from(securityAlerts).where(arrayContains(securityAlerts.actorIds, [account.id])))
      .map(row => ({ kind: 'alert', rule: row.rule, items: row.items, at: toIso(row.firstAt) }))
    return [...refusals, ...alerts]
  }
})

// Error groups are kept for 30 days after they last happened, at least 7: long enough to see a pattern and fix it.
registerRetention({
  key: 'error-log',
  label: 'retention.kinds.errorLog',
  help: 'retention.kinds.errorLogHelp',
  defaultDays: 30,
  minDays: 7,
  purge: own(async (db, before) => {
    // Their counts per hour go with them (cascade); older hours of groups that are kept go too.
    const groups = await db.delete(errorLog).where(lt(errorLog.lastSeenAt, before)).returning({ id: errorLog.id })
    await db.delete(errorLogHours).where(lt(errorLogHours.hour, before))
    const refusals = await db.delete(permissionRefusals).where(lt(permissionRefusals.hour, before)).returning({ hour: permissionRefusals.hour })
    const plugins = await db.delete(moduleRefusals).where(lt(moduleRefusals.hour, before)).returning({ hour: moduleRefusals.hour })
    const alerts = await db.delete(securityAlerts).where(lt(securityAlerts.lastAt, before)).returning({ id: securityAlerts.id })
    return groups.length + refusals.length + plugins.length + alerts.length
  })
})
