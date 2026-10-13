import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../platform/common'

/*
 * The payments service (decisions 0006, 0012): plugins that charge money (the shop, bookings, tickets, donations)
 * start a hosted checkout through one interface; the client enters the provider's API key in the CMS. Card data
 * never reaches SHADE.
 */

export const PaymentProviderName = z.enum(['mollie'])
export type PaymentProviderName = z.infer<typeof PaymentProviderName>

export const PaymentStatus = z.enum(['open', 'pending', 'paid', 'failed', 'canceled', 'expired'])
export type PaymentStatus = z.infer<typeof PaymentStatus>

/** Settings of the payments service, without the API key. */
export const PaymentSettings = z.object({
  provider: PaymentProviderName
})
export type PaymentSettings = z.infer<typeof PaymentSettings>

/** A Mollie API key: `test_…` while trying out, `live_…` to take real money. */
export const MollieApiKey = z.string().trim().regex(/^(test|live)_[A-Za-z0-9]{20,}$/, 'A Mollie API key starts with test_ or live_')

/** What the admin sees: the settings, whether a key is stored, and in which mode payments run. */
export interface PaymentSettingsView {
  settings: PaymentSettings | null
  secrets: { mollieApiKey: boolean }
  /** `test` takes no real money. Null until a key is stored. */
  mode: 'test' | 'live' | null
  configured: boolean
  /**
   * Payments that still need the stored key (decision 3): open or pending ones, and paid ones not fully refunded.
   * Webhooks and refunds for them go to Mollie with the key stored now, so replacing it with another account's or a
   * live key for a test one breaks them. The screen warns before replacing or removing the key.
   */
  needKey: number
}

/** The key: a string replaces the stored one, `null` removes it, absent keeps it. */
export const UpdatePaymentSettingsInput = PaymentSettings.extend({
  mollieApiKey: MollieApiKey.nullable().optional()
})
export type UpdatePaymentSettingsInput = z.infer<typeof UpdatePaymentSettingsInput>

/** What a plugin asks for: an amount, what it is for, and where the visitor returns. */
export const CheckoutInput = z.object({
  /** The plugin it is for (`commerce`); its `payments.onStatus` hears every change. */
  source: z.string().regex(/^[a-z][a-z0-9-]*$/).max(64),
  /** The plugin's own record (an order id). */
  reference: z.string().min(1).max(200),
  amountCents: z.number().int().min(1).max(100_000_000),
  description: z.string().trim().min(1).max(255),
  /** Where the provider sends the visitor afterwards: a page of the site. */
  redirectUrl: z.url().max(2000),
  /** The page's language (`nl`, `en`), for the provider's checkout. */
  locale: z.string().max(10).optional(),
  /** A retried checkout with the same key returns the same payment instead of a second one. */
  idempotencyKey: z.string().min(8).max(200)
})
export type CheckoutInput = z.infer<typeof CheckoutInput>

export const Payment = z.object({
  id: Id,
  source: z.string(),
  reference: z.string(),
  amountCents: z.number().int(),
  refundedCents: z.number().int(),
  currency: z.literal('EUR'),
  description: z.string(),
  status: PaymentStatus,
  provider: PaymentProviderName,
  /** Test payments take no real money. */
  mode: z.enum(['test', 'live']),
  providerPaymentId: z.string().nullable(),
  checkoutUrl: z.string().nullable(),
  paidAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp
})
export type Payment = z.infer<typeof Payment>

export const PaymentListQuery = ListQuery.pick({ page: true, perPage: true }).extend({
  status: PaymentStatus.optional(),
  source: z.string().max(64).optional()
})
export type PaymentListQuery = z.infer<typeof PaymentListQuery>

export const RefundInput = z.object({
  amountCents: z.number().int().min(1),
  reason: z.string().trim().max(255).optional()
})
export type RefundInput = z.infer<typeof RefundInput>
