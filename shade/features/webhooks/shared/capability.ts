import * as z from 'zod'

/** A webhook event's name within its plugin, such as `order.paid`; it is sent as `<plugin>.order.paid`. */
export const WebhookEventName = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/, 'Use lowercase words joined by dots, such as order.paid').max(60)

/**
 * `webhooks` (decision 0010 point 20): outgoing only, the events the plugin sends, each with what it means in English
 * (at least one). Where they go is the admins' to set up on the Webhooks screen (Dimitri, 31 October 2026); the
 * delivery log is core's, with its own retention.
 */
export const WebhooksParamsSchema = z.strictObject({
  events: z.record(WebhookEventName, z.string().min(1).max(200)).refine(events => Object.keys(events).length > 0 && Object.keys(events).length <= 50, 'List between 1 and 50 events')
})
