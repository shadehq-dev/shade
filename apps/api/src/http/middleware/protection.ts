import { createHash } from 'node:crypto'
import {
  abandonIdempotent,
  burst,
  clientKey,
  conflict,
  finishIdempotent,
  hitRateLimit,
  INVALID_INPUT,
  rateLimited,
  recordRefusal,
  registerAlertRule,
  startIdempotent,
  unauthorized,
  validation,
  verifyWebhook,
  type WebhookScheme
} from '@shadestack/core/services'
import type { Context, MiddlewareHandler } from 'hono'
import { rateLimitSubject } from '../client-ip.ts'
import { requestMeta } from './auth.ts'
import type { AppEnv } from '../env.ts'
import type { Via } from '@shadestack/core/schema'

/*
 * Request protection around routes: rate limits, idempotency keys and incoming webhooks. The decisions are services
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
   * window adds a `protection.rate-limited` entry, with the client's key (a hash, never the IP) (`recordRefusal`).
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
    // The refusal stands either way: the answer stays 429, and the error log says why it isn't audited.
    const client = clientKey(config.APP_SECRET, subjectOf(c, options.key))
    await recordRefusal({ db, counters, actor: null, via: options.audit, report: error => void c.var.runtime.reportError({ source: 'api', scope: `${options.name}: rate limit audit`, error }) }, {
      kind: 'rate-limit',
      subject: `${options.name}:${client}`,
      windowMs: options.windowMs,
      action: 'protection.rate-limited',
      targetType: 'route',
      targetId: options.name,
      summary: `Refused requests to ${options.name}: more than ${options.limit} from one address`,
      meta: { client, limit: options.limit, windowMs: options.windowMs }
    })
  }
  c.header('Retry-After', String(resetSeconds))
  throw rateLimited()
}

/** Rate-limit refusals (`protection.rate-limited`, once per client and window) that count as repeated. */
export const RATE_LIMITED_REPEAT = { count: 3, windowMs: 60 * 60_000 }

// The alert rule over the refusals recorded above (decision 0019, plan F2c): registered where they are made.
registerAlertRule({
  name: 'rate-limited',
  mode: 'checked',
  title: { en: 'Repeated refusals for too many requests', nl: 'Herhaaldelijk geweigerd wegens te veel verzoeken' },
  help: {
    en: 'Three or more addresses refused for too many requests within an hour.',
    nl: 'Drie of meer adressen binnen een uur geweigerd wegens te veel verzoeken.'
  },
  check: burst('protection.rate-limited', RATE_LIMITED_REPEAT,
    (total, routes) => `${total} clients refused for too many requests in the last hour, on ${routes} ${routes === 1 ? 'route' : 'routes'}`,
    'target')
})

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
  return runOnce(c, key, `${c.req.method} ${c.req.path}${owner ? ` ${owner}` : ''}`, rawBody, run)
}

/** Runs `run` once per `key` on `route`, keeping its answer for a retry (see `withIdempotency`). */
async function runOnce(c: Context<AppEnv>, key: string, route: string, rawBody: string, run: () => Promise<Response>): Promise<Response> {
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

/** Refused webhook calls are audited at most once per route in this window. */
const WEBHOOK_AUDIT_WINDOW_MS = 60_000

/**
 * Checks an incoming webhook (`verifyWebhook`, shade/kernel/protection/webhooks.ts) over the raw body before anything
 * parses it: the timestamp, then the signature with the current or the previous secret. Any refusal answers 401
 * "Invalid signature", without saying why; why goes to the audit log (`protection.webhook-refused`), once per route a
 * minute, so a flood of forgeries is one entry. Gives the delivery's id, or null when the scheme has none.
 */
export async function applyWebhook(c: Context<AppEnv>, rawBody: string, name: string, scheme: WebhookScheme, secrets: readonly (string | undefined)[]): Promise<string | null> {
  const verdict = verifyWebhook(scheme, secrets, { rawBody, headers: c.req.header() })
  if (verdict.ok) return verdict.deliveryId
  const { db, redis } = c.var.runtime
  // The refusal stands either way: the answer stays 401, and the error log says why it isn't audited.
  await recordRefusal({ db, counters: redis.ports.counters, actor: null, via: 'api', report: error => void c.var.runtime.reportError({ source: 'api', scope: `${name}: webhook refusal audit`, error }) }, {
    kind: 'webhook',
    subject: name,
    windowMs: WEBHOOK_AUDIT_WINDOW_MS,
    reason: verdict.reason,
    action: 'protection.webhook-refused',
    targetType: 'route',
    targetId: name,
    summary: `Refused a webhook call to ${name}: ${verdict.reason}`
  })
  throw unauthorized({ key: 'api.errors.invalidSignature' }, 'Invalid signature')
}

/**
 * Runs a verified webhook's handler once per delivery id (`deliveryId`, null: every call runs): a provider retrying a
 * delivery that was handled gets the first answer again (`Idempotent-Replayed: true`), one still running 409, so it
 * retries later. The ids are idempotency keys of the route (`webhook <name>`), kept a day; a failed delivery (an
 * exception or a 5xx) frees its id, so the provider's retry runs it again.
 */
export function withDelivery(c: Context<AppEnv>, deliveryId: string | null, name: string, rawBody: string, run: () => Promise<Response>): Promise<Response> {
  return deliveryId === null ? run() : runOnce(c, deliveryId, `webhook ${name}`, rawBody, run)
}
