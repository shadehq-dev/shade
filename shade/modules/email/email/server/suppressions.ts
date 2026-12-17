import { and, count, desc, eq, gt, gte, inArray, lt, ne, or } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import type { Paginated } from '../../../../kernel/common.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { notFound, parseInput } from '../../../../kernel/errors.ts'
import type { Cache } from '../../../../kernel/ports.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { createRegistry } from '../../../../kernel/registry.ts'
import { normalizeUuid, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { BlockEmailAddressInput, EmailSuppressionQuery, type EmailSuppression, type SuppressionReason } from '../shared/email.ts'
import { emailLog, emailSuppressions } from './email.sql.ts'
import { endSubscriptions } from './bulk-lists.ts'
import { keepObjection } from './objections.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'

/*
 * The addresses SHADE does not send to (decision 0013 point 22.2). A hard bounce, a complaint and an admin's block hold
 * until an admin lifts them (a hard bounce also when a mail with a link to the address is delivered); a soft bounce
 * counts, and three within seven days block the address for seven days. Mail with a link is never held back
 * (`sendEmail`). Only kind, address, where it came from and a short code are kept: never a message or the provider's
 * whole answer.
 */

const SOFT_BOUNCES_TO_BLOCK = 3
const SOFT_WINDOW_MS = 7 * 24 * 60 * 60_000
const DAY_MS = 24 * 60 * 60_000

/** Which reason wins when an address has more than one: a complaint is never undone by a bounce. */
const STRENGTH: Record<SuppressionReason, number> = { soft: 0, hard: 1, manual: 2, complaint: 3 }

/** What came in: a confirmed event from a provider, or an admin's block. */
interface SuppressionEvent {
  kind: SuppressionReason
  address: string
  source: 'brevo' | 'smtp' | 'admin'
  /** A short code (`550`); scrubbed of anything longer. */
  code?: string
}

const normal = (address: string) => address.trim().toLowerCase()
const shortCode = (code: string | undefined) => (code && /^[\w.-]{1,20}$/.test(code) ? code : null)

/** Whether a row blocks mail now. */
const blocks = (row: { reason: string, until: Date | null }, now: Date) => row.reason !== 'soft' || (!!row.until && row.until > now)

/** The addresses among `addresses` that are blocked now (lower case). */
export async function suppressedAmong(ctx: DataContext, addresses: readonly string[], now = new Date()): Promise<Set<string>> {
  const wanted = [...new Set(addresses.map(normal))]
  if (!wanted.length) return new Set()
  const rows = await db(ctx).select({ address: emailSuppressions.address, reason: emailSuppressions.reason, until: emailSuppressions.until })
    .from(emailSuppressions).where(inArray(emailSuppressions.address, wanted))
  return new Set(rows.filter(row => blocks(row, now)).map(row => row.address))
}

/**
 * Records a confirmed bounce or complaint, or an admin's block. Returns whether the address is blocked afterwards.
 * A stronger reason replaces a weaker one; a soft bounce on an address blocked for another reason only moves `last_at`.
 * The row is read locked, in a transaction, and a first event that loses the race to insert reads it again: two events
 * at once (an SMTP refusal and the provider's hourly run) both count.
 */
export async function recordSuppression(db: DbOrTx, event: SuppressionEvent, now = new Date()): Promise<boolean> {
  const address = normal(event.address)
  const code = shortCode(event.code)
  const once = () => db.transaction(async (tx) => {
    const [row] = await tx.select().from(emailSuppressions).where(eq(emailSuppressions.address, address)).for('update')
    if (!row) {
      const soft = event.kind === 'soft'
      const [added] = await tx.insert(emailSuppressions).values({ address, reason: event.kind, source: event.source, code, softCount: soft ? 1 : 0, until: null, firstAt: now, lastAt: now })
        .onConflictDoNothing().returning({ id: emailSuppressions.id })
      return added ? !soft : null
    }
    return update(tx, row, event, code, now)
  })
  const recorded = await once() ?? await once()
  if (recorded === null) throw new Error('The blocked address could not be recorded: its row went while it was written')
  // A hard bounce or a complaint ends the address's bulk subscriptions too (decision 0013 point 24).
  if (event.kind === 'hard' || event.kind === 'complaint') await endSubscriptions(db, address, event.kind, now)
  return recorded
}

/** Adds an event to an address's row, locked by the caller. */
async function update(db: DbOrTx, row: typeof emailSuppressions.$inferSelect, event: SuppressionEvent, code: string | null, now: Date): Promise<boolean> {
  if (event.kind === 'soft') {
    if (row.reason !== 'soft') {
      await db.update(emailSuppressions).set({ lastAt: now }).where(eq(emailSuppressions.id, row.id))
      return true
    }
    // Counted within seven days of the last one; three block the address for seven days.
    const softCount = now.getTime() - row.lastAt.getTime() <= SOFT_WINDOW_MS ? row.softCount + 1 : 1
    const until = softCount >= SOFT_BOUNCES_TO_BLOCK ? new Date(now.getTime() + SOFT_WINDOW_MS) : row.until
    await db.update(emailSuppressions).set({ softCount, until, source: event.source, code: code ?? row.code, lastAt: now }).where(eq(emailSuppressions.id, row.id))
    return blocks({ reason: 'soft', until }, now)
  }
  const reason = STRENGTH[event.kind] >= STRENGTH[row.reason as SuppressionReason] ? event.kind : row.reason
  await db.update(emailSuppressions)
    .set({ reason, until: null, ...(reason === event.kind ? { source: event.source, code } : {}), ...(row.reason === 'soft' ? { firstAt: now } : {}), lastAt: now })
    .where(eq(emailSuppressions.id, row.id))
  return true
}

/** A mail with a link went out to these addresses: a hard or soft bounce is lifted (decision 0013 point 22.3); a complaint or a block stays. */
export async function liftAfterLinkDelivery(db: DbOrTx, addresses: readonly string[]): Promise<void> {
  const wanted = [...new Set(addresses.map(normal))]
  if (!wanted.length) return
  await db.delete(emailSuppressions).where(and(inArray(emailSuppressions.address, wanted), inArray(emailSuppressions.reason, ['hard', 'soft'])))
}

/** Moves the log entry of a sent message to `bounced` or `complained`, found by the provider's message id. */
export async function markLogEntry(db: DbOrTx, messageId: string, kind: 'hard' | 'soft' | 'complaint'): Promise<void> {
  if (kind === 'soft') return
  await db.update(emailLog).set({ status: kind === 'complaint' ? 'complained' : 'bounced' })
    .where(and(eq(emailLog.providerMessageId, messageId), inArray(emailLog.status, ['sent', 'bounced'])))
}

/**
 * Who relies on an address (decision 0013 point 22.3): the team (its members)
 * register here, and the `email-suppressed` alert asks. Each answers with a label per address it knows, never the
 * address itself ("the team member Ann").
 */
type AddressWatcher = (db: DbOrTx, addresses: readonly string[]) => Promise<{ address: string, label: string }[]>
const WATCHERS = createRegistry<AddressWatcher>('address watcher', 'refuse')

export function registerAddressWatcher(name: string, watcher: AddressWatcher): void {
  WATCHERS.register(name, watcher)
}

/** The labels of the watched addresses blocked since `since` (for the alert), one per address and watcher. */
export async function watchedSuppressionsSince(ctx: DataContext, since: Date, now = new Date()): Promise<string[]> {
  const rows = await db(ctx).select({ address: emailSuppressions.address, reason: emailSuppressions.reason, until: emailSuppressions.until })
    .from(emailSuppressions).where(gte(emailSuppressions.lastAt, since))
  const addresses = rows.filter(row => blocks(row, now)).map(row => row.address)
  if (!addresses.length) return []
  const labels: string[] = []
  for (const watcher of WATCHERS.values()) labels.push(...(await watcher(db(ctx), addresses)).map(found => found.label))
  return [...new Set(labels)]
}

const view = (row: typeof emailSuppressions.$inferSelect): EmailSuppression => ({
  id: row.id,
  address: row.address,
  reason: row.reason as SuppressionReason,
  source: row.source as EmailSuppression['source'],
  since: toIso(row.firstAt),
  lastAt: toIso(row.lastAt),
  until: row.until ? toIso(row.until) : null
})

/**
 * The blocked addresses, the last event first, for the Email screen. Permission: `settings.update`. Soft bounces that
 * do not block (yet, or any more) are left out.
 */
export async function listEmailSuppressions(ctx: ServiceContext, query: z.input<typeof EmailSuppressionQuery>, now = new Date()): Promise<Paginated<EmailSuppression>> {
  assertCan(ctx.actor, 'settings.update')
  const parsed = parseInput(EmailSuppressionQuery, query)
  const { limit, offset } = pageOf(parsed)
  const blocking = or(ne(emailSuppressions.reason, 'soft'), gt(emailSuppressions.until, now))
  const [rows, [total]] = await Promise.all([
    db(ctx).select().from(emailSuppressions).where(blocking).orderBy(desc(emailSuppressions.lastAt)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(emailSuppressions).where(blocking)
  ])
  return { items: rows.map(view), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** An admin blocks an address (`manual`). Permission: `settings.update`; audited with the entry's id, never the address. */
export async function blockEmailAddress(ctx: ServiceContext, input: BlockEmailAddressInput): Promise<EmailSuppression> {
  assertCan(ctx.actor, 'settings.update')
  const { address } = parseInput(BlockEmailAddressInput, input)
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await recordSuppression(tx, { kind: 'manual', address, source: 'admin' })
    const [row] = await tx.select().from(emailSuppressions).where(eq(emailSuppressions.address, normal(address)))
    await recordAudit(withDb(ctx, tx), ctx, { action: 'email.suppressions.update', targetType: 'email-suppression', targetId: row!.id, summary: 'Blocked an email address', meta: { change: 'block', reason: row!.reason } })
    return view(row!)
  })
}

/**
 * An admin lifts a block, whatever its reason. Permission: `settings.update`; audited with the entry's id. NOT_FOUND
 * for none, and for an id that is no UUID.
 */
export async function unblockEmailAddress(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const key = normalizeUuid(id)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = key ? await tx.delete(emailSuppressions).where(eq(emailSuppressions.id, key)).returning() : []
    if (!row) throw notFound({ key: 'email.errors.noSuppression' }, 'That address is not blocked')
    await recordAudit(withDb(ctx, tx), ctx, { action: 'email.suppressions.update', targetType: 'email-suppression', targetId: row.id, summary: 'Unblocked an email address', meta: { change: 'unblock', reason: row.reason } })
  })
}

/** The cache key that says a webhook event arrived lately (the Email screen's "events arrive"); 30 days. */
const EVENT_SEEN_KEY = 'email:event-seen'
export async function noteEmailEvent(cache: Cache | undefined, now = new Date()): Promise<void> {
  await cache?.set(EVENT_SEEN_KEY, now.getTime(), 30 * DAY_MS)
}
export async function emailEventSeenLately(cache: Cache | undefined): Promise<boolean> {
  return typeof await cache?.get<number>(EVENT_SEEN_KEY) === 'number'
}

// Personal data (decision 0017): found, exported and erased with the address. Erasing lets mail reach it again, except
// list mail after a complaint: that objection is kept as a keyed hash (`objections.ts`, reported by the mailing lists' `mailing-lists`).
registerPersonalData({
  key: 'email-suppressions',
  label: 'privacy.kinds.emailSuppressions',
  find: async (ctx, email) => (await db(ctx).select().from(emailSuppressions).where(eq(emailSuppressions.address, normal(email))))
    .map(row => ({ reason: row.reason, source: row.source, since: toIso(row.firstAt), lastAt: toIso(row.lastAt) })),
  erase: async (ctx, email) => {
    const erased = await db(ctx).delete(emailSuppressions).where(eq(emailSuppressions.address, normal(email))).returning({ reason: emailSuppressions.reason })
    if (erased.some(row => row.reason === 'complaint')) await keepObjection(ctx, email)
    return erased.length
  }
})

registerRetention({
  key: 'email-suppressions',
  label: 'retention.kinds.emailSuppressions',
  defaultDays: 365,
  minDays: 30,
  purge: own(async (db, before) => (await db.delete(emailSuppressions).where(lt(emailSuppressions.lastAt, before)).returning({ id: emailSuppressions.id })).length)
})
