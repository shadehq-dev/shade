import * as z from 'zod'
import { BaseUpdatedAt } from '../../../../kernel/common.ts'

/*
 * Outgoing webhooks (decision 0013 point 16) as the admin and the API see them: the addresses an admin sets up on the
 * Webhooks screen, the events the modules that are on can send there, and each address's delivery log. Browser-safe.
 */

/** A full event name, such as `commerce.order.paid` or `entries.entry.published`. */
export const WebhookEventKey = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/).max(100)

/** A new address, or a change to one. */
export const WebhookEndpointInput = z.strictObject({
  url: z.string().trim().url().max(2000).refine(url => url.startsWith('https://'), 'The address must start with https://'),
  events: z.array(WebhookEventKey).min(1).max(100),
  description: z.string().trim().max(200).optional(),
  enabled: z.boolean().optional(),
  /** It may take the events sent only when asked: an entry's saved drafts (decision 0014). */
  sendDrafts: z.boolean().optional()
})

/** A change to an address, with its `updatedAt` as the form loaded it: a change on a form someone else saved since is refused. */
export const UpdateWebhookEndpointInput = WebhookEndpointInput.extend({ baseUpdatedAt: BaseUpdatedAt })

/** An event an address can take: a core feature's, or one of a module that is on (decision 0014). */
export interface WebhookEvent {
  /** Its full name. */
  key: string
  /** Its source: the module, or the core feature (`entries`). */
  plugin: string
  /** What it means, in its source's words (English). */
  description: string
  /** Sent only to an address that takes drafts (`sendDrafts`): an entry's saves before they are published. */
  drafts?: true
  /** What it sends holds personal data. */
  personal?: true
}

/** An address events go to. Its secret is shown once, when it is made (`WebhookEndpointCreated`). */
export interface WebhookEndpoint {
  id: string
  url: string
  events: string[]
  description: string | null
  enabled: boolean
  /** Whether it takes the events sent only when asked: an entry's saved drafts. */
  sendDrafts: boolean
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
