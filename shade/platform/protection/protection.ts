import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq, lt, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db'
import { idempotencyKeys, rateLimits } from './protection.sql'

/*
 * Request protection the API applies around routes (apps/api/src/http/middleware/protection.ts): rate limits,
 * idempotency keys and webhook signatures. Storage is Postgres so limits and replays hold across API processes.
 */

export interface RateLimitResult {
  allowed: boolean
  limit: number
  remaining: number
  /** When the current window ends. */
  resetAt: Date
}

/**
 * Counts one request against `key` and says whether it is allowed. A sliding window, estimated from two fixed ones:
 * this window's count plus the previous window's, weighted by how much of it still lies within the last `windowMs`.
 * So a client cannot send the full limit at the end of one window and again at the start of the next. Refused
 * requests count too. The increment is atomic (one upsert) and the previous window no longer changes, so concurrent
 * requests never slip past the limit. The first request of a window deletes the key's windows before the previous.
 */
export async function hitRateLimit(db: DbOrTx, key: string, limit: number, windowMs: number, now = new Date()): Promise<RateLimitResult> {
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs)
  const previousStart = new Date(windowStart.getTime() - windowMs)
  const [row] = await db.insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } })
    .returning({ count: rateLimits.count })
  const count = row!.count
  if (count === 1) await db.delete(rateLimits).where(and(eq(rateLimits.key, key), lt(rateLimits.windowStart, previousStart)))
  const [previous] = await db.select({ count: rateLimits.count }).from(rateLimits).where(and(eq(rateLimits.key, key), eq(rateLimits.windowStart, previousStart)))
  const weight = 1 - (now.getTime() - windowStart.getTime()) / windowMs
  const estimate = count + (previous?.count ?? 0) * weight
  return { allowed: estimate <= limit, limit, remaining: Math.max(0, Math.floor(limit - estimate)), resetAt: new Date(windowStart.getTime() + windowMs) }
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
 * outcome. Keys older than IDEMPOTENCY_TTL_MS are expired here first (they count as new).
 */
export async function startIdempotent(db: DbOrTx, key: string, route: string, requestHash: string, now = new Date()): Promise<IdempotencyStart> {
  await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, new Date(now.getTime() - IDEMPOTENCY_TTL_MS)))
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
