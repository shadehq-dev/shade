import * as z from 'zod'

/** A webhook event's name within its plugin, such as `order.paid`; it is sent as `<plugin>.order.paid`. */
export const WebhookEventName = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/, 'Use lowercase words joined by dots, such as order.paid').max(60)

/**
 * `webhooks` (decision 0010 point 20): outgoing only. Its events go to the addresses an admin picks: those it declares in
 * `emits` with an external view (decision 0051), and, until 0.1.0, those listed here with what they mean in English. Where they go is the admins' to set up on the Webhooks screen; the
 * delivery log is core's, with its own retention.
 */
export const WebhooksParamsSchema = z.strictObject({
  events: z.record(WebhookEventName, z.string().min(1).max(200)).refine(events => Object.keys(events).length <= 50, 'List at most 50 events').optional()
})
