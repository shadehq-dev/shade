import { definePlugin } from '../../platform/plugins'
import { COMMERCE_ACTIONS } from './shared/actions'
import { categories, products } from './shared/collections'
import {
  commerceOrderLines,
  commerceOrderNumbers,
  commerceOrders,
  commerceReservations,
  commerceStock,
  commerceWebhookEvents
} from './server/commerce.sql'
import { listOrdersTool } from './server/mcp'
import { routes } from './server/routes'
import { releaseExpiredReservations } from './server/service'

export * from './shared/actions'
export * from './shared/collections'
export * from './server/config'
export * from './server/payments/mollie'
export * from './server/payments/provider'
export * from './shared/schema'

/**
 * Shop plugin. Off for now (see ../catalog.ts): its services, the Mollie provider and the payment settings come
 * with the foundation services (roadmap step 13).
 */
export default definePlugin({
  name: 'commerce',
  version: '0.1.0',
  description: 'Products, orders, stock and hosted checkout.',

  collections: [categories, products],

  db: {
    tables: { commerceOrders, commerceOrderLines, commerceStock, commerceReservations, commerceOrderNumbers, commerceWebhookEvents },
    migrationsFolder: 'migrations'
  },

  server: { routes },

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/plugins/commerce/orders', name: 'commerce-orders', file: 'admin/OrdersPage.vue' }
    ],
    sidebar: [
      { label: 'Orders', icon: 'i-lucide-shopping-bag', to: '/plugins/commerce/orders', requires: 'commerce.orders.read' }
    ]
  },

  permissions: {
    actions: COMMERCE_ACTIONS,
    grants: {
      editor: ['commerce.orders.read', 'commerce.orders.manage', 'commerce.stock.manage']
    }
  },

  mcp: { tools: [listOrdersTool] },

  jobs: [
    { name: 'release-reservations', intervalMs: 60_000, run: async (ctx) => { await releaseExpiredReservations(ctx) } }
  ]
})
