import { index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../platform/db/columns'

/**
 * Payments (decisions 0006, 0012): one per hosted checkout. The status follows the provider (re-fetched on every
 * webhook, never taken from the request); `handled_status` is the last status the plugin that asked for the
 * payment processed, so a failed handler is retried on the provider's next webhook.
 */
export const payments = pgTable('payments', {
  id: id(),
  /** The plugin it is for: `commerce`. */
  source: text('source').notNull(),
  /** The plugin's own record: an order id. */
  reference: text('reference').notNull(),
  amountCents: integer('amount_cents').notNull(),
  refundedCents: integer('refunded_cents').notNull().default(0),
  currency: text('currency').notNull().default('EUR'),
  description: text('description').notNull(),
  status: text('status').notNull().default('open'),
  handledStatus: text('handled_status'),
  provider: text('provider').notNull(),
  mode: text('mode').notNull(),
  providerPaymentId: text('provider_payment_id').unique(),
  checkoutUrl: text('checkout_url'),
  idempotencyKey: text('idempotency_key').notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  uniqueIndex('payments_source_idempotency_key_idx').on(t.source, t.idempotencyKey),
  index('payments_source_reference_idx').on(t.source, t.reference),
  index('payments_created_at_idx').on(t.createdAt)
])
