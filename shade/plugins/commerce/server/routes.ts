import { parseInput, validation } from '../../../platform/errors'
import type { PluginRoute } from '../../../platform/plugins'
import { CheckoutInput, OrderListQuery, RefundInput, SetStockInput, StockQuery, UpdateOrderStatusInput } from '../shared/schema'
import { checkout, getOrder, getStockLevels, listOrders, listStock, orderStatus, refundOrder, setStock, updateOrderStatus } from './service'

/**
 * Thin: parse, call the service, return. Visitor routes (`auth: 'public'`) are served at
 * /api/visitor/commerce/*, the rest at /api/plugins/commerce/*. Payments come in through the payments service.
 */
export const routes: PluginRoute[] = [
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
      return checkout(ctx, parseInput(CheckoutInput, request.body), { idempotencyKey: key })
    }
  },
  {
    method: 'GET',
    path: '/stock',
    auth: 'public',
    rateLimit: { limit: 120, windowMs: 60_000, key: 'ip' },
    handler: (ctx, request) => getStockLevels(ctx, parseInput(StockQuery, request.query).skus)
  },
  {
    // The confirmation page polls this until the payment is through.
    method: 'GET',
    path: '/orders/:id/status',
    auth: 'public',
    rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' },
    handler: (ctx, request) => orderStatus(ctx, request.params.id ?? '')
  },

  // ─── the business ───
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
    handler: (ctx, request) => refundOrder(ctx, request.params.id ?? '', parseInput(RefundInput, request.body))
  },
  { method: 'GET', path: '/stock-levels', handler: ctx => listStock(ctx) },
  {
    method: 'PUT',
    path: '/stock/:sku',
    handler: (ctx, request) => setStock(ctx, request.params.sku ?? '', parseInput(SetStockInput, request.body))
  }
]
