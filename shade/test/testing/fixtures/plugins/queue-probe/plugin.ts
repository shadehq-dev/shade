import { definePlugin, enqueueJob, pluginKv, type ServiceContext } from '@shadestack/plugin-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0007 point 8): the queue as a shop uses it. An order asks
 * for its invoice to be sent later, keyed by the order so asking twice sends one; the job runs as the plugin's own actor
 * and keeps what it sent in its kv. No instance ever has it.
 */
export default definePlugin({
  name: 'queue-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with a queued job.',
  capabilities: {
    queue: { queues: { 'send-invoice': { retries: 2, backoffMs: 1_000, concurrency: 1 } }, data: { purpose: 'Invoices to send after an order', personal: 'none' } },
    kv: { data: { purpose: 'The invoices it sent', personal: 'none' } }
  },
  jobs: [{
    name: 'send-invoice',
    run: async (ctx, data) => {
      const { order } = data as { order: string }
      await pluginKv(ctx).set(`sent:${order}`, { by: ctx.actor?.plugin ?? null })
    }
  }]
})

/** What the shop's order route does once the order is stored: the invoice goes out on the worker. */
export async function orderPlaced(ctx: ServiceContext, order: string): Promise<void> {
  await enqueueJob(ctx, 'send-invoice', { order }, { key: `order:${order}` })
}
