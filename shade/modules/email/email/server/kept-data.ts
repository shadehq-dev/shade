import { lt, sql } from 'drizzle-orm'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { emailLog } from './email.sql.ts'
import { db, own } from './data.ts'

/*
 * What email keeps about people, and for how long (decision 0017): the log of sent emails. Registered by
 * email itself (cleanup step 5), so privacy and retention never read its table.
 */

/** Log entries of emails sent to this address. */
const sentTo = (email: string) => sql`exists (select 1 from jsonb_array_elements_text(${emailLog.to}) as address where lower(address) = ${email})`

registerPersonalData({
  key: 'email-log',
  label: 'privacy.kinds.emailLog',
  find: async (ctx, email) => (await db(ctx).select({ subject: emailLog.subject, source: emailLog.source, status: emailLog.status, createdAt: emailLog.createdAt })
    .from(emailLog).where(sentTo(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await db(ctx).delete(emailLog).where(sentTo(email)).returning({ id: emailLog.id })).length
})

registerRetention({
  key: 'email-log',
  label: 'retention.kinds.emailLog',
  defaultDays: 90,
  minDays: 7,
  purge: own(async (db, before) => (await db.delete(emailLog).where(lt(emailLog.createdAt, before)).returning({ id: emailLog.id })).length)
})
