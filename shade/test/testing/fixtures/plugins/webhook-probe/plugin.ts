import { definePlugin, pluginKv, type PluginRequest, type ServiceContext } from '@shadestack/plugin-sdk/server'

/** Counts each delivery the route's handler ran for, by scheme, so a test sees a repeated delivery ran once. */
async function received(ctx: ServiceContext, scheme: 'stripe' | 'standard', request: PluginRequest) {
  const kv = pluginKv(ctx)
  const handled = await kv.increment(`handled:${scheme}`)
  const type = typeof request.body === 'object' && request.body !== null && 'type' in request.body ? String(request.body.type) : null
  return { handled, type }
}

/** One minute per address, as a provider's retries come; the tests send far fewer. */
const rateLimit = { limit: 120, windowMs: 60_000, key: 'ip' } as const

/**
 * A fixture of core's tests (decision 0002 point 9.9, batch C1): a plugin receiving signed webhooks, as a payments
 * plugin taking Stripe's events or a calendar plugin taking a Standard Webhooks provider's would, written against the
 * public plugin SDK only. `POST /stripe` checks Stripe's `t=,v1=` signature and `POST /standard` Standard Webhooks',
 * each with its signing secret and, while the provider rotates, the previous one (secret settings, sealed). `GET
 * /received` says how many deliveries each handler ran. The API's tests load it, and the browser tests install it as a
 * package (e2e/server.ts); no instance ever has it.
 */
export default definePlugin({
  name: 'webhook-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin receiving signed webhooks.',
  capabilities: {
    http: {},
    kv: { data: { purpose: 'How many webhook deliveries it handled', personal: 'none' } }
  },
  settings: {
    fields: [
      { kind: 'text', name: 'stripeSecret', label: 'Stripe signing secret' },
      { kind: 'text', name: 'stripePreviousSecret', label: 'Previous Stripe signing secret' },
      { kind: 'text', name: 'standardSecret', label: 'Standard Webhooks signing secret' },
      { kind: 'text', name: 'standardPreviousSecret', label: 'Previous Standard Webhooks signing secret' }
    ],
    secrets: ['stripeSecret', 'stripePreviousSecret', 'standardSecret', 'standardPreviousSecret']
  },
  server: {
    routes: [
      {
        method: 'POST',
        path: '/stripe',
        auth: 'public',
        rateLimit,
        webhook: { scheme: 'stripe', secret: 'stripeSecret', previousSecret: 'stripePreviousSecret' },
        handler: (ctx, request) => received(ctx, 'stripe', request)
      },
      {
        method: 'POST',
        path: '/standard',
        auth: 'public',
        rateLimit,
        webhook: { scheme: 'standard', secret: 'standardSecret', previousSecret: 'standardPreviousSecret' },
        handler: (ctx, request) => received(ctx, 'standard', request)
      },
      {
        method: 'GET',
        path: '/received',
        auth: 'public',
        rateLimit,
        handler: async (ctx) => {
          const kv = pluginKv(ctx)
          return { stripe: await kv.get('handled:stripe') ?? 0, standard: await kv.get('handled:standard') ?? 0 }
        }
      }
    ]
  }
})
