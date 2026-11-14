import { batches, postPurge, type PurgeDriver } from './send.ts'

/*
 * Cloudflare (decision 0017 point 11.5): the zone's purge API on Cloudflare's own fixed host, with an API token that has
 * Zone › Cache Purge on that zone only. A site is purged by its host (everything on it), the API by the tag
 * `shade-routes`, a deleted file by its address. One kind per call, as the API asks, and at most `PER_CALL` values in
 * each, the smallest limit across Cloudflare's plans.
 */

export const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4'
/** Values per call: Cloudflare's limit for URLs, tags and hosts on its smaller plans. */
export const CLOUDFLARE_PER_CALL = 30

export const cloudflare: PurgeDriver = {
  async purge(target, request, seams) {
    if (!target.zoneId) return { ok: false, error: 'rejected', status: null }
    const address = `${CLOUDFLARE_API}/zones/${encodeURIComponent(target.zoneId)}/purge_cache`
    const calls = [
      ...batches(request.hosts, CLOUDFLARE_PER_CALL).map(hosts => ({ hosts })),
      ...batches(request.tags, CLOUDFLARE_PER_CALL).map(tags => ({ tags })),
      ...batches(request.urls, CLOUDFLARE_PER_CALL).map(files => ({ files }))
    ]
    let status: number | null = null
    for (const body of calls) {
      // `success: true` in the answer's JSON is what Cloudflare means by done.
      const result = await postPurge(address, JSON.stringify(body), { authorization: `Bearer ${target.token}` }, seams, async response => ((await response.json()) as { success?: unknown }).success === true)
      if (!result.ok) return result
      status = result.status
    }
    return { ok: true, status }
  }
}
