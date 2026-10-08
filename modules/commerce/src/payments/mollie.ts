import type { PaymentProvider } from './provider'

export interface MollieOptions {
  /** `live_…` or `test_…`. From module configuration, never from the database. */
  apiKey: string
  /** Default `https://api.mollie.com/v2`. */
  baseUrl?: string
  fetch?: typeof fetch
}

/**
 * Mollie over plain fetch (no SDK dependency). API reference: https://docs.mollie.com/reference
 *
 * TODO(10-commerce):
 * - createPayment: `POST /payments` with `amount: { currency, value: (cents / 100).toFixed(2) }`, description,
 *   redirectUrl, webhookUrl, locale, `metadata: { orderId }`, header `Idempotency-Key`; return `id` and
 *   `_links.checkout.href`.
 * - getPayment: `GET /payments/{id}`; map Mollie statuses (open, pending, authorized→pending, paid, failed,
 *   canceled, expired); parse the amount back to cents with integer math (never floats).
 * - refund: `POST /payments/{id}/refunds`.
 * - parseWebhook: form body `id=tr_…`; validate the id format; return null for anything else.
 * - Errors: non-2xx → Error with Mollie's `detail` (never log the API key); 10 s timeout via AbortSignal.timeout.
 */
export function createMollieProvider(_options: MollieOptions): PaymentProvider {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}
