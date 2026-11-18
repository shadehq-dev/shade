import { and, asc, count, desc, eq, exists, gte, inArray, ne, not, or, sql, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../kernel/common.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { notFound, parseInput } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { BulkListKey, BulkSubscribersQuery, type BulkListsView, type BulkSubscriberStatus, type BulkSubscriberView } from '../shared/bulk.ts'
import { BULK_PER_DAY } from './bulk.ts'
import { emailBulkSubscriptions, emailLog, emailSuppressions } from './email.sql.ts'
import { countObjections } from './objections.ts'

/*
 * The Lists screen (decision 0010 point 31.8): every plugin's lists, who is subscribed, waiting, unsubscribed and
 * suppressed, and each plugin's bulk mail of the last 24 hours against its cap. Read only: people join and leave
 * through the plugin's own routes, and an admin blocks an address on the Email screen. Permission: `private.read`
 * (admins), as the email log: it shows addresses.
 */

const DAY_MS = 24 * 60 * 60_000
const subs = emailBulkSubscriptions

/** A block that stands now on the subscriber's address (decision 0010 point 29: a soft bounce only while it lasts). */
const blockedNow = (now: Date) => exists(sql`(select 1 from ${emailSuppressions} where ${emailSuppressions.address} = ${subs.address}
  and (${emailSuppressions.reason} <> 'soft' or ${emailSuppressions.until} > ${now}))`)

/** The rows of each status as the screen shows it: a confirmed address with a block standing counts as suppressed. */
function statusIs(status: BulkSubscriberStatus, now: Date): SQL {
  switch (status) {
    case 'subscribed': return and(eq(subs.status, 'confirmed'), not(blockedNow(now)))!
    case 'pending': return eq(subs.status, 'pending')
    case 'unsubscribed': return eq(subs.status, 'unsubscribed')
    case 'suppressed': return or(inArray(subs.status, ['bounced', 'complained']), and(eq(subs.status, 'confirmed'), blockedNow(now)))!
  }
}

const shownStatus = (row: { status: string, blocked: boolean }): BulkSubscriberStatus =>
  row.status === 'confirmed' ? (row.blocked ? 'suppressed' : 'subscribed') : row.status === 'pending' || row.status === 'unsubscribed' ? row.status : 'suppressed'

/** Every list with its counts, each plugin's bulk mail of the last 24 hours, and the objections kept. */
export async function listBulkLists(ctx: ServiceContext, now = new Date()): Promise<BulkListsView> {
  assertCan(ctx.actor, 'private.read')
  const counted = (status: BulkSubscriberStatus) => sql<number>`count(*) filter (where ${statusIs(status, now)})`.mapWith(Number)
  const [lists, sends, objections] = await Promise.all([
    ctx.db.select({ plugin: subs.plugin, list: subs.list, subscribed: counted('subscribed'), pending: counted('pending'), unsubscribed: counted('unsubscribed'), suppressed: counted('suppressed') })
      .from(subs).groupBy(subs.plugin, subs.list).orderBy(asc(subs.plugin), asc(subs.list)),
    // Counted as the cap counts them (`sendBulkEmail`): a send refused for a block is no send.
    ctx.db.select({ plugin: emailLog.source, sent: count() }).from(emailLog)
      .where(and(eq(emailLog.kind, 'bulk'), gte(emailLog.createdAt, new Date(now.getTime() - DAY_MS)), ne(emailLog.status, 'suppressed')))
      .groupBy(emailLog.source),
    countObjections(ctx.db)
  ])
  const sent = new Map(sends.map(row => [row.plugin, row.sent]))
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
  if (!BulkListKey.safeParse(plugin).success || !BulkListKey.safeParse(list).success) throw notFound({ key: 'email.errors.noList' }, 'There is no such list')
  const ofList = and(eq(subs.plugin, plugin), eq(subs.list, list))
  const [any] = await ctx.db.select({ id: subs.id }).from(subs).where(ofList).limit(1)
  if (!any) throw notFound({ key: 'email.errors.noList' }, 'There is no such list')
  const where = parsed.status ? and(ofList, statusIs(parsed.status, now)) : ofList
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select({ id: subs.id, address: subs.address, status: subs.status, source: subs.source, requestedAt: subs.requestedAt, confirmedAt: subs.confirmedAt, unsubscribedAt: subs.unsubscribedAt, endedBy: subs.endedBy, blocked: sql<boolean>`${blockedNow(now)}` })
      .from(subs).where(where).orderBy(desc(subs.requestedAt), asc(subs.address)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(subs).where(where)
  ])
  return {
    items: rows.map(row => ({
      id: row.id,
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
