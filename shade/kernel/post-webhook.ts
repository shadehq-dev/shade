import { createHmac, randomBytes } from 'node:crypto'
import { guardedFetch, OUTBOUND_TIMEOUT_MS, OutboundFailure, OutboundRefusal, type OutboundSeams, type OutboundVerdict } from './outbound.ts'

/*
 * Calling a webhook an admin entered (the frontends' build hooks, and the Webhooks screen's addresses with a signed
 * body, decision 0013 point 16). It goes out through `guardedFetch`
 * (`kernel/outbound.ts`, the way out modules use too): https only, strictly (`buildHookProblem`, content delivery's rule the
 * input schema saves by), and every address the host resolves to must be public, with no exception. The connection
 * goes to the address that was checked (no second lookup, so DNS rebinding can't swap it), 10 seconds and 5 MB at
 * most. Redirects are not followed (a redirect is reported, never called), and what is kept of a failure is the
 * status only, never the other side's text.
 */

interface WebhookResult {
  ok: boolean
  status: number | null
  /** Why it failed, in SHADE's words; null when it worked. */
  error: string | null
  /** The host's breaker was open, so nothing was sent (decision 0018 point 13): a queued delivery waits for it. */
  open?: OutboundFailure
}

/** Stand-ins for the network (tests): a resolver, a dial or the connection (`guardedFetch`'s seams). */
export type WebhookOptions = OutboundSeams

const INTERNAL = 'The webhook points into the server’s own network, which is not allowed here'

/** The rules for one hop of a webhook's call (exported for tests): https only (`buildHookProblem`'s rule). */
export function webhookVerdict(url: URL): OutboundVerdict {
  return url.protocol === 'https:' ? { allow: true } : { allow: false, reason: 'scheme' }
}

/*
 * Signing outgoing webhooks with the Standard Webhooks spec (standardwebhooks.com), whoever sends them (the webhooks
 * part's addresses, content delivery's purge targets, a channel's webhook): each message carries `webhook-id` (the
 * delivery's id, the same on every try), `webhook-timestamp` (seconds, per try) and `webhook-signature`, `v1,` and the
 * base64 HMAC-SHA256 of `<id>.<timestamp>.<body>` with the address's secret. The receiver checks it with the spec's
 * libraries and refuses an old timestamp, so a request can't be replayed later. Kept here, in the kernel, so a part
 * that signs its own calls (delivery's purge targets) needs no switched module (RS9e).
 */

const SECRET_PREFIX = 'whsec_'

/** A new signing secret for an address: `whsec_` and 32 random bytes in base64. */
export function generateWebhookSecret(): string {
  return `${SECRET_PREFIX}${randomBytes(32).toString('base64')}`
}

/** The signature of one message: `v1,<base64>`. */
export function signWebhook(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.startsWith(SECRET_PREFIX) ? secret.slice(SECRET_PREFIX.length) : secret, 'base64')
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

/** SHADE's words for a refusal or failure of `guardedFetch`. */
function webhookError(error: unknown): string {
  if (error instanceof OutboundRefusal) {
    if (error.reason === 'internal') return INTERNAL
    if (error.reason === 'scheme') return 'The webhook address must start with https://'
    return 'The webhook address is not valid'
  }
  if (error instanceof OutboundFailure) {
    if (error.reason === 'unresolved') return 'The webhook’s host name was not found'
    if (error.reason === 'timeout') return `The webhook did not answer within ${OUTBOUND_TIMEOUT_MS / 1000} seconds`
  }
  return 'The webhook could not be reached'
}

/**
 * POSTs to `url` (10 seconds) through `owner`'s breaker for the host (decision 0018 point 13); never throws. `redirectMessage` says what a redirect means for this kind of address (a
 * build hook's, `buildHookRedirectMessage`; a webhook's, `webhookRedirectMessage`). `method` PUT for an API that
 * takes a message that way (a Matrix room's, decision 0013).
 */
export async function postWebhook(url: string, options: WebhookOptions & { owner: string, method?: 'POST' | 'PUT', body?: string, headers?: Record<string, string>, redirectMessage: (location: string | null, url: string) => string }): Promise<WebhookResult> {
  const { body, headers, redirectMessage, method = 'POST', ...seams } = options
  try {
    const response = await guardedFetch(url, { method, ...(body === undefined ? {} : { body }), ...(headers ? { headers } : {}) }, { check: webhookVerdict }, { ...seams, redirect: 'manual' })
    // Never followed: the failure says where it points (scheme and host only) and that the address needs updating.
    if (response.status >= 300 && response.status < 400) return { ok: false, status: response.status, error: redirectMessage(response.headers.get('location'), url) }
    return response.ok ? { ok: true, status: response.status, error: null } : { ok: false, status: response.status, error: `The webhook answered ${response.status}` }
  } catch (error) {
    if (error instanceof OutboundFailure && error.reason === 'open') return { ok: false, status: null, error: error.message, open: error }
    return { ok: false, status: null, error: webhookError(error) }
  }
}
