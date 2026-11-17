import { batches, postPurge, type PurgeDriver, type PurgeResult } from './send.ts'

/*
 * Fastly (decision 0017 point 11.5): the purge API on Fastly's own fixed host, by service, with an API token in the
 * `Fastly-Key` header that has only the scopes `purge_select` (URLs and surrogate keys) and `purge_all` (everything on
 * the service). Sources, read 17 November 2026:
 * - the endpoints: https://www.fastly.com/documentation/reference/api/purging/ and Fastly's generated client
 *   reference, https://github.com/fastly/fastly-js/blob/main/docs/PurgeApi.md (a URL is given as host and path,
 *   without the scheme: `www.example.com/path/to/object-to-purge`);
 * - the header and the limits: https://www.fastly.com/documentation/reference/api/ (`Fastly-Key`; URL and key purges
 *   average at most 100,000 an hour, purge-all counts against the 1,000 writes an hour; over a limit, 429);
 * - the scopes: https://www.fastly.com/documentation/guides/organizations-and-accounts/account-members-and-permissions/managing-account-level-api-tokens
 *   (an expired token answers 401).
 *
 * A site is purged by `purge_all` on its service (Fastly has no purge by host: a service with more domains is cleared
 * whole), the API by the surrogate key `shade-routes` (SHADE sets `Surrogate-Key` on every cacheable plugin answer),
 * a deleted file by its URL, one URL a call. Every purge is hard, never `Fastly-Soft-Purge`: a soft purge only marks
 * an object stale, and a stale copy may still be served (`stale-while-revalidate`, `stale-if-error`), which erasure
 * (point 11.3) and Cloudflare's purge do not allow. A purge-all clears the tags and URLs too, so nothing else is sent
 * with it. Any 2xx answer is done: Fastly's reference shows no answer body to check.
 */

export const FASTLY_API = 'https://api.fastly.com'
/** Surrogate keys per call: "Up to 256 surrogate keys can be purged in one batch request". */
export const FASTLY_KEYS_PER_CALL = 256
/** URLs purged one by one; past this many in one purge, the service is purged whole instead. */
export const FASTLY_MAX_URL_CALLS = 25

export const fastly: PurgeDriver = {
  async purge(target, request, seams) {
    if (!target.zoneId) return { ok: false, error: 'rejected', status: null }
    const service = `${FASTLY_API}/service/${encodeURIComponent(target.zoneId)}`
    const headers = { 'fastly-key': target.token, 'accept': 'application/json' }
    const send = (url: string, body: string | null) => postPurge(url, body, headers, seams)

    // Everything on the service: POST /service/{service_id}/purge_all, no body.
    if (request.hosts.length || request.urls.length > FASTLY_MAX_URL_CALLS) return send(`${service}/purge_all`, null)

    const calls: (() => Promise<PurgeResult>)[] = [
      // Surrogate keys: POST /service/{service_id}/purge with { "surrogate_keys": [...] }, at most 256 a call.
      ...batches(request.tags, FASTLY_KEYS_PER_CALL).map(keys => () => send(`${service}/purge`, JSON.stringify({ surrogate_keys: keys }))),
      // One URL: POST /purge/{cached_url}, the URL without its scheme, no body.
      ...request.urls.map(url => () => send(`${FASTLY_API}/purge/${cachedUrl(url)}`, null))
    ]
    let status: number | null = null
    for (const call of calls) {
      const result = await call()
      if (!result.ok) return result
      status = result.status
    }
    return { ok: true, status }
  }
}

/** A URL as Fastly's purge path takes it: host and path (and query), without the scheme. */
function cachedUrl(url: string): string {
  const parsed = new URL(url)
  return `${parsed.host}${parsed.pathname}${parsed.search}`
}
