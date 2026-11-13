import { throughBreaker } from '../../../../kernel/breaker.ts'
import type { PaymentStatus } from '../../shared/payments.ts'
import type { PaymentProvider } from './types.ts'

export interface MollieOptions {
  /** `live_…` or `test_…`, from the payment settings (sealed with the vault). */
  apiKey: string
  /** Default `https://api.mollie.com/v2`. */
  baseUrl?: string
  fetch?: typeof fetch
}

const LOCALES: Record<string, string> = { nl: 'nl_NL', en: 'en_US', de: 'de_DE', fr: 'fr_FR', es: 'es_ES', it: 'it_IT' }

/** `1234` → `"12.34"`, with integer math. */
export const toMollieAmount = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`

/** `"12.34"` → `1234`, with integer math (never floats). */
export function fromMollieAmount(value: string): number {
  const match = /^(\d+)\.(\d{2})$/.exec(value)
  if (!match) throw new Error(`Unexpected amount from Mollie: ${value}`)
  return Number(match[1]) * 100 + Number(match[2])
}

const STATUSES: Record<string, PaymentStatus> = {
  open: 'open',
  pending: 'pending',
  authorized: 'pending',
  paid: 'paid',
  failed: 'failed',
  canceled: 'canceled',
  expired: 'expired'
}

/**
 * Mollie over plain fetch, no SDK (https://docs.mollie.com/reference). Errors carry Mollie's `detail`, never the
 * API key; every call times out after 10 seconds, through the `payments` breaker for Mollie's host (decision 0019 point 13).
 */
export function createMollieProvider(options: MollieOptions): PaymentProvider {
  const base = (options.baseUrl ?? 'https://api.mollie.com/v2').replace(/\/+$/, '')
  const http = options.fetch ?? fetch

  async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const response = await throughBreaker('payments', base, () => http(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${options.apiKey}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10_000)
    }), { timeoutMs: 10_000 })
    const text = await response.text()
    const data = text ? JSON.parse(text) as Record<string, unknown> : {}
    if (!response.ok) throw new Error(`Mollie answered ${response.status}: ${typeof data.detail === 'string' ? data.detail : response.statusText}`)
    return data as T
  }

  return {
    name: 'mollie',
    mode: options.apiKey.startsWith('live_') ? 'live' : 'test',

    async createPayment(input) {
      const payment = await call<{ id: string, _links: { checkout?: { href: string } } }>('POST', '/payments', {
        amount: { currency: input.currency, value: toMollieAmount(input.amountCents) },
        description: input.description,
        redirectUrl: input.redirectUrl,
        webhookUrl: input.webhookUrl,
        ...(input.locale && LOCALES[input.locale] ? { locale: LOCALES[input.locale] } : {}),
        metadata: { paymentId: input.paymentId }
      }, { 'idempotency-key': input.idempotencyKey })
      const checkoutUrl = payment._links.checkout?.href
      if (!checkoutUrl) throw new Error('Mollie returned no checkout link')
      return { providerPaymentId: payment.id, checkoutUrl }
    },

    async getPayment(providerPaymentId) {
      const payment = await call<{ status: string, amount: { currency: string, value: string }, amountRefunded?: { value: string } }>('GET', `/payments/${encodeURIComponent(providerPaymentId)}`)
      const status = STATUSES[payment.status]
      if (!status) throw new Error(`Unknown Mollie payment status: ${payment.status}`)
      return { status, amountCents: fromMollieAmount(payment.amount.value), currency: payment.amount.currency, refundedCents: payment.amountRefunded ? fromMollieAmount(payment.amountRefunded.value) : 0 }
    },

    // Mollie cancels only payments that are `isCancelable` (bank transfer and some others); a card or iDEAL payment
    // that is still open answers 422 and stays payable.
    async cancel(providerPaymentId) {
      const payment = await call<{ status: string }>('DELETE', `/payments/${encodeURIComponent(providerPaymentId)}`)
      // A status it does not know is no cancel: the payment may still be payable.
      const status = STATUSES[payment.status]
      if (!status) throw new Error(`Unknown Mollie payment status: ${payment.status}`)
      return { status }
    },

    async refund(providerPaymentId, amountCents, reason) {
      const refund = await call<{ id: string }>('POST', `/payments/${encodeURIComponent(providerPaymentId)}/refunds`, {
        amount: { currency: 'EUR', value: toMollieAmount(amountCents) },
        ...(reason ? { description: reason } : {})
      })
      return { providerRefundId: refund.id }
    },

    parseWebhook({ rawBody }) {
      const id = new URLSearchParams(rawBody).get('id')
      return id && /^tr_[A-Za-z0-9]{4,40}$/.test(id) ? { providerPaymentId: id } : null
    }
  }
}
