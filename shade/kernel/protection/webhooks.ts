import { createHmac, timingSafeEqual } from 'node:crypto'

/*
 * Incoming webhook verification (decision 0002 point 9.9, batch C1). A provider's server calls a route of SHADE's;
 * before anything parses the body, the call is checked in this order:
 * 1. the timestamp, against a replay window of five minutes either way (`WEBHOOK_TOLERANCE_MS`), for the schemes that
 *    sign one, so a captured request cannot be sent again later;
 * 2. the signature over the raw body as it arrived (never re-serialised JSON), with each of up to two secrets (the
 *    current one and the previous one, while a provider rotates), compared in constant time;
 * 3. the delivery's id is handed back, so the caller can refuse a second delivery of the same message (the API keeps
 *    the ids as idempotency keys: apps/api/src/http/middleware/protection.ts).
 * A provider that signs nothing (Mollie) is verified by fetching back: the body only names a resource, and its state
 * is read from the provider's own API with SHADE's credentials (`verifyByFetchingBack`).
 */

/** How far a signed timestamp may be from now, either way: Stripe's and the Standard Webhooks libraries' default. */
export const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000

/**
 * How a webhook is signed:
 * - `hmac`: HMAC-SHA256 of the raw body in `header` (hex, `sha256=`-prefixed hex or base64), no timestamp; the
 *   delivery id, if the provider sends one, in `deliveryIdHeader` (GitHub's `X-GitHub-Delivery`);
 * - `stripe`: `Stripe-Signature: t=<seconds>,v1=<hex>[,v1=<hex>…]`, the HMAC-SHA256 of `<t>.<body>` with the secret
 *   as text; the delivery id is the event's `id` in the body;
 * - `standard` (standardwebhooks.com): `webhook-id`, `webhook-timestamp` (seconds) and `webhook-signature`
 *   (`v1,<base64>`, space-separated), the HMAC-SHA256 of `<id>.<timestamp>.<body>` with the secret's bytes
 *   (`whsec_` and base64); the delivery id is `webhook-id`.
 */
export type WebhookScheme
  = | { scheme: 'hmac', header: string, deliveryIdHeader?: string }
    | { scheme: 'stripe' }
    | { scheme: 'standard' }

export const WEBHOOK_SCHEMES = ['hmac', 'stripe', 'standard'] as const

export interface WebhookRequest {
  /** The body exactly as it arrived. */
  rawBody: string
  /** Header names in lower case. */
  headers: Readonly<Record<string, string | undefined>>
}

/** Why a call was refused; never told to the caller, only audited. */
export type WebhookRefusal = 'no-secret' | 'no-signature' | 'stale' | 'bad-signature' | 'bad-delivery-id'

export type WebhookVerdict
  = | { ok: true, deliveryId: string | null }
    | { ok: false, reason: WebhookRefusal }

/** A delivery id kept as an idempotency key: printable ASCII, no spaces, at most 128 characters. */
const DELIVERY_ID = /^[\x21-\x7e]{1,128}$/

/**
 * Verifies one incoming webhook (see the top of this file for the order). `secrets` are the current secret and,
 * while a provider rotates, the previous one; empty ones are skipped, and with none every call is refused.
 */
export function verifyWebhook(scheme: WebhookScheme, secrets: readonly (string | undefined)[], request: WebhookRequest, now = Date.now()): WebhookVerdict {
  const keys = secrets.filter((secret): secret is string => typeof secret === 'string' && secret.length > 0).slice(0, 2)
  if (!keys.length) return { ok: false, reason: 'no-secret' }
  const header = (name: string) => request.headers[name.toLowerCase()]?.trim() ?? ''
  if (scheme.scheme === 'hmac') {
    const given = signatureBytes(header(scheme.header).replace(/^sha256=/i, ''))
    if (!given.length) return { ok: false, reason: 'no-signature' }
    if (!anyMatches(keys.map(key => hmac(key, request.rawBody)), [given])) return { ok: false, reason: 'bad-signature' }
    return delivered(scheme.deliveryIdHeader ? header(scheme.deliveryIdHeader) || null : null)
  }
  if (scheme.scheme === 'stripe') {
    const parts = header('stripe-signature').split(',').map(part => part.trim().split('='))
    const timestamp = parts.find(([name]) => name === 't')?.[1]
    const signatures = parts.filter(([name, value]) => name === 'v1' && value && /^[0-9a-f]+$/i.test(value)).map(([, value]) => Buffer.from(value!, 'hex'))
    if (!timestamp || !signatures.length) return { ok: false, reason: 'no-signature' }
    if (!fresh(timestamp, now)) return { ok: false, reason: 'stale' }
    if (!anyMatches(keys.map(key => hmac(key, `${timestamp}.${request.rawBody}`)), signatures)) return { ok: false, reason: 'bad-signature' }
    return delivered(stripeEventId(request.rawBody))
  }
  const id = header('webhook-id')
  const timestamp = header('webhook-timestamp')
  const signatures = header('webhook-signature').split(' ')
    .map(part => part.split(','))
    .filter(([version, value]) => version === 'v1' && value)
    .map(([, value]) => Buffer.from(value!, 'base64'))
  if (!id || !timestamp || !signatures.length) return { ok: false, reason: 'no-signature' }
  if (!fresh(timestamp, now)) return { ok: false, reason: 'stale' }
  if (!anyMatches(keys.map(key => hmac(standardKey(key), `${id}.${timestamp}.${request.rawBody}`)), signatures)) return { ok: false, reason: 'bad-signature' }
  return delivered(id)
}

/** A timestamp in whole seconds within the window, either way. */
function fresh(seconds: string, now: number): boolean {
  if (!/^\d{1,12}$/.test(seconds)) return false
  return Math.abs(now - Number(seconds) * 1000) <= WEBHOOK_TOLERANCE_MS
}

function delivered(deliveryId: string | null): WebhookVerdict {
  if (deliveryId !== null && !DELIVERY_ID.test(deliveryId)) return { ok: false, reason: 'bad-delivery-id' }
  return { ok: true, deliveryId }
}

const hmac = (key: string | Buffer, content: string): Buffer => createHmac('sha256', key).update(content, 'utf8').digest()

/** A Standard Webhooks secret's key: the bytes after `whsec_`, in base64. */
const standardKey = (secret: string): Buffer => Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64')

/** Hex when it is hex of a SHA-256's length, otherwise base64; nothing for an empty value. */
function signatureBytes(value: string): Buffer {
  if (!value) return Buffer.alloc(0)
  return /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64')
}

/** Whether any given signature is any expected one, each compared in constant time; every pair is compared. */
function anyMatches(expected: readonly Buffer[], given: readonly Buffer[]): boolean {
  let matched = false
  for (const want of expected) {
    for (const have of given) {
      if (have.length === want.length && timingSafeEqual(have, want)) matched = true
    }
  }
  return matched
}

/** The event's `id` in a Stripe body (the same on every retry), or null. Read only after the signature holds. */
function stripeEventId(rawBody: string): string | null {
  try {
    const body: unknown = JSON.parse(rawBody)
    return typeof body === 'object' && body !== null && 'id' in body && typeof body.id === 'string' ? body.id : null
  } catch {
    return null
  }
}

export interface FetchBackOptions<T> {
  /** The body's field naming the resource: a form field (`id=tr_…`) or a JSON object's top-level key. */
  field: string
  /** What the id must look like, whole: the provider's own pattern, so nothing else is ever sent to its API. */
  pattern: RegExp
  /** Reads the resource from the provider's API with SHADE's own credentials; null when SHADE does not know it. */
  fetch: (id: string) => Promise<T | null>
}

export type FetchBackVerdict<T>
  = | { ok: true, id: string, resource: T }
  /** `no-id`: the body names no resource of the expected shape; `unknown`: SHADE does not know that resource. */
    | { ok: false, reason: 'no-id' | 'unknown' }

/**
 * Verifies a webhook from a provider that signs nothing (Mollie) by fetching back: the body is trusted for nothing but
 * an id of the provider's own shape, and the resource's state is what the provider's API answers, never what the
 * request says. A forged call can only make SHADE ask about a resource, and the answer is the provider's.
 */
export async function verifyByFetchingBack<T>(rawBody: string, options: FetchBackOptions<T>): Promise<FetchBackVerdict<T>> {
  const id = fieldOf(rawBody, options.field)
  const match = id === null ? null : options.pattern.exec(id)
  if (id === null || id.length > 128 || match?.index !== 0 || match[0] !== id) return { ok: false, reason: 'no-id' }
  const resource = await options.fetch(id)
  return resource === null ? { ok: false, reason: 'unknown' } : { ok: true, id, resource }
}

function fieldOf(rawBody: string, field: string): string | null {
  const body = rawBody.trim()
  if (!body.startsWith('{')) return new URLSearchParams(body).get(field)
  try {
    const parsed: unknown = JSON.parse(body)
    const value = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>)[field] : undefined
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}
