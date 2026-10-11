import { defineTool } from '../../../features/ai/server/mcp'
import type { PluginMcpTool } from '../../../platform/plugins'
import { OrderListQuery } from '../shared/schema'

/**
 * Orders contain customers' personal data and payment state: admin-only, never exposed to AI by default.
 * Products are available to AI through the collection's `ai` option (generic collection tools).
 */
export const listOrdersTool: PluginMcpTool = {
  exposure: 'admin-only',
  spec: defineTool({
    name: 'commerce_list_orders',
    description: 'List recent shop orders with status and totals.',
    action: 'commerce.orders.read',
    readOnly: true,
    input: OrderListQuery.pick({ search: true, page: true, perPage: true, status: true }),
    // TODO(10-commerce): listOrders(ctx, input) without addresses.
    handler: async () => {
      throw new Error('Not implemented')
    }
  })
}
