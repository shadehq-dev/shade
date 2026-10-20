import * as z from 'zod'

/*
 * The ports of the service context (decision 0048): what the kernel lends every service, defined here and
 * implemented by the parts that own them (storage by media, email drivers by email, payment providers by payments,
 * the deploy trigger by publishing). Services depend on these shapes, never on an implementation.
 */

/**
 * Where uploaded files live. Implementations: local filesystem and S3-compatible (phase 03).
 * Keys are relative, forward-slash separated paths such as `media/2026/09/abc123.webp`.
 */
export interface StorageDriver {
  /** Writes `body` under `key`, overwriting any existing object. */
  put(key: string, body: Uint8Array, options?: { contentType?: string }): Promise<void>
  /** Reads the object, or returns `null` when it does not exist. */
  get(key: string): Promise<Uint8Array | null>
  /** Deletes the object. Deleting a missing key is not an error. */
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  /** Absolute public URL for the object. */
  url(key: string): string
}

/** One plain-text email, with the From already decided. */
export interface OutgoingEmail {
  to: string[]
  subject: string
  text: string
  replyTo?: string
  from: { name: string, address: string }
}

/** Sends one message. Throws with a readable message when delivery fails. */
export interface EmailDriver {
  send(message: OutgoingEmail): Promise<void>
}

/** A payment's state, as providers report it and SHADE stores it. */
export const PaymentStatus = z.enum(['open', 'pending', 'paid', 'failed', 'canceled', 'expired'])
export type PaymentStatus = z.infer<typeof PaymentStatus>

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

/**
 * Asks the frontends to rebuild (decision 0041). Services call `ctx.deploy.request(...)` after committing a change
 * that affects the live site.
 */
export interface DeployTrigger {
  /**
   * Requests a rebuild. Returns immediately; never throws into the calling service.
   * @param reason Short human-readable cause, stored in the deploy log (e.g. `publish page "about"`).
   * @param actorId User who caused it, for the log.
   */
  request(reason: string, actorId?: string | null): void
  /** Fires any pending burst now (graceful shutdown, "Deploy now" button). */
  flush(): Promise<void>
}

/**
 * What a signed preview token says (decision 0059): which plugin issued it, the record it previews (`subject`, such as
 * a page's id), the version, and the language. Tokens are only ever read back by the plugin that issued them.
 */
export interface PreviewTokenClaims {
  plugin: string
  subject: string
  versionId: string
  locale?: string | undefined
}

/**
 * Signs and reads preview tokens with the instance's secret, which never leaves this port (decision 0059). The API
 * makes one from APP_SECRET; plugins reach it through the SDK (`createPreviewToken`, `readPreviewToken`), which name
 * the plugin themselves.
 */
export interface PreviewTokens {
  sign(claims: PreviewTokenClaims, now?: Date): { token: string, expiresAt: Date }
  /** The claims of a valid, unexpired token; null for anything else. Never throws. */
  verify(token: string, now?: Date): (PreviewTokenClaims & { exp: number }) | null
}

/** How a check in a worker thread ended: its result, or past its time budget, or the worker failed. */
export type WorkerCheckResult<T>
  = | { status: 'done', result: T }
    | { status: 'timeout', timeoutMs: number }
    | { status: 'failed', error: string }

/**
 * Checks that run in a worker thread with a time budget (decision 0059), so a page that takes long to check never
 * holds up the API: past the budget the worker is stopped and the check counts as failed. The API makes one with the
 * worker script of its build.
 */
export interface WorkerChecks {
  /** `@shadestack/a11y`'s `checkAccessibility` on `input` (decision 0065). */
  accessibility(input: unknown, options: { timeoutMs: number }): Promise<WorkerCheckResult<unknown>>
}
