import { createHash, randomBytes } from 'node:crypto'
import { and, count, eq, gte, inArray, ne } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { pluginOfContext } from '../../../kernel/context.ts'
import { forbidden, notFound, parseInput } from '../../../kernel/errors.ts'
import { requireCapability } from '../../../kernel/plugins/capabilities/index.ts'
import {
  BulkTokenInput, CONFIRM_URL_PLACEHOLDER, ImportBulkSubscribersInput, RequestBulkSubscriptionInput, SendBulkEmailInput, UnsubscribeBulkInput,
  type BulkSubscriptionRef, type ImportBulkSubscribersResult, type RequestBulkSubscriptionResult, type SendBulkEmailResult
} from '../shared/bulk.ts'
import { emailBulkSubscriptions, emailLog } from './email.sql.ts'
import { deliverEmail } from './email.ts'
import { liftObjection, objectedAmong } from './objections.ts'
import { suppressedAmong } from './suppressions.ts'

/*
 * Bulk mail rules (decision 0010 point 31, batch C4 of 0049). Transactional mail (`sendEmail`) is part of serving
 * someone and never waits for any of this; mail to a list goes only through `sendBulkEmail`, to confirmed subscribers,
 * one message each, with its own cap, kept out of the day's limit so it can never use up an order confirmation's room.
 */

/** A confirmation link works this long. */
export const CONFIRM_TTL_MS = 7 * 24 * 60 * 60_000
/** One confirmation mail per subscription an hour: asking again changes nothing, so nobody's inbox can be filled by sign-ups. */
export const CONFIRM_COOLDOWN_MS = 60 * 60_000
/** At most this many confirmation mails an hour for one plugin, whoever signs up. */
export const CONFIRMS_PER_HOUR = 200
/** At most this many bulk mails in 24 hours for one plugin. */
export const BULK_PER_DAY = 5000

const HOUR_MS = 60 * 60_000
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')
const newToken = () => randomBytes(32).toString('base64url')

/** The plugin a bulk call is made by; core's own code has no lists, and a plugin needs the `email` capability. */
async function bulkPlugin(ctx: ServiceContext): Promise<string> {
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'email.errors.bulkPluginsOnly' }, 'Lists belong to a plugin')
  await requireCapability(ctx, 'email')
  return plugin
}

/** `base` with the token as its `token` parameter. */
function linkWith(base: string, token: string): string {
  const url = new URL(base)
  url.searchParams.set('token', token)
  return url.toString()
}

/**
 * A person asked to join a list (double opt-in, decision 0010 point 31): a `pending` subscription with the proof of
 * what they were shown and when, and a confirmation mail with a link that works once for a week. Nothing from the list
 * is sent before they follow it.
 * - Blocked addresses (a hard bounce, a complaint, an admin's block) get no mail: `blocked`. A person who left the
 *   list can join again the same way, through a new confirmation.
 * - One confirmation a subscription an hour (`cooldown`) and `CONFIRMS_PER_HOUR` a plugin (`limited`), so sign-ups cannot be
 *   used to fill someone's inbox, or to send mail in the instance's name at will.
 * The confirmation mail is transactional: it carries no list content. A plugin's public route answers the visitor the same
 * whatever the status was, so it never says whether an address is known.
 */
export async function requestBulkSubscription(ctx: ServiceContext, input: RequestBulkSubscriptionInput, now = new Date()): Promise<RequestBulkSubscriptionResult> {
  const plugin = await bulkPlugin(ctx)
  const { list, consentText, source, confirmUrl, subject, text, ...rest } = parseInput(RequestBulkSubscriptionInput, input)
  const address = rest.address.toLowerCase()
  if ((await suppressedAmong(ctx.db, [address], now)).size) return { status: 'blocked' }
  const token = newToken()
  const decided = await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(emailBulkSubscriptions)
      .where(and(eq(emailBulkSubscriptions.plugin, plugin), eq(emailBulkSubscriptions.list, list), eq(emailBulkSubscriptions.address, address))).for('update')
    if (row?.status === 'confirmed') return 'already' as const
    if (row?.confirmSentAt && now.getTime() - row.confirmSentAt.getTime() < CONFIRM_COOLDOWN_MS) return 'cooldown' as const
    const [counted] = await tx.select({ value: count() }).from(emailBulkSubscriptions)
      .where(and(eq(emailBulkSubscriptions.plugin, plugin), gte(emailBulkSubscriptions.confirmSentAt, new Date(now.getTime() - HOUR_MS))))
    if ((counted?.value ?? 0) >= CONFIRMS_PER_HOUR) return 'limited' as const
    const fresh = {
      status: 'pending', consentText, source: source ?? null, requestedAt: now, confirmedAt: null,
      confirmTokenHash: hashOf(token), confirmExpiresAt: new Date(now.getTime() + CONFIRM_TTL_MS), confirmSentAt: now,
      unsubscribedAt: null, endedBy: null
    }
    if (row) await tx.update(emailBulkSubscriptions).set(fresh).where(eq(emailBulkSubscriptions.id, row.id))
    else await tx.insert(emailBulkSubscriptions).values({ ...fresh, plugin, list, address, unsubscribeToken: newToken() })
    return 'write' as const
  })
  if (decided !== 'write') return { status: decided }
  await deliverEmail(ctx, { to: [address], subject, text: text.replaceAll(CONFIRM_URL_PLACEHOLDER, linkWith(confirmUrl, token)) })
  return { status: 'sent' }
}

/**
 * The person followed the confirmation link: the subscription is `confirmed`, with the time as the proof. NOT_FOUND for
 * a token that is wrong, expired or another plugin's, all alike. Following it again changes nothing; a link from before
 * the person unsubscribed never joins them again.
 */
export async function confirmBulkSubscription(ctx: ServiceContext, input: { token: string }, now = new Date()): Promise<BulkSubscriptionRef> {
  const plugin = await bulkPlugin(ctx)
  const { token } = parseInput(BulkTokenInput, input)
  const [row] = await ctx.db.select().from(emailBulkSubscriptions)
    .where(and(eq(emailBulkSubscriptions.plugin, plugin), eq(emailBulkSubscriptions.confirmTokenHash, hashOf(token))))
  if (!row || !row.confirmExpiresAt || row.confirmExpiresAt <= now || (row.status !== 'pending' && row.status !== 'confirmed')) {
    throw notFound({ key: 'email.errors.noSubscription' }, 'That link is not valid')
  }
  if (row.status === 'pending') {
    await ctx.db.update(emailBulkSubscriptions).set({ status: 'confirmed', confirmedAt: now }).where(eq(emailBulkSubscriptions.id, row.id))
    // The person agreed again themselves: an objection kept from an earlier erasure no longer stands (`objections.ts`).
    await liftObjection(ctx, row.address)
  }
  return { list: row.list, address: row.address }
}

/**
 * The person left the list, by the link in a mail or by their mail program's one click (RFC 8058, `via: 'one-click'`):
 * the subscription is `unsubscribed` and gets no more mail; the proof stays, so the address is not asked again. The token is
 * random and belongs to one subscription, so one link opens one list for one address and nothing else. NOT_FOUND for any
 * other token; leaving twice is fine.
 */
export async function unsubscribeBulk(ctx: ServiceContext, input: { token: string, via?: 'one-click' | 'link' }, now = new Date()): Promise<BulkSubscriptionRef> {
  const plugin = await bulkPlugin(ctx)
  const { token, via } = parseInput(UnsubscribeBulkInput, input)
  const [row] = await ctx.db.select().from(emailBulkSubscriptions)
    .where(and(eq(emailBulkSubscriptions.plugin, plugin), eq(emailBulkSubscriptions.unsubscribeToken, token)))
  if (!row) throw notFound({ key: 'email.errors.noSubscription' }, 'That link is not valid')
  if (row.status === 'pending' || row.status === 'confirmed') {
    await ctx.db.update(emailBulkSubscriptions).set({ status: 'unsubscribed', unsubscribedAt: now, endedBy: via }).where(eq(emailBulkSubscriptions.id, row.id))
  }
  return { list: row.list, address: row.address }
}

/**
 * One mail of a list, to one confirmed subscriber (decision 0010 point 31). It carries `List-Unsubscribe` with the
 * subscriber's own link and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058), and a footer with the same link.
 * Nothing is sent to an address that is not `confirmed` on this list, or is blocked or kept as an erased person's
 * objection (`suppressed`); the same checks run
 * again when a failed send is tried again. Bulk mail is logged as `bulk`, is not counted toward the emails-per-day
 * limit, and has a cap of its own per plugin (`BULK_PER_DAY`): it can never take the room an order confirmation needs.
 */
export async function sendBulkEmail(ctx: ServiceContext, input: SendBulkEmailInput, now = new Date()): Promise<SendBulkEmailResult> {
  const plugin = await bulkPlugin(ctx)
  const { list, subject, text, unsubscribeUrl, language, ...rest } = parseInput(SendBulkEmailInput, input)
  const to = rest.to.toLowerCase()
  const [row] = await ctx.db.select().from(emailBulkSubscriptions)
    .where(and(eq(emailBulkSubscriptions.plugin, plugin), eq(emailBulkSubscriptions.list, list), eq(emailBulkSubscriptions.address, to), eq(emailBulkSubscriptions.status, 'confirmed')))
  if (!row) return { sent: false, reason: 'not-subscribed' }
  // An erased person's objection (`objections.ts`) holds even if a row came back without their own confirmation.
  if ((await objectedAmong(ctx, [to])).size) return { sent: false, reason: 'suppressed' }
  const [counted] = await ctx.db.select({ value: count() }).from(emailLog)
    .where(and(eq(emailLog.kind, 'bulk'), eq(emailLog.source, plugin), gte(emailLog.createdAt, new Date(now.getTime() - 24 * HOUR_MS)), ne(emailLog.status, 'suppressed')))
  if ((counted?.value ?? 0) >= BULK_PER_DAY) return { sent: false, reason: 'limited' }
  const link = linkWith(unsubscribeUrl, row.unsubscribeToken)
  const footer = language === 'nl'
    ? `\n\n--\nJe krijgt deze mail omdat je je hebt aangemeld. Afmelden: ${link}`
    : `\n\n--\nYou receive this email because you subscribed. Unsubscribe: ${link}`
  const result = await deliverEmail(ctx, { to: [to], subject, text: text + footer }, {}, {
    plugin,
    list,
    headers: { 'List-Unsubscribe': `<${link}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'Precedence': 'bulk' }
  })
  // Accepted, or waiting on the queue to be tried again (which checks the list again); only a blocked address is refused.
  return result.suppressed.length ? { sent: false, reason: 'suppressed' } : { sent: true }
}

/** At most this many addresses in one import call. */
export const IMPORT_BATCH = 1000

/**
 * Subscribers who agreed elsewhere (a list moved from another tool), added as `confirmed` with the proof the plugin
 * gives: the consent text they agreed to, where (`source`, such as the tool's name) and when. No confirmation mail. Never
 * added: a blocked address (`blocked`), an erased person's objection (`objected`, `objections.ts`), anyone who left
 * this list (`left`: unsubscribed, bounced or complained; only a new confirmation joins them again) or who is
 * subscribed already (`already`). Counts only, never which addresses. Up to `IMPORT_BATCH` addresses a call.
 */
export async function importBulkSubscribers(ctx: ServiceContext, input: ImportBulkSubscribersInput, now = new Date()): Promise<ImportBulkSubscribersResult> {
  const plugin = await bulkPlugin(ctx)
  const { list, consentText, source, confirmedAt, ...rest } = parseInput(ImportBulkSubscribersInput, input)
  const addresses = [...new Set(rest.addresses.map(address => address.toLowerCase()))]
  const result: ImportBulkSubscribersResult = { imported: 0, already: 0, left: 0, blocked: 0, objected: 0 }
  const blocked = await suppressedAmong(ctx.db, addresses, now)
  const objected = await objectedAmong(ctx, addresses)
  const existing = new Map((await ctx.db.select({ address: emailBulkSubscriptions.address, status: emailBulkSubscriptions.status }).from(emailBulkSubscriptions)
    .where(and(eq(emailBulkSubscriptions.plugin, plugin), eq(emailBulkSubscriptions.list, list), inArray(emailBulkSubscriptions.address, addresses))))
    .map(row => [row.address, row.status]))
  const when = confirmedAt ? new Date(confirmedAt) : now
  const fresh: (typeof emailBulkSubscriptions.$inferInsert)[] = []
  const pending: string[] = []
  for (const address of addresses) {
    const status = existing.get(address)
    if (blocked.has(address)) result.blocked++
    else if (objected.has(address)) result.objected++
    else if (status === 'confirmed') result.already++
    else if (status && status !== 'pending') result.left++
    else if (status === 'pending') pending.push(address)
    else fresh.push({ plugin, list, address, status: 'confirmed', consentText, source, requestedAt: when, confirmedAt: when, unsubscribeToken: newToken() })
  }
  await ctx.db.transaction(async (tx) => {
    if (fresh.length) result.imported += (await tx.insert(emailBulkSubscriptions).values(fresh).onConflictDoNothing().returning({ id: emailBulkSubscriptions.id })).length
    // A sign-up waiting for its confirmation is confirmed by the proof the import brings.
    if (pending.length) {
      result.imported += (await tx.update(emailBulkSubscriptions).set({ status: 'confirmed', consentText, source, confirmedAt: when, confirmTokenHash: null, confirmExpiresAt: null })
        .where(and(eq(emailBulkSubscriptions.plugin, plugin), eq(emailBulkSubscriptions.list, list), eq(emailBulkSubscriptions.status, 'pending'), inArray(emailBulkSubscriptions.address, pending)))
        .returning({ id: emailBulkSubscriptions.id })).length
    }
  })
  return result
}
