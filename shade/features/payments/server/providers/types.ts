import type { PaymentStatus } from '../../shared/payments'

/**
 * A hosted-checkout payment provider (decision 0006: card data never touches the server). Mollie is the first;
 * Stripe or others implement the same interface. Amounts are integer cents, always.
 */
export interface PaymentProvider {
  /** Stable id stored on payments, e.g. `mollie`. */
  readonly name: string
  /** `test` takes no real money. */
  readonly mode: 'test' | 'live'

  /** Creates a payment and returns where to send the visitor. */
  createPayment(input: {
    paymentId: string
    amountCents: number
    currency: 'EUR'
    description: string
    /** Where the provider sends the visitor afterwards (a page of the site). */
    redirectUrl: string
    /** Where the provider notifies SHADE (the public webhook route). */
    webhookUrl: string
    locale?: string
    /** Forwarded so a retried request cannot create two payments at the provider. */
    idempotencyKey: string
  }): Promise<{ providerPaymentId: string, checkoutUrl: string }>

  /** The payment's current state at the provider. Webhooks call this instead of trusting the request. */
  getPayment(providerPaymentId: string): Promise<{ status: PaymentStatus, amountCents: number, currency: string, refundedCents?: number }>

  /**
   * Cancels a payment that is not paid yet, so it can no longer be paid. Providers allow this only for some payment
   * methods and states; a refusal throws.
   */
  cancel?(providerPaymentId: string): Promise<{ status: PaymentStatus }>

  /** Refunds (part of) a paid payment. */
  refund(providerPaymentId: string, amountCents: number, reason?: string): Promise<{ providerRefundId: string }>

  /**
   * The payment id in a webhook request, or null. Mollie posts an unsigned form body `id=tr_…` (the safety comes
   * from re-fetching the payment); signed providers check the signature here, over the raw body.
   */
  parseWebhook(request: { rawBody: string, headers: Record<string, string | undefined> }): { providerPaymentId: string } | null
}
