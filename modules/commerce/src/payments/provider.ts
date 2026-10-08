/**
 * A hosted-checkout payment provider (decision 0006: card data never touches the server).
 * Mollie is the first implementation; Stripe or others implement the same interface.
 */
export interface PaymentProvider {
  /** Stable id stored on orders, e.g. `mollie`. */
  readonly name: string

  /** Creates a payment and returns where to send the customer. Amounts are integer cents. */
  createPayment(input: {
    orderId: string
    orderNumber: string
    amountCents: number
    currency: 'EUR'
    description: string
    /** Where the provider sends the customer afterwards (site order confirmation page). */
    redirectUrl: string
    /** Where the provider notifies us (public API webhook route). */
    webhookUrl: string
    locale?: string
    /** Idempotency key forwarded to the provider so a retried checkout cannot create two payments. */
    idempotencyKey: string
  }): Promise<{ providerPaymentId: string, checkoutUrl: string }>

  /**
   * The payment's current state, fetched from the provider. Webhook handlers call this instead of trusting
   * the webhook body.
   */
  getPayment(providerPaymentId: string): Promise<{
    status: 'open' | 'pending' | 'paid' | 'failed' | 'canceled' | 'expired'
    amountCents: number
    currency: string
    /** Our order id, as sent in createPayment metadata. */
    orderId: string | null
  }>

  /** Refunds (part of) a paid payment. */
  refund(providerPaymentId: string, amountCents: number, reason?: string): Promise<{ providerRefundId: string }>

  /**
   * Extracts the payment id from a webhook request. Mollie posts an unsigned form body `id=tr_…` (security
   * comes from re-fetching the payment); signed providers verify the signature here, over the raw body.
   */
  parseWebhook(request: { rawBody: string, headers: Record<string, string | undefined> }): Promise<{ providerPaymentId: string } | null>
}
