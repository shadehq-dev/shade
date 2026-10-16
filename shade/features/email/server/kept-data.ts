import { lt, sql } from 'drizzle-orm'
import { tables } from '../../../platform/db'
import { toIso } from '../../../platform/service-helpers'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'

/*
 * What email keeps about people, and for how long (decisions 0019, 0026): the log of sent emails. Registered by
 * email itself (cleanup step 5), so privacy and retention never read its table.
 */

/** Log entries of emails sent to this address. */
const sentTo = (email: string) => sql`exists (select 1 from jsonb_array_elements_text(${tables.emailLog.to}) as address where lower(address) = ${email})`

registerPersonalData({
  key: 'email-log',
  label: 'privacy.kinds.emailLog',
  find: async (ctx, email) => (await ctx.db.select({ subject: tables.emailLog.subject, source: tables.emailLog.source, status: tables.emailLog.status, createdAt: tables.emailLog.createdAt })
    .from(tables.emailLog).where(sentTo(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(tables.emailLog).where(sentTo(email)).returning({ id: tables.emailLog.id })).length
})

registerRetention({
  key: 'email-log',
  label: 'retention.kinds.emailLog',
  defaultDays: 90,
  minDays: 7,
  purge: async (db, before) => (await db.delete(tables.emailLog).where(lt(tables.emailLog.createdAt, before)).returning({ id: tables.emailLog.id })).length
})
