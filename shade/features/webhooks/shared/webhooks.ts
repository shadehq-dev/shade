import * as z from 'zod'
import { BaseUpdatedAt } from '../../../kernel/common.ts'

/*
 * Outgoing webhooks (decision 0010 point 20) as the admin and the API see them: the addresses an admin sets up on the
 * Webhooks screen, the events the plugins that are on can send there, and each address's delivery log. Browser-safe.
 */

/** A full event name, `<plugin>.<event>`, such as `commerce.order.paid`. */
export const WebhookEventKey = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/).max(100)

/** A new address, or a change to one. */
export const WebhookEndpointInput = z.strictObject({
  url: z.string().trim().url().max(2000).refine(url => url.startsWith('https://'), 'The address must start with https://'),
  events: z.array(WebhookEventKey).min(1).max(100),
  description: z.string().trim().max(200).optional(),
  enabled: z.boolean().optional()
})

/** A change to an address, with its `updatedAt` as the form loaded it: a change on a form someone else saved since is refused. */
export const UpdateWebhookEndpointInput = WebhookEndpointInput.extend({ baseUpdatedAt: BaseUpdatedAt })

/** An event a plugin that is on can send. */
export interface WebhookEvent {
  /** `<plugin>.<event>`. */
  key: string
  plugin: string
  /** What it means, in the plugin's words (English). */
  description: string
}

/** An address events go to. Its secret is shown once, when it is made (`WebhookEndpointCreated`). */
export interface WebhookEndpoint {
  id: string
  url: string
  events: string[]
  description: string | null
  enabled: boolean
  createdAt: string
  /** When it was last changed: a change sends it back as `baseUpdatedAt`. */
  updatedAt: string
  /** The last delivery's status, or null before the first. */
  lastDelivery: { status: WebhookDeliveryStatus, at: string } | null
}

export interface WebhookEndpointCreated {
  endpoint: WebhookEndpoint
  /** The signing secret (`whsec_…`), shown this once. */
  secret: string
}

/** `queued` waits for a try (the first, or the next after a failed one); `failed` ran out of tries. */
export type WebhookDeliveryStatus = 'queued' | 'sending' | 'delivered' | 'failed'

/** One event sent to one address, as its log shows it. */
export interface WebhookDelivery {
  /** Also the message's `webhook-id`. */
  id: string
  event: string
  status: WebhookDeliveryStatus
  attempts: number
  /** The address's last answer, or null when it gave none. */
  responseStatus: number | null
  /** Why the last try failed, in SHADE's words. */
  error: string | null
  createdAt: string
  at: string
}

export interface WebhookDeliveryPage {
  items: WebhookDelivery[]
  total: number
}
