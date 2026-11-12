import { breakerUnavailable, openBreakerIn } from '../../../kernel/breaker.ts'
import { and, count, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../kernel/common.ts'
import { asPlugin, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { requirePluginCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { normalizeUuid, pageOf, toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { readProviderSecrets, readProviderSettings, writeProviderSettings, neededBy, registerProviderSetup, withProviderLock } from '../../providers/server/index.ts'
import { CheckoutInput, PaymentListQuery, PaymentSettings, RefundInput, UpdatePaymentSettingsInput, type Payment, type PaymentSettingsView, type PaymentStatus } from '../shared/payments.ts'
import { createMollieProvider } from './providers/mollie.ts'
import type { PaymentProvider } from './providers/types.ts'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data.ts'
import { payments as paymentsTable } from './payments.sql.ts'
import { log } from '../../../kernel/log.ts'

/*
 * The payments service (decision 0010). Plugins call `createCheckout` and send the visitor to the
 * provider's hosted checkout; the provider's webhook updates the payment, and the plugin hears every change
 * through its `payments.onStatus`. The client enters the Mollie API key on the Payments screen.
 */

const PROVIDER = 'payments'

type Row = typeof paymentsTable.$inferSelect

/** What a plugin does when one of its payments changes: mark an order paid, release stock. Errors make the
 * provider retry the webhook. */
export type PaymentStatusHandler = (ctx: ServiceContext, payment: Payment) => Promise<void>

const handlers = new Map<string, PaymentStatusHandler>()

/** Registers a plugin's payment handler (the plugin loader does this from `payments.onStatus`). */
export function registerPaymentHandler(source: string, handler: PaymentStatusHandler): void {
  if (handlers.has(source)) throw new Error(`Payments of "${source}" already have a handler`)
  handlers.set(source, handler)
}

/** Forgets a source's handler (the plugin loader's reset before it loads again). */
export function unregisterPaymentHandler(source: string): void {
  handlers.delete(source)
}

/** Test helper. */
export function clearPaymentHandlers(): void {
  handlers.clear()
}

function toPayment(row: Row): Payment {
  return {
    id: row.id,
    source: row.source,
    reference: row.reference,
    amountCents: row.amountCents,
    refundedCents: row.refundedCents,
    currency: 'EUR',
    description: row.description,
    status: row.status as PaymentStatus,
    provider: 'mollie',
    mode: row.mode as 'test' | 'live',
    providerPaymentId: row.providerPaymentId,
    checkoutUrl: row.checkoutUrl,
    paidAt: toIsoOrNull(row.paidAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  }
}

// ─── settings ────────────────────────────────────────────────────────────────────────────────────

async function stored(db: DbOrTx): Promise<PaymentSettingsView> {
  const { settings, secrets } = await readProviderSettings(db, PROVIDER)
  const parsed = PaymentSettings.safeParse(settings)
  const mode = secrets.mollieApiKey && (settings.mode === 'live' || settings.mode === 'test') ? settings.mode : null
  const [needKey] = await db.select({ value: count() }).from(paymentsTable).where(or(
    inArray(paymentsTable.status, ['open', 'pending']),
    and(eq(paymentsTable.status, 'paid'), lt(paymentsTable.refundedCents, paymentsTable.amountCents))
  ))
  return { settings: parsed.success ? parsed.data : null, secrets: { mollieApiKey: !!secrets.mollieApiKey }, mode, configured: parsed.success && !!secrets.mollieApiKey, needKey: needKey?.value ?? 0 }
}

/** True when payments can be taken (plugins needing payments check it for "needs setup"). */
export async function isPaymentsConfigured(db: DbOrTx): Promise<boolean> {
  return (await stored(db)).configured
}

registerProviderSetup({ name: PROVIDER, configured: isPaymentsConfigured })

/** The payment settings, without the API key. Permission: `settings.read`. */
export async function getPaymentSettings(ctx: ServiceContext): Promise<PaymentSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  return stored(ctx.db)
}

/**
 * Saves the payment settings. Permission: `settings.update`. The key: a string replaces the stored one, `null`
 * removes it, absent keeps it; whether it is a test or live key is remembered (never the key itself in the
 * clear). Audit `settings.update`. CONFLICT when the key is removed while a plugin that takes payments is on
 * (decision 0010): switch it off first. Checked and written under the provider lock.
 */
export async function updatePaymentSettings(ctx: ServiceContext, input: z.input<typeof UpdatePaymentSettingsInput>): Promise<PaymentSettingsView> {
  assertCan(ctx.actor, 'settings.update')
  const { mollieApiKey, ...settings } = parseInput(UpdatePaymentSettingsInput, input)
  await ctx.db.transaction(async (tx) => {
    await withProviderLock(tx)
    const previous = (await readProviderSettings(tx, PROVIDER)).settings
    if (mollieApiKey === null && (await neededBy(tx, PROVIDER)).plugins && (await stored(tx)).configured) {
      // A fixed message, so the admin can show it in Dutch too (decision 0010: a needed service stays on).
      throw conflict({ key: 'payments.errors.neededByPlugin' }, 'Payments are still needed by a plugin that takes payments: switch it off first')
    }
    const mode = typeof mollieApiKey === 'string' ? (mollieApiKey.startsWith('live_') ? 'live' : 'test') : previous.mode
    const changed = await writeProviderSettings(tx, ctx, PROVIDER, { ...settings, ...(mode ? { mode } : {}) }, { mollieApiKey })
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'provider', targetId: PROVIDER, summary: `Updated the payment settings (${settings.provider}${mode ? `, ${String(mode)}` : ''})`, meta: { secrets: changed } })
  })
  return getPaymentSettings(ctx)
}

async function providerFor(ctx: ServiceContext): Promise<PaymentProvider> {
  if (ctx.payments) return ctx.payments
  const { configured } = await stored(ctx.db)
  const { mollieApiKey } = await readProviderSecrets(ctx, PROVIDER, ['mollieApiKey'])
  if (!configured || !mollieApiKey) throw conflict({ key: 'payments.errors.notSetUp' }, 'Payments are not set up')
  return createMollieProvider({ apiKey: mollieApiKey, ...(ctx.providerUrls?.mollie ? { baseUrl: ctx.providerUrls.mollie } : {}) })
}

// ─── checkout ────────────────────────────────────────────────────────────────────────────────────

/**
 * The plugin whose context this is, with the `payments` capability (decision 0008). FORBIDDEN for any other context:
 * a plugin starts, reads, cancels and refunds only its own payments.
 */
async function callingPlugin(ctx: ServiceContext): Promise<string> {
  return (await requirePluginCapability(ctx, 'payments', () => forbidden({ key: 'payments.errors.pluginsOwn' }, 'Payments are a plugin\'s own: use the context SHADE gave the plugin\'s code'))).plugin
}

/**
 * Starts a hosted checkout for the calling plugin. No permission check: plugins call it for visitors after their own
 * checks.
 * - CONFLICT when payments are not set up, or the provider refuses (the payment is then marked failed).
 * - The same `idempotencyKey` (per plugin) returns the payment already started instead of a second one.
 * - The provider's webhook is `<apiUrl>/api/v1/user/payments/webhook`.
 */
export async function createCheckout(ctx: ServiceContext, input: z.input<typeof CheckoutInput>): Promise<{ paymentId: string, checkoutUrl: string }> {
  const source = await callingPlugin(ctx)
  const parsed = parseInput(CheckoutInput, input)
  const provider = await providerFor(ctx)
  if (!ctx.apiUrl) throw conflict({ key: 'payments.errors.needsApiUrl' }, 'Payments need SHADE\'s address (SHADE_API_URL)')
  const [existing] = await ctx.db.select().from(paymentsTable)
    .where(and(eq(paymentsTable.source, source), eq(paymentsTable.idempotencyKey, parsed.idempotencyKey)))
  if (existing?.checkoutUrl) return { paymentId: existing.id, checkoutUrl: existing.checkoutUrl }

  // Two requests with the same key at once: one insert wins, the other takes its row. Both go on to Mollie with the
  // same idempotency key, so Mollie makes one payment.
  const [inserted] = existing
    ? [existing]
    : await ctx.db.insert(paymentsTable).values({
        source,
        reference: parsed.reference,
        amountCents: parsed.amountCents,
        description: parsed.description,
        provider: provider.name,
        mode: provider.mode,
        idempotencyKey: parsed.idempotencyKey
      }).onConflictDoNothing().returning()
  const row = inserted ?? (await ctx.db.select().from(paymentsTable)
    .where(and(eq(paymentsTable.source, source), eq(paymentsTable.idempotencyKey, parsed.idempotencyKey))))[0]!
  try {
    const created = await provider.createPayment({
      paymentId: row.id,
      amountCents: row.amountCents,
      currency: 'EUR',
      description: row.description,
      redirectUrl: parsed.redirectUrl,
      webhookUrl: `${ctx.apiUrl.replace(/\/+$/, '')}/api/v1/user/payments/webhook`,
      ...(parsed.locale ? { locale: parsed.locale } : {}),
      idempotencyKey: `${source}:${parsed.idempotencyKey}`
    })
    await ctx.db.update(paymentsTable).set({ providerPaymentId: created.providerPaymentId, checkoutUrl: created.checkoutUrl, status: 'open' }).where(eq(paymentsTable.id, row.id))
    return { paymentId: row.id, checkoutUrl: created.checkoutUrl }
  } catch (error) {
    // Mollie's breaker is open (decision 0047 point 7): nothing reached it, so the payment is not failed and the same
    // idempotency key starts it once the provider is back.
    const open = openBreakerIn(error)
    if (open) throw breakerUnavailable(open, { message: 'Payments are not available just now. Try again in a few minutes.', key: 'payments.errors.unavailable' })
    await ctx.db.update(paymentsTable).set({ status: 'failed' }).where(eq(paymentsTable.id, row.id))
    throw conflict({ key: 'payments.errors.startFailed', params: { reason: error instanceof Error ? error.message : String(error) } }, `The payment could not be started: ${error instanceof Error ? error.message : String(error)}`)
  }
}

// ─── webhook ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The moves a payment's status may make, by the status it has now (the state machines audit, S2). `paid` is final: a
 * refund is not a status but `refunded_cents` on a paid payment. Once finished (`paid`, `failed`, `canceled`,
 * `expired`) it never goes back to `open` or `pending`; money that arrives for a payment that had finished without
 * it (`paid`) is still recorded.
 */
export const PAYMENT_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  open: ['open', 'pending', 'paid', 'failed', 'canceled', 'expired'],
  pending: ['pending', 'paid', 'failed', 'canceled', 'expired'],
  paid: ['paid'],
  failed: ['failed', 'paid'],
  canceled: ['canceled', 'paid'],
  expired: ['expired', 'paid']
}

const canMovePayment = (from: PaymentStatus, to: PaymentStatus): boolean => PAYMENT_TRANSITIONS[from].includes(to)

/**
 * A provider's webhook. The request only names a payment: its state is fetched from the provider. Unknown
 * payments are ignored (nothing is revealed). VALIDATION for a request that names no payment.
 * - A paid amount or currency that differs from what was asked counts as failed.
 * - Refunds Mollie reports that are not recorded yet (the update after a refund was lost) are taken over.
 * - The plugin's `onStatus` runs for every status it has not handled yet; when it throws, so does this (the
 *   provider retries the webhook later and the plugin gets another go). Nobody signed in started it: the handler acts
 *   as the plugin itself, with only what its `uses` lists (decision 0008).
 */
export async function handlePaymentWebhook(ctx: ServiceContext, request: { rawBody: string, headers: Record<string, string | undefined> }): Promise<void> {
  const provider = await providerFor(ctx)
  const parsed = provider.parseWebhook(request)
  if (!parsed) throw validation({ key: 'payments.errors.invalidWebhook' }, 'Invalid webhook', [])
  // The row is locked before the provider is asked, so webhooks handled at the same moment take turns and the later
  // one asks later: the last word is the provider's latest. The plugin is told after the lock is let go.
  const updated = await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(paymentsTable).where(eq(paymentsTable.providerPaymentId, parsed.providerPaymentId)).for('update')
    if (!row) return null
    const remote = await provider.getPayment(parsed.providerPaymentId)
    const mismatch = remote.status === 'paid' && (remote.amountCents !== row.amountCents || remote.currency !== row.currency)
    const reported: PaymentStatus = mismatch ? 'failed' : remote.status
    // Only an allowed move changes the status (`paid` stays paid; a finished payment never reopens); refunds are taken over either way.
    const status = canMovePayment(row.status as PaymentStatus, reported) ? reported : row.status as PaymentStatus
    const refunded = Math.max(row.refundedCents, Math.min(remote.refundedCents ?? 0, row.amountCents))
    const [changed] = await tx.update(paymentsTable)
      .set({ status, refundedCents: refunded, ...(status === 'paid' && !row.paidAt ? { paidAt: new Date() } : {}) })
      .where(eq(paymentsTable.id, row.id))
      .returning()
    if (mismatch) log.warn(`${row.id}: paid ${remote.amountCents} ${remote.currency}, expected ${row.amountCents} ${row.currency}; marked failed`)
    return changed!
  })
  if (!updated) return

  if (updated.handledStatus === updated.status) return
  const handler = handlers.get(updated.source)
  if (!handler || !isPluginOn(updated.source)) return
  await handler(asPlugin(ctx, updated.source), toPayment(updated))
  await ctx.db.update(paymentsTable).set({ handledStatus: updated.status }).where(eq(paymentsTable.id, updated.id))
}

/**
 * Passes on the payment statuses a plugin has not heard yet (`handled_status` behind `status`): those that came in
 * while it was off (its handler does not run then, and the provider does not repeat the webhook), or whose handler
 * failed. Runs when a plugin is switched on. A failing handler is logged and stays due for the next run. The handler
 * acts as the plugin itself (decision 0008), not as the admin who switched it on: the statuses are no admin's doing.
 */
export async function deliverMissedPaymentStatuses(ctx: ServiceContext, source: string): Promise<number> {
  const handler = handlers.get(source)
  if (!handler || !isPluginOn(source)) return 0
  const due = await ctx.db.select().from(paymentsTable)
    .where(and(eq(paymentsTable.source, source), sql`${paymentsTable.handledStatus} is distinct from ${paymentsTable.status}`))
  let delivered = 0
  for (const row of due) {
    try {
      await handler(asPlugin(ctx, source), toPayment(row))
      await ctx.db.update(paymentsTable).set({ handledStatus: row.status }).where(eq(paymentsTable.id, row.id))
      delivered++
    } catch (error) {
      log.error(`the ${row.status} status of payment ${row.id} could not be passed to ${source}`, { error })
    }
  }
  return delivered
}

// ─── reading and refunds ─────────────────────────────────────────────────────────────────────────

/** Payments, newest first, by status or plugin. Permission: `private.read`. */
export async function listPayments(ctx: ServiceContext, query: z.input<typeof PaymentListQuery>): Promise<Paginated<Payment>> {
  assertCan(ctx.actor, 'private.read')
  const parsed = parseInput(PaymentListQuery, query)
  const conditions: SQL[] = []
  if (parsed.status) conditions.push(eq(paymentsTable.status, parsed.status))
  if (parsed.source) conditions.push(eq(paymentsTable.source, parsed.source))
  const where = and(...conditions)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(paymentsTable).where(where).orderBy(desc(paymentsTable.createdAt), desc(paymentsTable.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(paymentsTable).where(where)
  ])
  return { items: rows.map(toPayment), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** One of the calling plugin's payments. No permission check (plugins check their own). NOT_FOUND, also for another plugin's. */
export async function getPaymentById(ctx: ServiceContext, id: string): Promise<Payment> {
  const source = await callingPlugin(ctx)
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(paymentsTable).where(and(eq(paymentsTable.id, key), eq(paymentsTable.source, source))) : []
  if (!row) throw notFound({ key: 'payments.errors.notFound' }, 'Payment not found')
  return toPayment(row)
}

/**
 * Cancels one of the calling plugin's payments that is not paid yet (the shop cancelling an order), so it can no longer
 * be paid. No permission check: the plugin checks its own; NOT_FOUND for another plugin's payment. Returns whether the provider cancelled it: many payment methods
 * (cards, iDEAL) cannot be cancelled while open, and then the payment simply expires; if it is paid after all, the
 * plugin hears so as usual. A paid or already closed payment is left alone (false).
 */
export async function cancelPayment(ctx: ServiceContext, id: string): Promise<boolean> {
  const payment = await getPaymentById(ctx, id)
  if (!['open', 'pending'].includes(payment.status) || !payment.providerPaymentId) return false
  const provider = await providerFor(ctx)
  if (!provider.cancel) return false
  try {
    const { status } = await provider.cancel(payment.providerPaymentId)
    if (status !== 'canceled') return false
    await ctx.db.update(paymentsTable).set({ status: 'canceled' }).where(and(eq(paymentsTable.id, payment.id), inArray(paymentsTable.status, ['open', 'pending'])))
    return true
  } catch (error) {
    log.warn(`payment ${payment.id} could not be cancelled at the provider`, { error: error instanceof Error ? error.message : error })
    return false
  }
}

/**
 * Refunds (part of) one of the calling plugin's paid payments (an order refund). No permission check: the plugin
 * checks its own. CONFLICT unless it is paid, or when the amount is more than what is left; NOT_FOUND for another
 * plugin's payment. Audited.
 * The payment row stays locked from the check until the refund is recorded, so a second refund of the same payment
 * waits and then sees this one: refunds made at the same moment are all recorded, and never exceed what was paid.
 * What is left is checked against Mollie too: a refund Mollie made whose record was lost (the update after the call
 * failed) is taken over first, so it is never refunded twice.
 */
export async function refundPayment(ctx: ServiceContext, id: string, input: z.input<typeof RefundInput>): Promise<Payment> {
  const source = await callingPlugin(ctx)
  const { amountCents, reason } = parseInput(RefundInput, input)
  const key = normalizeUuid(id)
  if (!key) throw notFound({ key: 'payments.errors.notFound' }, 'Payment not found')
  // A refusal is thrown after the transaction, so a refund taken over from Mollie is kept even then.
  const refused = await ctx.db.transaction(async (tx) => {
    const [payment] = await tx.select().from(paymentsTable).where(and(eq(paymentsTable.id, key), eq(paymentsTable.source, source))).for('update')
    if (!payment) throw notFound({ key: 'payments.errors.notFound' }, 'Payment not found')
    if (payment.status !== 'paid' || !payment.providerPaymentId) throw conflict({ key: 'payments.errors.refundPaidOnly' }, 'Only paid payments can be refunded')
    const provider = await providerFor(ctx)
    const remote = await provider.getPayment(payment.providerPaymentId)
    const refunded = Math.max(payment.refundedCents, Math.min(remote.refundedCents ?? 0, payment.amountCents))
    if (refunded !== payment.refundedCents) await tx.update(paymentsTable).set({ refundedCents: refunded }).where(eq(paymentsTable.id, key))
    const left = payment.amountCents - refunded
    if (amountCents > left) return left
    await provider.refund(payment.providerPaymentId, amountCents, reason)
    await tx.update(paymentsTable).set({ refundedCents: refunded + amountCents }).where(eq(paymentsTable.id, key))
    await recordAudit(tx, ctx, { action: 'payments.refund', targetType: 'payment', targetId: key, summary: `Refunded ${amountCents} cents of "${payment.description}"` })
    return null
  })
  if (refused !== null) throw conflict({ key: 'payments.errors.refundAtMost', params: { cents: refused } }, `At most ${refused} cents can still be refunded`)
  return getPaymentById(ctx, key)
}
