import type { ModuleRouteAuthKind, ModuleRouteCache } from '@shadestack/core/installed'
import { ROUTES_CACHE_TAG } from '@shadestack/core/schema'

/*
 * The headers SHADE itself sets on every module route's answer (decision 0013 point 18; module platform design §4.9),
 * for trusted and untrusted modules alike: what a handler or the sandbox sent is replaced, never trusted. Set by the
 * app's security middleware (bootstrap/app.ts) after everything else, so neither a handler, an error, a rate limit nor
 * an idempotent replay comes after it.
 */

/** What the dispatcher knows about the route a request reached: set before anything can answer. */
export interface ModuleAnswer {
  /** The matched route's auth; null while no route matched (an unknown route answers no-store too). */
  auth: ModuleRouteAuthKind | null
  /** The matched route's method; null while no route matched. */
  method: string | null
  /** The route's declared cache, as the manifest or sandbox package gave it. */
  cache?: ModuleRouteCache | undefined
  /** The module whose route matched: an error its handler throws is recorded for it (its health, decision 0013 point 19). */
  plugin?: string | undefined
}

/** The policy of every other API answer (bootstrap/app.ts): it loads and runs nothing. */
export const API_ANSWER_CSP = 'default-src \'none\'; frame-ancestors \'none\''

/**
 * The policy of an SVG answer from a module route: styles and `data:` images inside the SVG, nothing else: no script,
 * no outside loads, and `sandbox`, so even an SVG opened on its own runs in an origin of its own, never SHADE's.
 * `frame-ancestors 'none'` as on every other API answer (an `<img>` is not a frame).
 */
export const SVG_ANSWER_CSP = 'default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; frame-ancestors \'none\'; sandbox'

/**
 * Headers that tell a cache how long to keep an answer besides `Cache-Control`: `Expires` and `Pragma`, the CDNs'
 * own (`CDN-Cache-Control`, `Cloudflare-CDN-Cache-Control`, `Vercel-CDN-Cache-Control`, `Surrogate-Control`) and
 * nginx's `X-Accel-Expires`, and the CDNs' tags (`Cache-Tag`, `Surrogate-Key`), which a module could use to dodge or force
 * a purge (decision 0016 point 11.4). A module's answer never keeps them: the route's `cache` alone decides.
 */
const OTHER_CACHE_HEADER = /^(expires|pragma|surrogate-control|surrogate-key|cache-tag|x-accel-expires|(.+-)?cdn-cache-control)$/i

/** The media type of a Content-Type header, lowercase: `image/svg+xml` for `Image/SVG+xml; charset=utf-8`. */
export const mediaTypeOf = (contentType: string | null): string => (contentType ?? '').split(';')[0]!.trim().toLowerCase()

/**
 * The Cache-Control of a module route's answer: `public, max-age=…[, stale-while-revalidate=…]` only for a 200 answer
 * of a public GET route that declares `cache`, to a GET request, setting no cookie; `no-store` for everything else,
 * account, session and token routes above all. The loader refuses `cache` anywhere else; this holds however a route got
 * here.
 */
export function moduleCacheControl(answer: ModuleAnswer, request: { method: string }, response: { status: number, headers: Headers }): string {
  const cache = answer.cache
  const cacheable = !!cache
    && answer.auth === 'public'
    && answer.method === 'GET'
    && request.method === 'GET'
    && response.status === 200
    && !response.headers.has('set-cookie')
    && validSeconds(cache.maxAgeSeconds)
  if (!cacheable) return 'no-store'
  const stale = validSeconds(cache.staleWhileRevalidateSeconds) ? `, stale-while-revalidate=${cache.staleWhileRevalidateSeconds}` : ''
  return `public, max-age=${cache.maxAgeSeconds}${stale}`
}

const validSeconds = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 86_400

/**
 * Sets the answer's final cache and security headers in place:
 * - `Cache-Control` from the route (`moduleCacheControl`), the module's own and every other cache header dropped;
 * - on a cacheable answer, the tag `shade-routes` in `Cache-Tag` (Cloudflare) and `Surrogate-Key` (Fastly, Varnish, a
 *   purge webhook's proxy), which a purge target in front of the API purges after each publish (decision 0016 point
 *   11.3): each CDN reads its own header;
 * - `X-Content-Type-Options: nosniff`, so a browser never reads an answer as another type than it says;
 * - `Content-Security-Policy`, in place of whatever policy the handler sent: `SVG_ANSWER_CSP` for an SVG
 *   (`image/svg+xml`), the API's own policy, which loads and runs nothing, for every other answer.
 */
export function finishModuleAnswer(answer: ModuleAnswer, request: { method: string }, response: { status: number, headers: Headers }): void {
  const { headers } = response
  for (const name of [...headers.keys()]) if (OTHER_CACHE_HEADER.test(name)) headers.delete(name)
  const cacheControl = moduleCacheControl(answer, request, response)
  headers.set('cache-control', cacheControl)
  if (cacheControl !== 'no-store') {
    headers.set('cache-tag', ROUTES_CACHE_TAG)
    headers.set('surrogate-key', ROUTES_CACHE_TAG)
  }
  headers.set('x-content-type-options', 'nosniff')
  headers.set('content-security-policy', mediaTypeOf(headers.get('content-type')) === 'image/svg+xml' ? SVG_ANSWER_CSP : API_ANSWER_CSP)
}
