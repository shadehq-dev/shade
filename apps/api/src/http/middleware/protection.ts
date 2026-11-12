import { createHash } from 'node:crypto'
import {
  abandonIdempotent,
  clientKey,
  conflict,
  finishIdempotent,
  hitRateLimit,
  INVALID_INPUT,
  rateLimited,
  recordAudit,
  startIdempotent,
  unauthorized,
  validation,
  verifyHmacSignature
} from '@shadestack/core/services'
import type { Context, MiddlewareHandler } from 'hono'
import { rateLimitSubject } from '../client-ip.ts'
import { requestMeta } from './auth.ts'
import type { AppEnv } from '../env.ts'
import type { Via } from '@shadestack/core/schema'

/*
 * Request protection around routes: rate limits, idempotency keys and webhook signatures. The decisions are services
 * (shade/kernel/protection), the counts on the counters port (Redis) and the keys in Postgres; these helpers turn
 * them into HTTP. Each `apply…` returns the response to send instead of running the handler, or null to go on; the
 * middleware wrappers use them for whole routes, the plugin dispatcher calls them per matched route.
 */

export interface RateLimitOptions {
  /** Requests allowed per window. */
  limit: number
  windowMs: number
  /**
   * What a "client" is: the IP (anonymous visitors, sign-in; IPv6 by its /64), the API token, `{ account }`: one
   * account however many addresses ask for it (sign-in, on top of the per-IP limit), or `{ user }`: one user
   * by their account's id (plugins' user routes, decision 0011).
   */
  key: 'ip' | 'token' | { account: string } | { user: string }
  /** Namespace so different routes have separate budgets, e.g. `appointments.book`. */
  name: string
  /**
   * Record refusals in the audit log (sign-ins), through this channel: the first refused request of a client per
   * window adds a `protection.rate-limited` entry, with the client's key (a hash, never the IP).
   */
  audit?: Via
}

/**
 * Counts the request; over the limit answers 429 (`RATE_LIMITED`) with `Retry-After`. Sets `RateLimit-Limit`,
 * `RateLimit-Remaining` and `RateLimit-Reset` on every response. Clients are keyed by an HMAC of their IP or token,
 * so neither is stored. Counted in Redis (the counters port, keys `<REDIS_PREFIX>counter:<name>:<client>:<window>`),
 * shared by every container; while Redis does not answer the request is refused with 503 (`UNAVAILABLE`), never let
 * through uncounted (decision 0006 point 7).
 */
export async function applyRateLimit(c: Context<AppEnv>, options: RateLimitOptions): Promise<void> {
  const client = subjectOf(c, options.key)
  const { config, db, redis } = c.var.runtime
  const { counters } = redis.ports
  const result = await hitRateLimit(counters, `${options.name}:${clientKey(config.APP_SECRET, client)}`, options.limit, options.windowMs)
  const resetSeconds = Math.max(0, Math.ceil((result.resetAt.getTime() - Date.now()) / 1000))
  c.header('RateLimit-Limit', String(result.limit))
  c.header('RateLimit-Remaining', String(result.remaining))
  c.header('RateLimit-Reset', String(resetSeconds))
  if (result.allowed) return
  if (options.audit) {
    // Once per client and window: a fixed window of its own, with no carry-over (the limit's sliding estimate would
    // count this window's refusals into the next and never audit again while the attack goes on).
    const client = clientKey(config.APP_SECRET, subjectOf(c, options.key))
    const window = Math.floor(Date.now() / options.windowMs)
    try {
      const marker = await counters.hit(`${options.name}:${client}:audited:${window}`, { limit: 1, windowMs: options.windowMs })
      if (marker.allowed) {
        await recordAudit(db, { actor: null, via: options.audit }, {
          action: 'protection.rate-limited',
          targetType: 'route',
          targetId: options.name,
          summary: `Refused requests to ${options.name}: more than ${options.limit} from one address`,
          meta: { client, limit: options.limit, windowMs: options.windowMs }
        })
      }
    } catch (error) {
      // The refusal stands: the answer stays 429, and the error log says why it isn't audited.
      void c.var.runtime.reportError({ source: 'api', scope: `${options.name}: rate limit audit`, error })
    }
  }
  c.header('Retry-After', String(resetSeconds))
  throw rateLimited()
}

function subjectOf(c: Context<AppEnv>, key: RateLimitOptions['key']): string {
  if (key === 'token') return c.req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  if (key === 'ip') {
    const ip = requestMeta(c).ip
    return ip ? rateLimitSubject(ip) : 'unknown'
  }
  if ('user' in key) return `user:${key.user}`
  return `account:${key.account.trim().toLowerCase()}`
}

/** `rateLimit(options)` as Hono middleware for a whole route. */
export function rateLimit(options: RateLimitOptions): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await applyRateLimit(c, options)
    return next()
  }
}

const IDEMPOTENCY_KEY = /^[\x21-\x7e]{8,128}$/

/**
 * Idempotency for unsafe requests (checkout, payments): the `Idempotency-Key` header is required (8–128 printable
 * characters). The first request runs `run`; a retry with the same key and body gets the stored response; a retry
 * while the first still runs gets 409; the same key with another body gets 422. A failed first request (exception or
 * 5xx) frees the key so the client can retry; one that never ended (a crash) holds it for `IDEMPOTENCY_STALE_MS`, then
 * the same request takes it over. `owner` keeps keys apart per caller (a user's id), so
 * one user's key never replays another's answer.
 */
export async function withIdempotency(c: Context<AppEnv>, rawBody: string, run: () => Promise<Response>, owner?: string): Promise<Response> {
  const key = c.req.header('idempotency-key') ?? ''
  if (!IDEMPOTENCY_KEY.test(key)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'Idempotency-Key', message: 'Send an Idempotency-Key header of 8–128 printable characters', key: 'api.errors.idempotencyKeyFormat' }])
  const route = `${c.req.method} ${c.req.path}${owner ? ` ${owner}` : ''}`
  const { db } = c.var.runtime
  const start = await startIdempotent(db, key, route, createHash('sha256').update(rawBody).digest('hex'))
  if (start.kind === 'replay') return c.body(start.body, start.status as 200, { 'content-type': 'application/json', 'idempotent-replayed': 'true' })
  if (start.kind === 'processing') throw conflict({ key: 'api.errors.idempotencyKeyRunning' }, 'A request with this Idempotency-Key is still running')
  if (start.kind === 'mismatch') throw validation({ key: 'api.errors.idempotencyKeyReused' }, 'This Idempotency-Key was used for a different request')
  let response: Response
  try {
    response = await run()
  } catch (error) {
    await abandonIdempotent(db, key, route, start.claimedAt)
    throw error
  }
  if (response.status >= 500) await abandonIdempotent(db, key, route, start.claimedAt)
  else await finishIdempotent(db, key, route, start.claimedAt, response.status, await response.clone().text())
  return response
}

/**
 * Checks a webhook's HMAC-SHA256 signature (`header`, hex or base64) over the raw body before anything parses it.
 * No secret configured or a bad signature → 401 without detail. Handlers still re-fetch the resource from the
 * provider: a valid signature only proves who sent it.
 */
export function applyWebhookSignature(c: Context<AppEnv>, rawBody: string, header: string, secret: string | undefined): void {
  if (secret && verifyHmacSignature(secret, rawBody, c.req.header(header) ?? '')) return
  throw unauthorized({ key: 'api.errors.invalidSignature' }, 'Invalid signature')
}
