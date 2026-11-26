import { definePlugin, emit, inTransaction } from '@shadestack/plugin-sdk/server'

/**
 * A fixture of core's tests (decision 0013 point 16, 0014): a plugin that tells other systems about what happens, as
 * the webhook event `lead.received`, which `POST /lead` writes in a transaction, so it exists exactly when the change
 * commits. The browser tests install it for the webhooks screen, and for the Channels screen its channel message kind
 * `lead` (decision 0013); no instance ever has it.
 */
export default definePlugin({
  name: 'event-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with an event for webhooks.',
  // What it may do (decision 0011): its route, the webhook event, a kind of channel message, and email, optional, for
  // the Plugins page's switch.
  capabilities: { http: {}, email: { need: 'optional' }, webhooks: {}, channels: { kinds: { lead: 'A lead came in' } } },
  emits: { 'lead.received': { description: 'A lead came in', external: true } },
  server: {
    routes: [
      {
        method: 'POST',
        path: '/lead',
        auth: 'public',
        rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' },
        handler: async (ctx, request) => {
          const id = typeof request.body === 'object' && request.body !== null && 'id' in request.body ? String(request.body.id) : crypto.randomUUID()
          await inTransaction(ctx, tx => emit(tx, 'lead.received', { type: 'lead', id }, { name: 'Ann' }))
          return { received: true }
        }
      }
    ]
  }
})
