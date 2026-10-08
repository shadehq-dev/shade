import { fileURLToPath } from 'node:url'
import { defineModule } from '@shadecms/shade/modules'
import { COMMERCE_ACTIONS } from './actions'
import { categories, products } from './collections'
import {
  commerceOrderLines,
  commerceOrderNumbers,
  commerceOrders,
  commerceReservations,
  commerceStock,
  commerceWebhookEvents
} from './db'
import { listOrdersTool } from './mcp'
import { routes } from './routes'
import { releaseExpiredReservations } from './service'

export * from './actions'
export * from './collections'
export * from './config'
export * from './payments/mollie'
export * from './payments/provider'
export * from './schema'

/**
 * Shop module. Not enabled by default: add it to packages/config/src/modules.ts, call `configureCommerce`
 * in the API, then regenerate collections and migrations (docs/archive/todo/10-commerce.md).
 */
export default defineModule({
  name: 'commerce',
  version: '0.1.0',
  description: 'Products, orders, stock and hosted checkout.',

  collections: [categories, products],

  db: {
    tables: { commerceOrders, commerceOrderLines, commerceStock, commerceReservations, commerceOrderNumbers, commerceWebhookEvents },
    migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url))
  },

  server: { routes },

  admin: {
    pages: [
      { path: '/modules/commerce/orders', name: 'commerce-orders', file: fileURLToPath(new URL('./admin/OrdersPage.vue', import.meta.url)) }
    ],
    sidebar: [
      { label: 'Orders', icon: 'i-lucide-shopping-bag', to: '/modules/commerce/orders', requires: 'commerce.orders.read' }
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
