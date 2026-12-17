import { and, eq, inArray, lt } from 'drizzle-orm'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { keepObjection, objectionSince } from '../../../../modules/email/email/server/index.ts'
import { registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { mailingListSubscriptions as subs } from './mailing-lists.sql.ts'
import './state.ts'
import { db, own } from './data.ts'

/*
 * What the mailing lists keep about people (decision 0017), registered by the lists themselves (cleanup step 5), so
 * privacy and retention never read their table.
 */

/**
 * Lists a person joined, with the proof of consent (decision 0013 point 24): found, exported and erased with the
 * person's contacts (decision 0002 point 21.12), before the contacts themselves. A person who had left a list
 * (unsubscribed, or complained) objected to list mail (GDPR Art. 21(3)): erasing them keeps that objection as a keyed
 * hash of the address only (email's objections), which `find` reports, without the hash, as kept. A complaint that
 * email blocked the address for is kept by email's own erasure as well.
 */
registerPersonalData({
  key: 'mailing-lists',
  label: 'privacy.kinds.mailingLists',
  keepReason: 'privacy.kinds.emailObjectionKept',
  find: async (ctx, email, _accountIds, contactIds) => {
    const rows = contactIds.length
      ? (await db(ctx).select({ plugin: subs.module, list: subs.list, status: subs.status, consentText: subs.consentText, source: subs.source, requestedAt: subs.requestedAt, confirmedAt: subs.confirmedAt, unsubscribedAt: subs.unsubscribedAt })
          .from(subs).where(inArray(subs.contactId, [...contactIds])))
          .map(row => ({ ...row, requestedAt: toIso(row.requestedAt), confirmedAt: row.confirmedAt ? toIso(row.confirmedAt) : null, unsubscribedAt: row.unsubscribedAt ? toIso(row.unsubscribedAt) : null }))
      : []
    const since = await objectionSince(ctx, email)
    return since ? [...rows, { objection: 'kept as a keyed hash of the address only', since: toIso(since) }] : rows
  },
  erase: async (ctx, email, _accountIds, contactIds) => {
    if (!contactIds.length) return 0
    const [left] = await db(ctx).select({ id: subs.id }).from(subs)
      .where(and(inArray(subs.contactId, [...contactIds]), inArray(subs.status, ['unsubscribed', 'complained']))).limit(1)
    if (left) await keepObjection(ctx, email)
    return (await db(ctx).delete(subs).where(inArray(subs.contactId, [...contactIds])).returning({ id: subs.id })).length
  }
})

/** A sign-up never confirmed: its contact is not kept on a list for ever (a confirmed or ended subscription is the proof, and stays). */
registerRetention({
  key: 'mailing-lists-pending',
  label: 'retention.kinds.mailingListsPending',
  defaultDays: 30,
  minDays: 7,
  purge: own(async (db, before) => (await db.delete(subs).where(and(eq(subs.status, 'pending'), lt(subs.requestedAt, before))).returning({ id: subs.id })).length)
})
