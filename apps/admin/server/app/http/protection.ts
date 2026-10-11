import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from './env'

/*
 * Protection for visitor-facing routes (public role). These are stubs: the middleware is wired in
 * the right places, the decisions are yours to implement.
 */

export interface RateLimitOptions {
  /** Requests allowed per window. */
  limit: number
  windowMs: number
  /** What a "client" is: the IP (anonymous visitors) or the API token. */
  key: 'ip' | 'token'
  /** Namespace so different routes have separate budgets, e.g. `contact-form.submit`. */
  name: string
}

/**
 * Fixed-window rate limiting.
 * TODO(08-standalone-api):
 * - Store counters in Postgres (an `rate_limits(key, window_start, count)` table with an upsert) so limits
 *   hold across the replicas of the public role; an in-memory Map is fine only for `SHADE_API_ROLE=all`.
 * - Key = `${name}:${ip or token hash}`; hash IPs (sha256 with APP_SECRET) before storing.
 * - Over the limit → 429 with `Retry-After`, as an ApiErrorBody-shaped JSON (code `RATE_LIMITED`).
 * - Set `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset` headers on every response.
 */
export function rateLimit(_options: RateLimitOptions): MiddlewareHandler<AppEnv> {
  return async () => {
    // TODO(08-standalone-api)
    throw new Error('Not implemented')
  }
}

/**
 * Idempotency keys for unsafe visitor requests (checkout, payments): a retried request with the same
 * `Idempotency-Key` header returns the stored response instead of running twice.
 * TODO(08-standalone-api):
 * - Require the header (VALIDATION when missing); key format: 8–128 printable characters.
 * - Table `idempotency_keys(key, route, request_hash, status, response_status, response_body, created_at)`.
 * - First request: insert with status `processing` (unique key + route), run the handler, store the response.
 * - Same key, same request hash, finished → replay the stored response. Still processing → 409.
 *   Same key, different body → 422 (client bug).
 * - Expire keys after 24 hours (sweeper).
 */
export function idempotency(): MiddlewareHandler<AppEnv> {
  return async () => {
    // TODO(08-standalone-api)
    throw new Error('Not implemented')
  }
}

/**
 * Verifies a webhook's signature over the **raw** request body before anything parses it.
 * TODO(08-standalone-api):
 * - `secret` comes from module/provider configuration; compute HMAC (algorithm per provider, usually SHA-256)
 *   over the raw bytes and compare with `timingSafeEqual`.
 * - Reject stale timestamps when the provider signs one (replay protection, e.g. 5 minutes).
 * - Failure → 401 without detail. On success store the raw body for the handler (`c.set`) since the stream is consumed.
 * - Even when the signature is valid, handlers re-fetch the resource from the provider: never trust webhook bodies.
 */
export function verifyWebhookSignature(_options: { header: string, secret: () => string }): MiddlewareHandler<AppEnv> {
  return async () => {
    // TODO(08-standalone-api)
    throw new Error('Not implemented')
  }
}
