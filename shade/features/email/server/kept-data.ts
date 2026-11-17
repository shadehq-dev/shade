import { and, eq, lt, sql } from 'drizzle-orm'
import { toIso } from '../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../privacy/server/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { emailBulkSubscriptions, emailLog } from './email.sql.ts'

/*
 * What email keeps about people, and for how long (decision 0018): the log of sent emails. Registered by
 * email itself (cleanup step 5), so privacy and retention never read its table.
 */

/** Log entries of emails sent to this address. */
const sentTo = (email: string) => sql`exists (select 1 from jsonb_array_elements_text(${emailLog.to}) as address where lower(address) = ${email})`

registerPersonalData({
  key: 'email-log',
  label: 'privacy.kinds.emailLog',
  find: async (ctx, email) => (await ctx.db.select({ subject: emailLog.subject, source: emailLog.source, status: emailLog.status, createdAt: emailLog.createdAt })
    .from(emailLog).where(sentTo(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(emailLog).where(sentTo(email)).returning({ id: emailLog.id })).length
})

registerRetention({
  key: 'email-log',
  label: 'retention.kinds.emailLog',
  defaultDays: 90,
  minDays: 7,
  purge: async (db, before) => (await db.delete(emailLog).where(lt(emailLog.createdAt, before)).returning({ id: emailLog.id })).length
})

/** Lists a person joined, with the proof of consent (decision 0010 point 31): found, exported and erased with the address. */
registerPersonalData({
  key: 'email-bulk',
  label: 'privacy.kinds.emailBulk',
  find: async (ctx, email) => (await ctx.db.select({ plugin: emailBulkSubscriptions.plugin, list: emailBulkSubscriptions.list, status: emailBulkSubscriptions.status, consentText: emailBulkSubscriptions.consentText, source: emailBulkSubscriptions.source, requestedAt: emailBulkSubscriptions.requestedAt, confirmedAt: emailBulkSubscriptions.confirmedAt, unsubscribedAt: emailBulkSubscriptions.unsubscribedAt })
    .from(emailBulkSubscriptions).where(eq(emailBulkSubscriptions.address, email)))
    .map(row => ({ ...row, requestedAt: toIso(row.requestedAt), confirmedAt: row.confirmedAt ? toIso(row.confirmedAt) : null, unsubscribedAt: row.unsubscribedAt ? toIso(row.unsubscribedAt) : null })),
  erase: async (ctx, email) => (await ctx.db.delete(emailBulkSubscriptions).where(eq(emailBulkSubscriptions.address, email)).returning({ id: emailBulkSubscriptions.id })).length
})

/** A sign-up never confirmed: its address is not kept for ever (a confirmed or ended subscription is the proof, and stays). */
registerRetention({
  key: 'email-bulk-pending',
  label: 'retention.kinds.emailBulkPending',
  defaultDays: 30,
  minDays: 7,
  purge: async (db, before) => (await db.delete(emailBulkSubscriptions).where(and(eq(emailBulkSubscriptions.status, 'pending'), lt(emailBulkSubscriptions.requestedAt, before))).returning({ id: emailBulkSubscriptions.id })).length
})
