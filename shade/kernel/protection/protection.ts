import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq, lt } from 'drizzle-orm'
import type { DbOrTx } from '../db/index.ts'
import { serviceUnavailable } from '../errors.ts'
import type { Counters } from '../ports.ts'
import { idempotencyKeys } from './protection.sql.ts'

/*
 * Request protection the API applies around routes (apps/api/src/http/middleware/protection.ts): rate limits,
 * idempotency keys and webhook signatures. Rate limits count on the counters port (Redis, decision 0003 point 3), so
 * they hold across every container of an instance; idempotency keys are records, in Postgres.
 */

export interface RateLimitResult {
  allowed: boolean
  limit: number
  remaining: number
  /** When the current window ends. */
  resetAt: Date
}

/** The message of the 503 a rate-limited request gets while its count cannot be made. */
export const RATE_LIMIT_UNAVAILABLE = 'Requests cannot be counted just now. Try again shortly.'

/**
 * Counts one request against `key` and says whether it is allowed. A sliding window, estimated from two fixed ones:
 * this window's count plus the previous window's, weighted by how much of it still lies within the last `windowMs`.
 * So a client cannot send the full limit at the end of one window and again at the start of the next. Refused
 * requests count too. Windows are aligned to the clock (`windowMs` from the epoch), each one a counter of its own,
 * `<key>:<window number>`, that lives two windows, so it is still there as the previous one. The increment is atomic
 * (one script on Redis) and the previous window no longer changes, so concurrent requests never slip past the limit.
 *
 * Fails closed (decisions 0003, 0006 point 7): without the counters port, or when Redis does not answer, it throws
 * UNAVAILABLE (503), so no limited request goes through uncounted.
 */
export async function hitRateLimit(counters: Counters | undefined, key: string, limit: number, windowMs: number, now = new Date()): Promise<RateLimitResult> {
  if (!counters) throw serviceUnavailable(RATE_LIMIT_UNAVAILABLE)
  const window = Math.floor(now.getTime() / windowMs)
  const windowStart = window * windowMs
  let count: number
  let previous: number
  try {
    [{ count }, previous] = await Promise.all([
      counters.hit(`${key}:${window}`, { limit, windowMs: 2 * windowMs }),
      counters.peek(`${key}:${window - 1}`)
    ])
  } catch (error) {
    // The cause goes to the log with the 503 (apps/api/src/http/errors.ts), never to the client.
    throw Object.assign(serviceUnavailable(RATE_LIMIT_UNAVAILABLE), { cause: error })
  }
  const weight = 1 - (now.getTime() - windowStart) / windowMs
  const estimate = count + previous * weight
  return { allowed: estimate <= limit, limit, remaining: Math.max(0, Math.floor(limit - estimate)), resetAt: new Date(windowStart + windowMs) }
}

/** Idempotency keys are kept this long. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000

export type IdempotencyStart
  /** First time: run the handler, then `finishIdempotent` (or `abandonIdempotent` when it fails). */
  = | { kind: 'new' }
  /** Finished before with the same request: send this response again. */
    | { kind: 'replay', status: number, body: string }
  /** The first request with this key is still running. */
    | { kind: 'processing' }
  /** The key was used for a different request. */
    | { kind: 'mismatch' }

/**
 * Claims `key` for `route`. The insert decides: whoever inserts first runs the handler; everyone else sees the stored
 * outcome. This key, when older than IDEMPOTENCY_TTL_MS, is expired here first (it counts as new); the others are
 * purged by retention (`request-protection`, daily), not on every request.
 */
export async function startIdempotent(db: DbOrTx, key: string, route: string, requestHash: string, now = new Date()): Promise<IdempotencyStart> {
  await db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.key, key), eq(idempotencyKeys.route, route), lt(idempotencyKeys.createdAt, new Date(now.getTime() - IDEMPOTENCY_TTL_MS))))
  const inserted = await db.insert(idempotencyKeys)
    .values({ key, route, requestHash, status: 'processing' })
    .onConflictDoNothing()
    .returning({ key: idempotencyKeys.key })
  if (inserted.length) return { kind: 'new' }
  const [row] = await db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.key, key), eq(idempotencyKeys.route, route)))
  if (!row) return { kind: 'new' } // expired between the two statements: treat as new on the next try
  if (row.requestHash !== requestHash) return { kind: 'mismatch' }
  if (row.status !== 'done') return { kind: 'processing' }
  return { kind: 'replay', status: row.responseStatus!, body: row.responseBody ?? '' }
}

/** Stores the response of a claimed key, for replays. */
export async function finishIdempotent(db: DbOrTx, key: string, route: string, status: number, body: string): Promise<void> {
  await db.update(idempotencyKeys)
    .set({ status: 'done', responseStatus: status, responseBody: body })
    .where(and(eq(idempotencyKeys.key, key), eq(idempotencyKeys.route, route)))
}

/** Releases a claimed key after a failure (5xx or an exception), so the client may retry with the same key. */
export async function abandonIdempotent(db: DbOrTx, key: string, route: string): Promise<void> {
  await db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.key, key), eq(idempotencyKeys.route, route), eq(idempotencyKeys.status, 'processing')))
}

/**
 * Checks an HMAC-SHA256 signature over the raw body, in constant time. `signature` may be hex or base64 and may
 * carry a `sha256=` prefix (GitHub, Stripe-style headers are parsed by the caller). Empty secrets never verify.
 */
export function verifyHmacSignature(secret: string, rawBody: string, signature: string): boolean {
  if (!secret || !signature) return false
  const value = signature.replace(/^sha256=/i, '').trim()
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest()
  const given = /^[0-9a-f]+$/i.test(value) && value.length === expected.length * 2 ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** A stable, non-reversible client key for rate limits: HMAC of the IP (or token) with the app secret. */
export function clientKey(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url').slice(0, 32)
}

/** Deletes the stored keys older than `before` (retention's period, `request-protection`); returns how many. */
export async function purgeIdempotencyKeys(db: DbOrTx, before: Date): Promise<number> {
  return (await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, before)).returning({ key: idempotencyKeys.key })).length
}
