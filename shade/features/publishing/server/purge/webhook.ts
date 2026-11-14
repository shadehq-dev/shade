import { randomUUID } from 'node:crypto'
import { webhookHeaders } from '../../../webhooks/server/index.ts'
import { batches, postPurge, type PurgeDriver } from './send.ts'

/*
 * The purge webhook (decision 0017 point 11.5): a signed POST to an https address of the operator's (a reverse proxy, a
 * script), signed as outgoing webhooks are (Standard Webhooks: `webhook-id`, `webhook-timestamp`, `webhook-signature`
 * with the target's own secret). The body names what to purge:
 *
 *   { "type": "cache.purge", "timestamp": "…", "data": { "hosts": […], "tags": […], "urls": […] } }
 *
 * `hosts`: purge everything on these hosts; `tags`: every answer carrying the tag (`Surrogate-Key` or `Cache-Tag`);
 * `urls`: these addresses. Any 2xx answer is done. At most `PER_CALL` addresses in one message.
 */

export const PURGE_WEBHOOK_TYPE = 'cache.purge'
/** Addresses per message. */
export const WEBHOOK_PER_CALL = 500

export const webhook: PurgeDriver = {
  async purge(target, request, seams) {
    if (!target.url) return { ok: false, error: 'rejected', status: null }
    const urls = request.urls.length ? batches(request.urls, WEBHOOK_PER_CALL) : [[]]
    let status: number | null = null
    for (const [index, part] of urls.entries()) {
      const data = { hosts: index === 0 ? request.hosts : [], tags: index === 0 ? request.tags : [], urls: part }
      const body = JSON.stringify({ type: PURGE_WEBHOOK_TYPE, timestamp: new Date().toISOString(), data })
      const result = await postPurge(target.url, body, webhookHeaders(target.token, `purge_${randomUUID()}`, body), seams)
      if (!result.ok) return result
      status = result.status
    }
    return { ok: true, status }
  }
}
