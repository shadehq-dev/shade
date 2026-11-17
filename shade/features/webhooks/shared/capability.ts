import * as z from 'zod'

/**
 * `webhooks` (decision 0010 point 20): outgoing only, no parameters. Its events go to the addresses an admin picks: those
 * it declares in `emits` with an external view (decision 0051), each a line of the consent. Where they go is the
 * admins' to set up on the Webhooks screen; the delivery log is core's, with its own retention.
 */
export const WebhooksParamsSchema = z.strictObject({})
