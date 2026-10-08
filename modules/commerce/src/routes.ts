import { parseInput } from '@shadecms/shade/core'
import type { ModuleRoute } from '@shadecms/shade/modules'
import { validation } from '@shadecms/shade/core'
import { commerceConfig } from './config'
import { CheckoutInput, OrderListQuery, RefundInput, SetStockInput, StockQuery, UpdateOrderStatusInput } from './schema'
import {
  checkout,
  getOrder,
  getStockLevels,
  handlePaymentWebhook,
  listOrders,
  refundOrder,
  setStock,
  updateOrderStatus
} from './service'

/**
 * Visitor routes (`auth: 'public'`) are served by the public role at /api/visitor/commerce/*,
 * admin routes at /api/modules/commerce/*.
 */
export const routes: ModuleRoute[] = [
  // ─── visitors ───
  {
    method: 'POST',
    path: '/checkout',
    auth: 'public',
    idempotent: true,
    rateLimit: { limit: 10, windowMs: 60_000, key: 'ip' },
    handler: (ctx, request) => {
      const key = request.headers['idempotency-key']
      if (!key) throw validation('Idempotency-Key header is required')
      return checkout(ctx, commerceConfig(), parseInput(CheckoutInput, request.body), { idempotencyKey: key, ip: request.ip })
    }
  },
  {
    // Mollie posts form-encoded `id=tr_…`, unsigned: the service re-fetches the payment (decision 0006).
    method: 'POST',
    path: '/webhooks/mollie',
    auth: 'public',
    rawBody: true,
    rateLimit: { limit: 120, windowMs: 60_000, key: 'ip' },
    handler: (ctx, request) => handlePaymentWebhook(ctx, commerceConfig(), { rawBody: request.rawBody ?? '', headers: request.headers })
  },
  {
    method: 'GET',
    path: '/stock',
    auth: 'public',
    rateLimit: { limit: 120, windowMs: 60_000, key: 'ip' },
    handler: (ctx, request) => getStockLevels(ctx, commerceConfig(), parseInput(StockQuery, request.query).skus)
  },

  // ─── admin ───
  { method: 'GET', path: '/orders', handler: (ctx, request) => listOrders(ctx, parseInput(OrderListQuery, request.query)) },
  { method: 'GET', path: '/orders/:id', handler: (ctx, request) => getOrder(ctx, request.params.id ?? '') },
  {
    method: 'PATCH',
    path: '/orders/:id/status',
    handler: (ctx, request) => updateOrderStatus(ctx, request.params.id ?? '', parseInput(UpdateOrderStatusInput, request.body))
  },
  {
    method: 'POST',
    path: '/orders/:id/refund',
    handler: (ctx, request) => refundOrder(ctx, commerceConfig(), request.params.id ?? '', parseInput(RefundInput, request.body))
  },
  {
    method: 'PUT',
    path: '/stock/:sku',
    handler: (ctx, request) => setStock(ctx, request.params.sku ?? '', parseInput(SetStockInput, request.body))
  }
]
