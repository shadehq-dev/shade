import { and, asc, count, desc, eq, inArray, isNotNull, not, or, sql, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../../kernel/common.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { notFound, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import { contactAddresses, contactEmail } from '../../../../modules/contacts/contacts/server/index.ts'
import { addressBlockedNow, blockedAddressesNow, bulkSentPerModule, countObjections } from '../../../../modules/email/email/server/index.ts'
import { BulkListKey, BulkSubscribersQuery, type BulkListsView, type BulkSubscriberStatus, type BulkSubscriberView } from '../shared/mailing-lists.ts'
import { mailingListSubscriptions as subs } from './mailing-lists.sql.ts'
import { BULK_PER_DAY } from './subscriptions.ts'
import { db } from './data.ts'

/*
 * The Lists screen (decision 0013 point 24.8): every module's lists, who is subscribed, waiting, unsubscribed and
 * suppressed, and each module's bulk mail of the last 24 hours against its cap. Read only: people join and leave
 * through the module's own routes, and an admin blocks an address on the Email screen. Permission: `private.read`
 * (admins), as the email log: it shows addresses.
 */

/** A block that stands now on the subscriber's address (decision 0013 point 22: a soft bounce only while it lasts). */
const blockedNow = (now: Date) => addressBlockedNow(contactEmail(subs.contactId), now)

/** The rows of each status as the screen shows it: a confirmed address with a block standing counts as suppressed. */
function statusIs(status: BulkSubscriberStatus, blocked: SQL): SQL {
  switch (status) {
    case 'subscribed': return and(eq(subs.status, 'confirmed'), not(blocked))!
    case 'pending': return eq(subs.status, 'pending')
    case 'unsubscribed': return eq(subs.status, 'unsubscribed')
    case 'suppressed': return or(inArray(subs.status, ['bounced', 'complained']), and(eq(subs.status, 'confirmed'), blocked))!
  }
}

const shownStatus = (row: { status: string, blocked: boolean }): BulkSubscriberStatus =>
  row.status === 'confirmed' ? (row.blocked ? 'suppressed' : 'subscribed') : row.status === 'pending' || row.status === 'unsubscribed' ? row.status : 'suppressed'

/** Every list with its counts, each module's bulk mail of the last 24 hours, and the objections kept. */
export async function listBulkLists(ctx: ServiceContext, now = new Date()): Promise<BulkListsView> {
  assertCan(ctx.actor, 'private.read')
  // The contacts and the standing blocks are joined once, not looked up per subscription.
  const contact = contactAddresses(ctx)
  const blocked = blockedAddressesNow(ctx, now)
  const isBlocked = isNotNull(blocked.address)
  const counted = (status: BulkSubscriberStatus) => sql<number>`count(*) filter (where ${statusIs(status, isBlocked)})`.mapWith(Number)
  const [lists, sent, objections] = await Promise.all([
    db(ctx).select({ plugin: subs.module, list: subs.list, subscribed: counted('subscribed'), pending: counted('pending'), unsubscribed: counted('unsubscribed'), suppressed: counted('suppressed') })
      .from(subs).leftJoin(contact, eq(contact.id, subs.contactId)).leftJoin(blocked, eq(blocked.address, contact.address))
      .groupBy(subs.module, subs.list).orderBy(asc(subs.module), asc(subs.list)),
    // Counted as the cap counts them (`sendBulkEmail`): a send refused for a block is no send.
    bulkSentPerModule(ctx, now),
    countObjections(ctx)
  ])
  const plugins = [...new Set([...lists.map(row => row.plugin), ...sent.keys()])].sort()
  return { lists, plugins: plugins.map(plugin => ({ plugin, sent: sent.get(plugin) ?? 0, cap: BULK_PER_DAY })), objections }
}

/**
 * One list's subscribers, the latest sign-up first, optionally of one status. NOT_FOUND for a list nobody is on (and for
 * names that cannot be a list).
 */
export async function listBulkSubscribers(ctx: ServiceContext, plugin: string, list: string, query: z.input<typeof BulkSubscribersQuery>, now = new Date()): Promise<Paginated<BulkSubscriberView>> {
  assertCan(ctx.actor, 'private.read')
  const parsed = parseInput(BulkSubscribersQuery, query)
  if (!BulkListKey.safeParse(plugin).success || !BulkListKey.safeParse(list).success) throw notFound({ key: 'mailingLists.errors.noList' }, 'There is no such list')
  const ofList = and(eq(subs.module, plugin), eq(subs.list, list))
  const [any] = await db(ctx).select({ id: subs.id }).from(subs).where(ofList).limit(1)
  if (!any) throw notFound({ key: 'mailingLists.errors.noList' }, 'There is no such list')
  const where = parsed.status ? and(ofList, statusIs(parsed.status, blockedNow(now))) : ofList
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    db(ctx).select({ id: subs.id, contactId: subs.contactId, address: contactEmail(subs.contactId), status: subs.status, source: subs.source, requestedAt: subs.requestedAt, confirmedAt: subs.confirmedAt, unsubscribedAt: subs.unsubscribedAt, endedBy: subs.endedBy, blocked: sql<boolean>`${blockedNow(now)}` })
      .from(subs).where(where).orderBy(desc(subs.requestedAt), asc(subs.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(subs).where(where)
  ])
  return {
    items: rows.map(row => ({
      id: row.id,
      contactId: row.contactId,
      address: row.address,
      status: shownStatus(row),
      source: row.source,
      requestedAt: toIso(row.requestedAt),
      confirmedAt: row.confirmedAt ? toIso(row.confirmedAt) : null,
      endedAt: row.unsubscribedAt ? toIso(row.unsubscribedAt) : null,
      endedBy: row.endedBy
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}
