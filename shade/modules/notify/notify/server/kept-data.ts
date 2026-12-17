import { and, lt, notInArray, sql } from 'drizzle-orm'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { notifications } from './notify.sql.ts'
import { db, own } from './data.ts'

/*
 * What notifications keep about people, and for how long (decision 0017): whom each is for and what it says. A person's
 * export lists the notifications to their address, and erasing them removes those (planned ones too, so nothing more
 * goes to them); the ones sent, called off or skipped are purged after their period.
 */

const to = (email: string) => sql`lower(${notifications.recipient}) = ${email.toLowerCase()}`

registerPersonalData({
  key: 'notifications',
  label: 'privacy.kinds.notifications',
  find: async (ctx, email) => (await db(ctx).select({ plugin: notifications.module, subject: notifications.subject, text: notifications.body, status: notifications.status, sendAt: notifications.sendAt })
    .from(notifications).where(to(email)))
    .map(row => ({ ...row, sendAt: toIso(row.sendAt) })),
  erase: async (ctx, email) => (await db(ctx).delete(notifications).where(to(email)).returning({ id: notifications.id })).length
})

registerRetention({
  key: 'notifications',
  label: 'retention.kinds.notifications',
  help: 'retention.kinds.notificationsHelp',
  defaultDays: 30,
  minDays: 7,
  purge: own(async (db, before) => (await db.delete(notifications)
    .where(and(notInArray(notifications.status, ['scheduled', 'sending']), lt(notifications.sendAt, before))).returning({ id: notifications.id })).length)
})
