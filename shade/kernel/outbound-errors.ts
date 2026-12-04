/*
 * What a call out can end in besides an answer (`kernel/outbound.ts`, decision 0011 point 13): a refusal by the rules,
 * or a failure of a call that was allowed, a breaker's `open` among them (`kernel/breaker.ts`, decision 0018 point 13). Apart
 * from `outbound.ts` so the breaker can throw them without importing the connection code.
 */

export const OUTBOUND_TIMEOUT_MS = 10_000
export const OUTBOUND_MAX_BYTES = 5 * 1024 * 1024
export const OUTBOUND_MAX_REDIRECTS = 5
/** The most calls a module makes to one host in a minute, unless it or an admin says fewer (`kernel/outbound-limit.ts`). */
export const OUTBOUND_LIMIT_DEFAULT = 120

/**
 * Why a call was refused: not an address (`address`), a scheme or port the policy doesn't allow, a host it doesn't
 * allow, an address inside the server's own network (`internal`), or too many redirects (`redirects`).
 */
export type OutboundRefusalReason = 'address' | 'scheme' | 'port' | 'host' | 'internal' | 'redirects'

/** A call the rules refuse. `target` is the scheme and host only: a path or query can hold a secret token. */
export class OutboundRefusal extends Error {
  override name = 'OutboundRefusal'
  readonly reason: OutboundRefusalReason
  readonly target: string
  constructor(reason: OutboundRefusalReason, target: string) {
    super(`Refused ${target} (${reason})`)
    this.reason = reason
    this.target = target
  }
}

/**
 * Why a call that was allowed did not give an answer: too slow, too large, a host not found, no connection, or not
 * made at all because the host's breaker is open after repeated failures (`open`, decision 0018 point 13; `retryAt` says when
 * SHADE calls it again), or refused at once because the module is over its limit for the host (`throttled`, decision 0011
 * point 13; `retryAt` says when the window ends).
 */
export type OutboundFailureReason = 'timeout' | 'size' | 'unresolved' | 'connection' | 'open' | 'throttled'

const FAILURE_WORDS: Record<OutboundFailureReason, (target: string) => string> = {
  timeout: target => `The request to ${target} took longer than ${OUTBOUND_TIMEOUT_MS / 1000} seconds`,
  size: target => `The answer from ${target} is larger than ${OUTBOUND_MAX_BYTES / (1024 * 1024)} MB`,
  unresolved: target => `The host of ${target} was not found`,
  connection: target => `${target} could not be reached`,
  open: target => `SHADE stopped calling ${target} after repeated failures`,
  throttled: target => `The plugin made too many calls to ${target}`
}

/** A call that was allowed but failed (not a refusal: nothing is counted against the module). */
export class OutboundFailure extends Error {
  override name = 'OutboundFailure'
  readonly reason: OutboundFailureReason
  readonly target: string
  /** For `open` and `throttled`: when SHADE calls the host again (milliseconds since the epoch). */
  readonly retryAt: number | null
  constructor(reason: OutboundFailureReason, target: string, message = FAILURE_WORDS[reason](target), retryAt: number | null = null) {
    super(message)
    this.reason = reason
    this.target = target
    this.retryAt = retryAt
  }
}

/** The scheme and host of an address, for messages: never its path or query. */
export const targetOf = (url: URL) => `${url.protocol}//${url.host}`

/** The host an address points to, for a span (decision 0018 point 11.3): never its path, query or credentials; `invalid` for what isn't an address. */
export function hostOf(input: string | URL): string {
  try {
    return new URL(String(input)).hostname
  } catch {
    return 'invalid'
  }
}
