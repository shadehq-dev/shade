import { guardedFetch, OutboundFailure, OutboundRefusal, type OutboundSeams } from '../../../../kernel/outbound.ts'
import { webhookVerdict } from '../../../../kernel/post-webhook.ts'
import type { PurgeError } from '../../shared/purge-targets.ts'

/*
 * One call of a purge driver to its CDN or purge webhook (decision 0017 point 11.7), through `guardedFetch` under the
 * outbound rules build hooks and webhooks follow (`kernel/post-webhook.ts`): https only, every address public, the
 * connection pinned to the address checked, no redirect followed, 10 seconds, through content delivery's breaker for the
 * host (decision 0019 point 13). What is kept of a failure is SHADE's own word for it and the status, never the
 * other side's text.
 */

/** What one purge clears: everything on these hosts, these cache tags, these addresses. */
export interface PurgeRequest {
  hosts: string[]
  tags: string[]
  urls: string[]
}

export type PurgeResult
  = | { ok: true, status: number | null }
    | { ok: false, error: PurgeError, status: number | null, open?: OutboundFailure }

/** A target as its driver sends to it: the settings and the token opened from the vault. */
export interface PurgeCredentials {
  /** Cloudflare's zone, Fastly's service or Netlify's site. */
  cdnId: string | null
  url: string | null
  token: string
}

/** A purge driver (point 11.5): sends one purge, in as many calls as the CDN's limits need, and stops at a failure. */
export interface PurgeDriver {
  purge: (target: PurgeCredentials, request: PurgeRequest, seams: OutboundSeams) => Promise<PurgeResult>
}

/** SHADE's word for an answer that is not a success. */
export function errorOfStatus(status: number): PurgeError {
  if (status >= 300 && status < 400) return 'redirect'
  if (status === 401 || status === 403) return 'token'
  if (status === 429) return 'limited'
  if (status >= 400 && status < 500) return 'rejected'
  return 'answered'
}

/**
 * POSTs `body` (JSON, or nothing when null) to `url` and reads the answer with `accept` (the status alone, or the
 * answer's JSON too); never throws. The breaker's `open` is handed back, so the queue waits for it (decision 0019
 * point 13.8).
 */
export async function postPurge(url: string, body: string | null, headers: Record<string, string>, seams: OutboundSeams, accept: (response: Response) => Promise<boolean> = async response => response.ok): Promise<PurgeResult> {
  try {
    const init = body === null ? { method: 'POST', headers } : { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } }
    const response = await guardedFetch(url, init, { check: webhookVerdict }, { ...seams, owner: 'content-delivery', redirect: 'manual' })
    if (!response.ok) return { ok: false, error: errorOfStatus(response.status), status: response.status }
    return (await accept(response).catch(() => false)) ? { ok: true, status: response.status } : { ok: false, error: 'rejected', status: response.status }
  } catch (error) {
    if (error instanceof OutboundFailure) {
      if (error.reason === 'open') return { ok: false, error: 'paused', status: null, open: error }
      return { ok: false, error: error.reason === 'timeout' ? 'timeout' : 'unreachable', status: null }
    }
    if (error instanceof OutboundRefusal && error.reason === 'internal') return { ok: false, error: 'internal', status: null }
    return { ok: false, error: 'unreachable', status: null }
  }
}

/** `items` in batches of `size`. */
export function batches<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = []
  for (let start = 0; start < items.length; start += size) result.push(items.slice(start, start + size))
  return result
}
