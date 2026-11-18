import { memoryBreakers } from './coordination/breakers.ts'
import { ShadeError } from './errors.ts'
import { log } from './log.ts'
import { metrics } from './metrics.ts'
import { OutboundFailure, OutboundRefusal } from './outbound-errors.ts'
import type { BreakerOutcome, Breakers, BreakerState, BreakerStatus, BreakerView } from './ports.ts'

export { BREAKER_FIRST_OPEN_MS, BREAKER_JITTER, BREAKER_KEEP_MS, BREAKER_MAX_OPEN_MS, BREAKER_MIN_FAILURES, BREAKER_WINDOW_MS, memoryBreakers, openTime } from './coordination/breakers.ts'

/*
 * Circuit breakers for outside services (decision 0019 point 13): wrapped around a call out, not its caller, at these points
 * only: `guardedFetch` (plugins' calls, webhooks, build hooks), the payment provider, the email drivers, the S3 client
 * and the error reporter. Not the OTLP exporters, process connections, Postgres or Redis (point 2).
 *
 * - One breaker per `<owner>:<host>[:port]` (point 3): the owner is the core feature that calls (`payments`, `email`,
 *   `media`, `backups`, `webhooks`, `publishing`, `errors`) or `plugin:<name>`, which keeps at most 50 keys.
 * - Only a timeout, a connection error, a host not found, a 5xx (not 501) and a 429 count as failures (point 4); a 4xx,
 *   a refusal by the rules and a breaker's own refusal never do.
 * - The state is shared through the `Breakers` port (Redis), set at start (`useBreakers`). This container keeps an open
 *   state it has read until its time is up, so an open breaker costs no Redis call. When Redis does not answer, the
 *   container's own breakers in memory stand in, with the same rules, and calls go out (point 6: it fails open).
 * - While a breaker is open, the call is not made: `OutboundFailure` with reason `open` and `retryAt` (point 7).
 */

/** A plugin's most breakers at once (point 3). */
export const PLUGIN_BREAKER_KEYS = 50

/** The core features that call out through a breaker (point 3); a plugin's calls are `plugin:<name>`. */
export const CORE_BREAKER_OWNERS = ['payments', 'email', 'media', 'backups', 'webhooks', 'publishing', 'errors', 'tax'] as const

/*
 * The metrics (point 12, decision 0019 point 11.4), per container: the owner from the code only (core's features and the
 * installed plugins' names, at most 64), the host capped at 50 values, past that `other`.
 */
const LABELS = { owner: { max: 64 }, host: { max: 50 } } as const
const stateGauge = metrics.gauge({ name: 'shade_breaker_state', help: 'Each outside service\'s breaker as this container last saw it: 0 closed, 1 half-open, 2 open (decision 0019 point 13).', labels: LABELS })
const opensTotal = metrics.counter({ name: 'shade_breaker_opens_total', help: 'Breakers this container saw open after repeated failures, by owner and host (decision 0019 point 13).', labels: LABELS })
const refusedTotal = metrics.counter({ name: 'shade_breaker_refused_total', help: 'Calls out not made because their breaker was open, by owner and host (decision 0019 point 13).', labels: LABELS })
const STATE_VALUE: Record<BreakerState, number> = { 'closed': 0, 'half-open': 1, 'open': 2 }
/** A failing Redis is said at most this often. */
const WARN_EVERY_MS = 60_000

let shared: Breakers | null = null
let fallback: Breakers = memoryBreakers()
/** The breakers this container saw open or half-open, and until when it refuses without asking. */
const known = new Map<string, number>()
let warnedAt = 0

/** The instance's breakers (the Redis driver's), from start; null goes back to this process's own (tests). */
export function useBreakers(breakers: Breakers | null): void {
  shared = breakers
  fallback = memoryBreakers()
  known.clear()
}

/** One step on the shared breakers, or on this container's own when Redis does not answer. */
async function step<T>(work: (breakers: Breakers) => Promise<T>): Promise<T> {
  if (shared) {
    try {
      return await work(shared)
    } catch (error) {
      if (Date.now() - warnedAt >= WARN_EVERY_MS) {
        warnedAt = Date.now()
        log.warn('the breakers in Redis do not answer: each container keeps its own for now', { error })
      }
    }
  }
  return work(fallback)
}

/** The key's host part: the address's host with its port when it has one (`smtp.example.com:587`). */
export function breakerHostOf(target: string | URL): string {
  if (target instanceof URL) return target.host
  try {
    return new URL(target).host || target
  } catch {
    return target
  }
}

/** A breaker's key. */
export const breakerKey = (owner: string, target: string | URL) => `${owner}:${breakerHostOf(target)}`

/** A key's owner and host: `plugin:shop:api.example.com` is the plugin's, `payments:api.mollie.com` core's. */
export function breakerPartsOf(key: string): { owner: string, host: string } {
  const owner = key.startsWith('plugin:') ? key.slice(0, key.indexOf(':', 'plugin:'.length)) : key.slice(0, key.indexOf(':'))
  return { owner, host: key.slice(owner.length + 1) }
}

/** The breakers of the instance that are not closed, oldest stretch first (point 10's list, point 11's alert). */
export async function listBreakers(): Promise<(BreakerStatus & { owner: string, host: string })[]> {
  return (await step(breakers => breakers.list())).map(status => ({ ...status, ...breakerPartsOf(status.key) }))
}

/**
 * "Try now" (point 10): the breaker goes half-open, so the next call is its probe. False when it is not open. This
 * container asks the shared breakers on that call (it would not when it forgot the key), so the call is counted as the
 * probe; the others forget what they saw open when the change is announced (`forgetOpenBreakers`).
 */
export async function resetBreaker(key: string): Promise<boolean> {
  known.set(key, 0)
  return step(breakers => breakers.reset(key))
}

/**
 * Asks the shared breakers again on the next call to each service this container saw open, instead of refusing until
 * the time it saw: another container may have been told "Try now" (point 10; the `breakers` messages).
 */
export function forgetOpenBreakers(): void {
  for (const key of known.keys()) known.set(key, 0)
}

/** The time, as people read it in a message (UTC). */
const clockTime = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`

/** The failure a caller gets while the breaker is open. */
export function openFailure(target: string | URL, retryAt: number): OutboundFailure {
  const host = breakerHostOf(target)
  return new OutboundFailure('open', host, `SHADE stopped calling ${host} after repeated failures; it tries again at ${clockTime(retryAt)}`, retryAt)
}

/** The open breaker's failure in `error` or its causes (a plugin may wrap it), or null. */
export function openBreakerIn(error: unknown): OutboundFailure | null {
  for (let found = error, depth = 0; found && depth < 5; found = (found as { cause?: unknown }).cause, depth++) {
    if (found instanceof OutboundFailure && found.reason === 'open' && found.retryAt !== null) return found
  }
  return null
}

/** How a call went, for its breaker: a failure (with its note), an answer, or neither (it never left, or was stopped). */
export type BreakerJudgement = { kind: 'failure', note: string, retryAfterMs?: number } | { kind: 'answer' } | { kind: 'neither' }

/** A 429's `Retry-After` in milliseconds: seconds or a date. */
export function retryAfterOf(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : Math.max(0, at - now)
}

/**
 * The usual judgement (point 4): a `Response` with a 5xx (not 501) or a 429 is a failure, any other an answer; a
 * timeout, a host not found or no connection is a failure; a refusal by the rules, a breaker's own refusal and a call
 * the caller stopped are neither. Any other error is a failure.
 */
export function judgeCall(outcome: { result: unknown } | { error: unknown }): BreakerJudgement {
  if ('error' in outcome) {
    const { error } = outcome
    if (error instanceof OutboundRefusal) return { kind: 'neither' }
    if (error instanceof OutboundFailure) {
      if (error.reason === 'open') return { kind: 'neither' }
      // Too large is an answer: the service is up.
      if (error.reason === 'size') return { kind: 'answer' }
      return { kind: 'failure', note: error.reason }
    }
    const name = (error as { name?: unknown } | null)?.name
    if (name === 'AbortError') return { kind: 'neither' }
    if (name === 'TimeoutError') return { kind: 'failure', note: 'timeout' }
    return { kind: 'failure', note: 'connection' }
  }
  const { result } = outcome
  if (result instanceof Response) {
    if (result.status === 429) {
      const retryAfterMs = retryAfterOf(result.headers.get('retry-after'))
      return { kind: 'failure', note: '429', ...(retryAfterMs === undefined ? {} : { retryAfterMs }) }
    }
    if (result.status >= 500 && result.status !== 501) return { kind: 'failure', note: String(result.status) }
  }
  return { kind: 'answer' }
}

export interface BreakerCall {
  /** The call's own timeout: how long its probe has its turn. */
  timeoutMs: number
  /** How a call went, when not the usual (`judgeCall`): the SMTP driver's. */
  judge?: (outcome: { result: unknown } | { error: unknown }) => BreakerJudgement
}

/**
 * Makes `call` through the breaker of `owner` and `target`'s host. Throws `OutboundFailure` (`open`, with `retryAt`)
 * without calling while it is open; otherwise returns or throws what the call did, after counting it.
 */
export async function throughBreaker<T>(owner: string, target: string | URL, call: () => Promise<T>, options: BreakerCall): Promise<T> {
  const key = breakerKey(owner, target)
  const labels = { owner, host: breakerHostOf(target) }
  let probe = false
  const until = known.get(key)
  if (until !== undefined) {
    if (Date.now() < until) {
      refusedTotal.inc(labels)
      throw openFailure(target, until)
    }
    const admitted = await step(breakers => breakers.admit(key, options.timeoutMs))
    if (!admitted.allowed) {
      known.set(key, admitted.retryAt)
      refusedTotal.inc(labels)
      throw openFailure(target, admitted.retryAt)
    }
    probe = admitted.probe
    if (!probe) known.delete(key)
  }
  let outcome: { result: T } | { error: unknown }
  try {
    outcome = { result: await call() }
  } catch (error) {
    outcome = { error }
  }
  const judged = (options.judge ?? judgeCall)(outcome)
  if (judged.kind !== 'neither') {
    const recorded: BreakerOutcome = {
      ok: judged.kind === 'answer',
      probe,
      ...(judged.kind === 'failure' ? { note: judged.note, ...(judged.retryAfterMs === undefined ? {} : { retryAfterMs: judged.retryAfterMs }) } : {}),
      ...(owner.startsWith('plugin:') ? { group: { name: owner, limit: PLUGIN_BREAKER_KEYS } } : {})
    }
    const view: BreakerView = await step(breakers => breakers.record(key, recorded))
    if (view.state === 'closed' || view.retryAt === null) known.delete(key)
    else known.set(key, view.retryAt)
    stateGauge.set(labels, STATE_VALUE[view.state])
    if (view.opened) opensTotal.inc(labels)
  }
  if ('error' in outcome) throw outcome.error
  return outcome.result
}

/**
 * A request's answer while a service's breaker is open (point 7): UNAVAILABLE (503), keyed for the admin, carrying the
 * open failure as its cause, so the API says when to try again (`Retry-After`) and logs no error.
 */
export function breakerUnavailable(open: OutboundFailure, keyed: { key: string, message: string }): ShadeError {
  const error = new ShadeError('UNAVAILABLE', keyed.message, undefined, { key: keyed.key, params: { host: open.target } })
  Object.defineProperty(error, 'cause', { value: open, enumerable: false })
  return error
}
