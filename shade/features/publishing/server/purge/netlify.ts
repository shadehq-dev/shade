import { postPurge, type PurgeDriver } from './send.ts'

/*
 * Netlify (decision 0017 point 11.5): the purge API on Netlify's own fixed host, by site, with a personal access token
 * (`Authorization: Bearer`). Sources, read 17 November 2026:
 * - the purge: https://docs.netlify.com/platform/caching/ ("Purge by site" and "Purge by cache tag": a POST to
 *   `/api/v1/purge` with `site_id` and, to purge by tag, `cache_tags`; without `cache_tags` the whole site is purged;
 *   each tag or site at most twice every 5 seconds, else 429) and https://open-api.netlify.com/ (`purgeCache`: 202,
 *   404 for an unknown site);
 * - the token and the limits: https://docs.netlify.com/api/get-started/ (personal access tokens, 500 requests a
 *   minute).
 *
 * Netlify purges a whole site or cache tags, never a single URL. A site is purged whole (`site_id` alone), the API by
 * the tag `shade-routes` (Netlify reads `Cache-Tag`, which SHADE sets on every cacheable plugin answer), and a deleted
 * file's URL, which Netlify can't purge alone, by purging the site whole: erasure (point 11.3) needs it gone. A whole
 * purge clears the tags too, so it goes alone. Any 2xx answer is done (Netlify answers 202 and purges in the
 * background).
 */

export const NETLIFY_API = 'https://api.netlify.com/api/v1'

export const netlify: PurgeDriver = {
  async purge(target, request, seams) {
    if (!target.zoneId) return { ok: false, error: 'rejected', status: null }
    const whole = request.hosts.length > 0 || request.urls.length > 0
    if (!whole && !request.tags.length) return { ok: true, status: null }
    // POST /api/v1/purge { site_id[, cache_tags] }: an empty `cache_tags` purges nothing, so it is left out for a whole purge.
    const body = whole ? { site_id: target.zoneId } : { site_id: target.zoneId, cache_tags: request.tags }
    return postPurge(`${NETLIFY_API}/purge`, JSON.stringify(body), { authorization: `Bearer ${target.token}` }, seams)
  }
}
