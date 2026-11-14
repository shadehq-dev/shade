import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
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

/**
 * A claim still `processing` after this long was left by a request that never ended (its container crashed or
 * restarted mid-handler): the same request may take it over. Five minutes is Node's request timeout (300 s), which the
 * API's own timeouts stay below (`KEEP_ALIVE_TIMEOUT_MS` at most 280 s) and which every proxy in front of it gives up
 * before: past it no client is still waiting for that answer.
 */
export const IDEMPOTENCY_STALE_MS = 5 * 60 * 1000

export type IdempotencyStart
  /**
   * First time (or a claim taken over): run the handler, then `finishIdempotent` (or `abandonIdempotent` when it
   * fails) with `claimedAt`, so only this claim is finished.
   */
  = | { kind: 'new', claimedAt: Date }
  /** Finished before with the same request: send this response again. */
    | { kind: 'replay', status: number, body: string }
  /** The first request with this key is still running. */
    | { kind: 'processing' }
  /** The key was used for a different request. */
    | { kind: 'mismatch' }

/**
 * Claims `key` for `route`. The insert decides: whoever inserts first runs the handler; everyone else sees the stored
 * outcome. A claim's `created_at` is when it was claimed (a `processing` row is never changed otherwise), so:
 * - this key, when older than IDEMPOTENCY_TTL_MS, is expired here first (it counts as new); other keys are purged by
 *   retention (`request-protection`, hourly), not on every request;
 * - a claim still `processing` after IDEMPOTENCY_STALE_MS (a crash) is taken over by the same request, in one
 *   conditional update, so two requests never both take it.
 * A row freed between the insert and the read (the first request failed) is claimed on a second insert.
 */
export async function startIdempotent(db: DbOrTx, key: string, route: string, requestHash: string, now = new Date()): Promise<IdempotencyStart> {
  const thisKey = and(eq(idempotencyKeys.key, key), eq(idempotencyKeys.route, route))
  await db.delete(idempotencyKeys).where(and(thisKey, lt(idempotencyKeys.createdAt, new Date(now.getTime() - IDEMPOTENCY_TTL_MS))))
  for (let round = 0; round < 2; round++) {
    const inserted = await db.insert(idempotencyKeys)
      .values({ key, route, requestHash, status: 'processing', createdAt: now })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key })
    if (inserted.length) return { kind: 'new', claimedAt: now }
    const [row] = await db.select().from(idempotencyKeys).where(thisKey)
    // Freed between the two statements: insert again.
    if (!row) continue
    if (row.requestHash !== requestHash) return { kind: 'mismatch' }
    if (row.status === 'done') return { kind: 'replay', status: row.responseStatus!, body: row.responseBody ?? '' }
    if (row.createdAt.getTime() > now.getTime() - IDEMPOTENCY_STALE_MS) return { kind: 'processing' }
    const [taken] = await db.update(idempotencyKeys).set({ createdAt: now })
      .where(and(thisKey, eq(idempotencyKeys.status, 'processing'), eq(idempotencyKeys.createdAt, row.createdAt)))
      .returning({ key: idempotencyKeys.key })
    return taken ? { kind: 'new', claimedAt: now } : { kind: 'processing' }
  }
  // Freed twice in a row: another request is busy with this key; the client tries again.
  return { kind: 'processing' }
}

/** The claim made at `claimedAt`, still `processing`: a claim taken over is no longer the first request's. */
const claimOf = (key: string, route: string, claimedAt: Date) =>
  and(eq(idempotencyKeys.key, key), eq(idempotencyKeys.route, route), eq(idempotencyKeys.status, 'processing'), eq(idempotencyKeys.createdAt, claimedAt))

/** Stores the response of the claim made at `claimedAt`, for replays. */
export async function finishIdempotent(db: DbOrTx, key: string, route: string, claimedAt: Date, status: number, body: string): Promise<void> {
  await db.update(idempotencyKeys)
    .set({ status: 'done', responseStatus: status, responseBody: body })
    .where(claimOf(key, route, claimedAt))
}

/** Releases the claim made at `claimedAt` after a failure (5xx or an exception), so the client may retry with the same key. */
export async function abandonIdempotent(db: DbOrTx, key: string, route: string, claimedAt: Date): Promise<void> {
  await db.delete(idempotencyKeys).where(claimOf(key, route, claimedAt))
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

/** The last secret's client key, derived once: the API asks on every request, always with the same secret. */
let derived: { secret: string, key: Buffer } | null = null

/**
 * A stable, non-reversible client key for rate limits: HMAC of the IP (or token) with a key derived from the app secret
 * for this purpose only (HKDF, as the vault derives its own: kernel/vault.ts).
 */
export function clientKey(secret: string, value: string): string {
  if (derived?.secret !== secret) derived = { secret, key: Buffer.from(hkdfSync('sha256', secret, 'shade', 'shade:client-key', 32)) }
  return createHmac('sha256', derived.key).update(value).digest('base64url').slice(0, 32)
}

/** Deletes the stored keys older than `before` (retention's period, `request-protection`); returns how many. */
export async function purgeIdempotencyKeys(db: DbOrTx, before: Date): Promise<number> {
  return (await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, before)).returning({ key: idempotencyKeys.key })).length
}
