import { createHmac, randomBytes } from 'node:crypto'

/*
 * Signing outgoing webhooks with the Standard Webhooks spec (standardwebhooks.com; Dimitri, 31 October 2026): each
 * message carries `webhook-id` (the delivery's id, the same on every try), `webhook-timestamp` (seconds, per try) and
 * `webhook-signature`, `v1,` and the base64 HMAC-SHA256 of `<id>.<timestamp>.<body>` with the address's secret. The
 * receiver checks it with the spec's libraries and refuses an old timestamp, so a request can't be replayed later.
 */

const PREFIX = 'whsec_'

/** A new signing secret for an address: `whsec_` and 32 random bytes in base64. */
export function generateWebhookSecret(): string {
  return `${PREFIX}${randomBytes(32).toString('base64')}`
}

/** The signature of one message: `v1,<base64>`. */
export function signWebhook(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.startsWith(PREFIX) ? secret.slice(PREFIX.length) : secret, 'base64')
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`
}

/** The headers of one try of a message, signed at `now`. */
export function webhookHeaders(secret: string, id: string, body: string, now = Date.now()): Record<string, string> {
  const timestamp = Math.floor(now / 1000)
  return {
    'content-type': 'application/json',
    'webhook-id': id,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': signWebhook(secret, id, timestamp, body)
  }
}
