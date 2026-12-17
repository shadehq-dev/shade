import { createHash, randomBytes } from 'node:crypto'
import { and, count, eq, gte, inArray } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { moduleOfContext, withDb, inTransaction } from '../../../../kernel/context.ts'
import { forbidden, notFound, parseInput } from '../../../../kernel/errors.ts'
import { coreCatalogue, messagesFrom } from '../../../../kernel/messages.ts'
import { requireCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { confirmContact, contactEmail, contactIdOf, findOrAddContacts } from '../../../../modules/contacts/contacts/server/index.ts'
import { readSiteSettings } from '../../../../modules/settings/settings/server/index.ts'
import { bulkSentPerModule, deliverEmail, liftObjection, objectedAmong, suppressedAmong } from '../../../../modules/email/email/server/index.ts'
import {
  BulkTokenInput, CONFIRM_URL_PLACEHOLDER, ImportBulkSubscribersInput, RequestBulkSubscriptionInput, SendBulkEmailInput, UnsubscribeBulkInput,
  type BulkSubscriptionRef, type ImportBulkSubscribersResult, type RequestBulkSubscriptionResult, type SendBulkEmailResult
} from '../shared/mailing-lists.ts'
import { mailingListSubscriptions as subs } from './mailing-lists.sql.ts'
import './state.ts'
import { db } from './data.ts'

/*
 * Bulk mail rules (decision 0013 point 24, batch C4 of 0002), keyed to contacts (decision 0002 point 21.12). Transactional
 * mail (`sendEmail`) is part of serving someone and never waits for any of this; mail to a list goes only through
 * `sendBulkEmail`, to confirmed subscribers, one message each, with its own cap, kept out of the day's limit so it can
 * never use up an order confirmation's room. A module names people by address; the list keeps their contact.
 */

/** A confirmation link works this long. */
export const CONFIRM_TTL_MS = 7 * 24 * 60 * 60_000
/** One confirmation mail per subscription an hour: asking again changes nothing, so nobody's inbox can be filled by sign-ups. */
export const CONFIRM_COOLDOWN_MS = 60 * 60_000
/** At most this many confirmation mails an hour for one module, whoever signs up. */
export const CONFIRMS_PER_HOUR = 200
/** At most this many bulk mails in 24 hours for one module. */
export const BULK_PER_DAY = 5000

const HOUR_MS = 60 * 60_000
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')
const newToken = () => randomBytes(32).toString('base64url')

/** The module a bulk call is made by; core's own code has no lists, and a module needs the `email` capability. */
async function bulkModule(ctx: ServiceContext): Promise<string> {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'mailingLists.errors.bulkModulesOnly' }, 'Lists belong to a plugin')
  await requireCapability(ctx, 'email')
  return plugin
}

/** `base` with the token as its `token` parameter. */
function linkWith(base: string, token: string): string {
  const url = new URL(base)
  url.searchParams.set('token', token)
  return url.toString()
}

/** The subscription a token opened, as the module is told. */
const refOf = (row: { list: string, address: string, contactId: string }): BulkSubscriptionRef => ({ list: row.list, address: row.address, contactId: row.contactId })

/**
 * A person asked to join a list (double opt-in, decision 0013 point 24): a `pending` subscription with the proof of
 * what they were shown and when, and a confirmation mail with a link that works once for a week. Nothing from the list
 * is sent before they follow it. The address's contact is found or added; it is confirmed only by the link.
 * - Blocked addresses (a hard bounce, a complaint, an admin's block) get no mail: `blocked`. A person who left the
 *   list can join again the same way, through a new confirmation.
 * - One confirmation a subscription an hour (`cooldown`) and `CONFIRMS_PER_HOUR` a module (`limited`), so sign-ups cannot be
 *   used to fill someone's inbox, or to send mail in the instance's name at will.
 * The confirmation mail is transactional: it carries no list content. A module's public route answers the visitor the same
 * whatever the status was, so it never says whether an address is known.
 */
export async function requestBulkSubscription(ctx: ServiceContext, input: RequestBulkSubscriptionInput, now = new Date()): Promise<RequestBulkSubscriptionResult> {
  const plugin = await bulkModule(ctx)
  const { list, consentText, source, confirmUrl, subject, text, ...rest } = parseInput(RequestBulkSubscriptionInput, input)
  const address = rest.address.toLowerCase()
  if ((await suppressedAmong(ctx, [address], now)).size) return { status: 'blocked' }
  const token = newToken()
  const decided = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const contactId = (await findOrAddContacts(withDb(ctx, tx), [address])).get(address)!
    const [row] = await tx.select().from(subs)
      .where(and(eq(subs.module, plugin), eq(subs.list, list), eq(subs.contactId, contactId))).for('update')
    if (row?.status === 'confirmed') return 'already' as const
    if (row?.confirmSentAt && now.getTime() - row.confirmSentAt.getTime() < CONFIRM_COOLDOWN_MS) return 'cooldown' as const
    const [counted] = await tx.select({ value: count() }).from(subs)
      .where(and(eq(subs.module, plugin), gte(subs.confirmSentAt, new Date(now.getTime() - HOUR_MS))))
    if ((counted?.value ?? 0) >= CONFIRMS_PER_HOUR) return 'limited' as const
    const fresh = {
      status: 'pending', consentText, source: source ?? null, requestedAt: now, confirmedAt: null,
      confirmTokenHash: hashOf(token), confirmExpiresAt: new Date(now.getTime() + CONFIRM_TTL_MS), confirmSentAt: now,
      unsubscribedAt: null, endedBy: null
    }
    if (row) await tx.update(subs).set(fresh).where(eq(subs.id, row.id))
    else await tx.insert(subs).values({ ...fresh, module: plugin, list, contactId, unsubscribeToken: newToken() })
    return 'write' as const
  })
  if (decided !== 'write') return { status: decided }
  await deliverEmail(ctx, { to: [address], subject, text: text.replaceAll(CONFIRM_URL_PLACEHOLDER, linkWith(confirmUrl, token)) })
  return { status: 'sent' }
}

/** The columns a token's answer needs: the list, the contact and its address. */
const refColumns = { id: subs.id, status: subs.status, list: subs.list, contactId: subs.contactId, confirmExpiresAt: subs.confirmExpiresAt, address: contactEmail(subs.contactId) }

/**
 * The person followed the confirmation link: the subscription is `confirmed`, with the time as the proof, and so is
 * their contact (they proved the address, decision 0002 point 24). NOT_FOUND for a token that is wrong, expired or
 * another module's, all alike. Following it again changes nothing; a link from before the person unsubscribed never
 * joins them again.
 */
export async function confirmBulkSubscription(ctx: ServiceContext, input: { token: string }, now = new Date()): Promise<BulkSubscriptionRef> {
  const plugin = await bulkModule(ctx)
  const { token } = parseInput(BulkTokenInput, input)
  const [row] = await db(ctx).select(refColumns).from(subs)
    .where(and(eq(subs.module, plugin), eq(subs.confirmTokenHash, hashOf(token))))
  if (!row || !row.confirmExpiresAt || row.confirmExpiresAt <= now || (row.status !== 'pending' && row.status !== 'confirmed')) {
    throw notFound({ key: 'mailingLists.errors.noSubscription' }, 'That link is not valid')
  }
  if (row.status === 'pending') {
    await db(ctx).update(subs).set({ status: 'confirmed', confirmedAt: now }).where(eq(subs.id, row.id))
    await confirmContact(ctx, row.contactId)
    // The person agreed again themselves: an objection kept from an earlier erasure no longer stands (email's objections).
    await liftObjection(ctx, row.address)
  }
  return refOf(row)
}

/**
 * The person left the list, by the link in a mail or by their mail program's one click (RFC 8058, `via: 'one-click'`):
 * the subscription is `unsubscribed` and gets no more mail; the proof stays, so the address is not asked again. The token is
 * random and belongs to one subscription, so one link opens one list for one address and nothing else. NOT_FOUND for any
 * other token; leaving twice is fine.
 */
export async function unsubscribeBulk(ctx: ServiceContext, input: { token: string, via?: 'one-click' | 'link' }, now = new Date()): Promise<BulkSubscriptionRef> {
  const plugin = await bulkModule(ctx)
  const { token, via } = parseInput(UnsubscribeBulkInput, input)
  const [row] = await db(ctx).select(refColumns).from(subs)
    .where(and(eq(subs.module, plugin), eq(subs.unsubscribeToken, token)))
  if (!row) throw notFound({ key: 'mailingLists.errors.noSubscription' }, 'That link is not valid')
  if (row.status === 'pending' || row.status === 'confirmed') {
    await db(ctx).update(subs).set({ status: 'unsubscribed', unsubscribedAt: now, endedBy: via }).where(eq(subs.id, row.id))
  }
  return refOf(row)
}

/**
 * One mail of a list, to one confirmed subscriber (decision 0013 point 24). It carries `List-Unsubscribe` with the
 * subscriber's own link and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058), and a footer with the same link.
 * Nothing is sent to an address that is not `confirmed` on this list, or is blocked or kept as an erased person's
 * objection (`suppressed`); the same checks run
 * again when a failed send is tried again. Bulk mail is logged as `bulk`, is not counted toward the emails-per-day
 * limit, and has a cap of its own per module (`BULK_PER_DAY`): it can never take the room an order confirmation needs.
 */
export async function sendBulkEmail(ctx: ServiceContext, input: SendBulkEmailInput, now = new Date()): Promise<SendBulkEmailResult> {
  const plugin = await bulkModule(ctx)
  const { list, subject, text, unsubscribeUrl, language, ...rest } = parseInput(SendBulkEmailInput, input)
  const to = rest.to.toLowerCase()
  const contactId = await contactIdOf(ctx, to)
  const [row] = contactId
    ? await db(ctx).select().from(subs)
        .where(and(eq(subs.module, plugin), eq(subs.list, list), eq(subs.contactId, contactId), eq(subs.status, 'confirmed')))
    : []
  if (!row) return { sent: false, reason: 'not-subscribed' }
  // An erased person's objection (email's objections) holds even if a row came back without their own confirmation.
  if ((await objectedAmong(ctx, [to])).size) return { sent: false, reason: 'suppressed' }
  if (((await bulkSentPerModule(ctx, now, plugin)).get(plugin) ?? 0) >= BULK_PER_DAY) return { sent: false, reason: 'limited' }
  const link = linkWith(unsubscribeUrl, row.unsubscribeToken)
  const siteDefault = (await readSiteSettings(ctx)).languages.default
  const footer = `

--
${messagesFrom(coreCatalogue(), language ?? siteDefault, siteDefault, 'SHADE').t('mailingLists.footer', { link })}`
  const result = await deliverEmail(ctx, { to: [to], subject, text: text + footer }, {}, {
    plugin,
    list,
    headers: { 'List-Unsubscribe': `<${link}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'Precedence': 'bulk' }
  })
  // Accepted, or waiting on the queue to be tried again (which checks the list again); only a blocked address is refused.
  return result.suppressed.length ? { sent: false, reason: 'suppressed' } : { sent: true }
}

/**
 * Subscribers who agreed elsewhere (a list moved from another tool), added as `confirmed` with the proof the module
 * gives: the consent text they agreed to, where (`source`, such as the tool's name) and when. No confirmation mail, and
 * their contacts stay unconfirmed (SHADE saw no proof of the address). Never added: a blocked address (`blocked`), an
 * erased person's objection (`objected`, email's objections), anyone who left this list (`left`: unsubscribed, bounced
 * or complained; only a new confirmation joins them again) or who is subscribed already (`already`). Counts only, never
 * which addresses. Up to 1000 addresses a call.
 */
export async function importBulkSubscribers(ctx: ServiceContext, input: ImportBulkSubscribersInput, now = new Date()): Promise<ImportBulkSubscribersResult> {
  const plugin = await bulkModule(ctx)
  const { list, consentText, source, confirmedAt, ...rest } = parseInput(ImportBulkSubscribersInput, input)
  const addresses = [...new Set(rest.addresses.map(address => address.toLowerCase()))]
  const result: ImportBulkSubscribersResult = { imported: 0, already: 0, left: 0, blocked: 0, objected: 0 }
  const blocked = await suppressedAmong(ctx, addresses, now)
  const objected = await objectedAmong(ctx, addresses)
  const allowed = addresses.filter((address) => {
    if (blocked.has(address)) result.blocked++
    else if (objected.has(address)) result.objected++
    else return true
    return false
  })
  if (!allowed.length) return result
  const when = confirmedAt ? new Date(confirmedAt) : now
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const contactIds = await findOrAddContacts(withDb(ctx, tx), allowed)
    const existing = new Map((await tx.select({ contactId: subs.contactId, status: subs.status }).from(subs)
      .where(and(eq(subs.module, plugin), eq(subs.list, list), inArray(subs.contactId, [...contactIds.values()]))))
      .map(row => [row.contactId, row.status]))
    const fresh: (typeof subs.$inferInsert)[] = []
    const pending: string[] = []
    for (const contactId of contactIds.values()) {
      const status = existing.get(contactId)
      if (status === 'confirmed') result.already++
      else if (status && status !== 'pending') result.left++
      else if (status === 'pending') pending.push(contactId)
      else fresh.push({ module: plugin, list, contactId, status: 'confirmed', consentText, source, requestedAt: when, confirmedAt: when, unsubscribeToken: newToken() })
    }
    if (fresh.length) result.imported += (await tx.insert(subs).values(fresh).onConflictDoNothing().returning({ id: subs.id })).length
    // A sign-up waiting for its confirmation is confirmed by the proof the import brings.
    if (pending.length) {
      result.imported += (await tx.update(subs).set({ status: 'confirmed', consentText, source, confirmedAt: when, confirmTokenHash: null, confirmExpiresAt: null })
        .where(and(eq(subs.module, plugin), eq(subs.list, list), eq(subs.status, 'pending'), inArray(subs.contactId, pending)))
        .returning({ id: subs.id })).length
    }
  })
  return result
}
