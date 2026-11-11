import { isInternalAddress } from './internal-networks.ts'
import { guardedFetch, OUTBOUND_TIMEOUT_MS, OutboundFailure, OutboundRefusal, type OutboundSeams, type OutboundVerdict } from './outbound.ts'

/*
 * Calling a webhook an admin entered (the frontends' build hooks, and the Webhooks screen's addresses with a signed
 * body, decision 0010 point 20). It goes out through `guardedFetch`
 * (`kernel/outbound.ts`, the way out plugins use too): https only, strictly (`buildHookProblem`, publishing's rule the
 * input schema saves by), and every address the host resolves to must be public, with no exception. The connection
 * goes to the address that was checked (no second lookup, so DNS rebinding can't swap it), 10 seconds and 5 MB at
 * most. Redirects are not followed (a redirect is reported, never called), and what is kept of a failure is the
 * status only, never the other side's text.
 */

/** Whether an IP address is in our own network (`kernel/internal-networks.ts`, shared with plugins' outgoing calls). */
export { isInternalAddress }

export interface WebhookResult {
  ok: boolean
  status: number | null
  /** Why it failed, in SHADE's words; null when it worked. */
  error: string | null
  /** The host's breaker was open, so nothing was sent (decision 0047): a queued delivery waits for it. */
  open?: OutboundFailure
}

/** Stand-ins for the network (tests): a resolver, a dial or the connection (`guardedFetch`'s seams). */
export type WebhookOptions = OutboundSeams

const INTERNAL = 'The webhook points into the server’s own network, which is not allowed here'

/** The rules for one hop of a webhook's call (exported for tests): https only (`buildHookProblem`'s rule). */
export function webhookVerdict(url: URL): OutboundVerdict {
  return url.protocol === 'https:' ? { allow: true } : { allow: false, reason: 'scheme' }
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
 * POSTs to `url` (10 seconds) through `owner`'s breaker for the host (decision 0047); never throws. `redirectMessage` says what a redirect means for this kind of address (a
 * build hook's, `buildHookRedirectMessage`; a webhook's, `webhookRedirectMessage`).
 */
export async function postWebhook(url: string, options: WebhookOptions & { owner: string, body?: string, headers?: Record<string, string>, redirectMessage: (location: string | null, url: string) => string }): Promise<WebhookResult> {
  const { body, headers, redirectMessage, ...seams } = options
  try {
    const response = await guardedFetch(url, { method: 'POST', ...(body === undefined ? {} : { body }), ...(headers ? { headers } : {}) }, { check: webhookVerdict }, { ...seams, redirect: 'manual' })
    // Never followed: the failure says where it points (scheme and host only) and that the address needs updating.
    if (response.status >= 300 && response.status < 400) return { ok: false, status: response.status, error: redirectMessage(response.headers.get('location'), url) }
    return response.ok ? { ok: true, status: response.status, error: null } : { ok: false, status: response.status, error: `The webhook answered ${response.status}` }
  } catch (error) {
    if (error instanceof OutboundFailure && error.reason === 'open') return { ok: false, status: null, error: error.message, open: error }
    return { ok: false, status: null, error: webhookError(error) }
  }
}
