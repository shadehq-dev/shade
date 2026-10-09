import type { ServiceContext } from '../../../platform/context'
import type { Paginated } from '../../../platform/common'
import type { PaymentProvider } from './payments/provider'
import type {
  CheckoutInput,
  CheckoutResult,
  Order,
  OrderListQuery,
  RefundInput,
  SetStockInput,
  StockLevel,
  UpdateOrderStatusInput
} from '../shared/schema'

/** Configuration the API passes in (from env/plugin settings) — the plugin never reads env itself. */
export interface CommerceConfig {
  provider: PaymentProvider
  /** Site URL for the order confirmation page: `${siteUrl}/order?id=<orderId>`. */
  siteUrl: string
  /** Public API base URL for webhooks: `${publicApiUrl}/api/visitor/commerce/webhooks/<provider>`. */
  publicApiUrl: string
  /** How long stock stays reserved for an unpaid order. Default 30 minutes. */
  reservationMs?: number
  /** Flat shipping in cents (first version; rules later). */
  shippingCents?: number
  /** "Low stock" threshold for the public stock signal. Default 3. */
  lowStockThreshold?: number
}

/**
 * Creates an order from a cart and returns the hosted checkout URL. **Public** (visitors): `ctx.actor` is null.
 * The route enforces `Idempotency-Key` and rate limiting; this function must still be safe to retry.
 *
 * In ONE transaction:
 * 1. If an order with this `idempotencyKey` exists → return its existing result (do not create another).
 * 2. Resolve every line's SKU against the **published** product versions (`commerce-products` collection,
 *    published snapshots only): unknown/unpublished SKU → VALIDATION naming the line. Prices come from the
 *    product, never from the client. Merge duplicate SKUs.
 * 3. Lock the stock rows of all tracked SKUs in a stable order (`SELECT … FROM commerce_stock WHERE sku IN (…)
 *    ORDER BY sku FOR UPDATE`) — sorted to avoid deadlocks between concurrent checkouts.
 * 4. Available = on_hand − reserved; any line short → CONFLICT listing what is short (nothing is reserved).
 * 5. `reserved += quantity` per SKU; insert `commerce_reservations` with `expiresAt = now + reservationMs`.
 * 6. Next order number (lock `commerce_order_numbers` row for the year, increment).
 * 7. Insert the order (status `pending`, amounts computed server-side in integer cents) and its lines
 *    (title + variant label snapshot).
 * After commit:
 * 8. `provider.createPayment(...)` with the same idempotency key. On failure: mark the order `failed`, release the
 *    reservation (own transaction), rethrow a friendly error. On success store `providerPaymentId`.
 * 9. Audit `commerce.checkout` (no personal data in meta: order id, number, total).
 */
export async function checkout(
  _ctx: ServiceContext,
  _config: CommerceConfig,
  _input: CheckoutInput,
  _meta: { idempotencyKey: string, ip: string | null }
): Promise<CheckoutResult> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/**
 * Handles a provider webhook. **Public**, unauthenticated by nature: trust nothing in the request.
 * 1. `provider.parseWebhook(request)` → payment id (null → 400, nothing else revealed).
 * 2. `provider.getPayment(id)` — the provider is the source of truth.
 * 3. Dedupe: insert `commerce_webhook_events(provider, '<id>:<status>')`; already present → return OK (provider retries).
 * 4. In a transaction, lock the order (by `provider_payment_id`, cross-check `orderId` metadata):
 *    - `paid`: amount and currency must equal the order's total (else log loudly, mark for review, do not fulfil);
 *      status pending/expired → `paid`, `paidAt`; consume reservations: `on_hand -= qty`, `reserved -= qty`.
 *      If the reservation already expired and stock is gone → still `paid` (money was taken) but flag for manual
 *      handling (oversold) — never silently refund.
 *    - `failed` / `canceled` / `expired`: status → `failed`/`expired` unless already paid; release open reservations.
 *    - `open` / `pending`: nothing to do.
 * 5. After commit: hook/audit `commerce.payment`; on `paid` send the confirmation email (TODO: plugin notify).
 * Always answer 200 quickly once processed; provider retries handle transient failures (throw → 500).
 */
export async function handlePaymentWebhook(
  _ctx: ServiceContext,
  _config: CommerceConfig,
  _request: { rawBody: string, headers: Record<string, string | undefined> }
): Promise<{ ok: true }> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/**
 * Job (every minute): releases reservations past `expiresAt` that are neither consumed nor released.
 * Per order, in a transaction: lock stock rows (sorted), `reserved -= qty`, set `releasedAt`, order
 * pending → `expired`. Idempotent; safe to run concurrently with webhooks (row locks).
 * A payment completing after expiry is handled by the webhook (see oversold rule).
 */
export async function releaseExpiredReservations(_ctx: ServiceContext, _now: Date = new Date()): Promise<{ released: number }> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/**
 * Public stock signal for product pages (cache it a few seconds at the edge). No permission (public route).
 * Untracked variants → `untracked`; available 0 → `out_of_stock`; ≤ threshold → `low`; else `in_stock`.
 * Never reveal exact counts.
 */
export async function getStockLevels(_ctx: ServiceContext, _config: CommerceConfig, _skus: string[]): Promise<StockLevel[]> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/** Orders, newest first. Permission `commerce.orders.read`. Search: number, email, name. Paginate. */
export async function listOrders(_ctx: ServiceContext, _query: OrderListQuery): Promise<Paginated<Order>> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/** One order with lines. Permission `commerce.orders.read`. NOT_FOUND. */
export async function getOrder(_ctx: ServiceContext, _id: string): Promise<Order> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/**
 * Manual status change. Permission `commerce.orders.manage`.
 * Allowed: paid → fulfilled; pending → cancelled (release reservation); paid → cancelled only together with a
 * full refund (VALIDATION otherwise). Anything else → CONFLICT. Audit with the note.
 */
export async function updateOrderStatus(_ctx: ServiceContext, _id: string, _input: UpdateOrderStatusInput): Promise<Order> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/**
 * Refunds through the provider. Permission `commerce.orders.manage`.
 * Only paid/fulfilled orders; amount ≤ total − refunded. Lock the order, call `provider.refund`, add to
 * `refunded_cents`, status → `refunded` when fully refunded. Stock is not restocked automatically (returns are
 * a separate decision: `setStock`). Audit.
 */
export async function refundOrder(_ctx: ServiceContext, _config: CommerceConfig, _id: string, _input: RefundInput): Promise<Order> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/**
 * Sets on-hand stock for a SKU (stock count, delivery). Permission `commerce.stock.manage`.
 * Upsert; VALIDATION when `onHand < reserved` (units are promised to pending orders). Audit with before/after.
 */
export async function setStock(_ctx: ServiceContext, _sku: string, _input: SetStockInput): Promise<{ sku: string, onHand: number, reserved: number }> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}
