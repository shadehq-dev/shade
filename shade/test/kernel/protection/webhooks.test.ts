import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { verifyByFetchingBack, verifyWebhook, WEBHOOK_TOLERANCE_MS, type WebhookRequest } from '../../../kernel/protection/webhooks.ts'
import { webhookHeaders } from '../../../features/webhooks/server/signing.ts'

/*
 * Incoming webhook verification (decision 0049 point 9.9, batch C1): plain HMAC, Stripe's `t=,v1=` and Standard
 * Webhooks, each with two secrets for rotation and (where signed) a replay window; and verifying by fetching back.
 */

const NOW = 1_700_000_000_000
const seconds = (ms: number) => Math.floor(ms / 1000)

function stripeRequest(secret: string, body: string, at = NOW, extra = ''): WebhookRequest {
  const t = seconds(at)
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
  return { rawBody: body, headers: { 'stripe-signature': `t=${t},v1=${v1}${extra}` } }
}

describe('verifyWebhook: plain HMAC', () => {
  const scheme = { scheme: 'hmac', header: 'X-Signature', deliveryIdHeader: 'X-Delivery' } as const
  const body = '{"id":"tr_123"}'
  const hex = createHmac('sha256', 'secret').update(body).digest('hex')
  const base64 = createHmac('sha256', 'secret').update(body).digest('base64')

  it('accepts hex, prefixed hex and base64 signatures of the raw body, and hands back the delivery id', () => {
    for (const signature of [hex, `sha256=${hex}`, base64]) {
      expect(verifyWebhook(scheme, ['secret'], { rawBody: body, headers: { 'x-signature': signature, 'x-delivery': 'd-1' } })).toEqual({ ok: true, deliveryId: 'd-1' })
    }
    expect(verifyWebhook({ scheme: 'hmac', header: 'x-signature' }, ['secret'], { rawBody: body, headers: { 'x-signature': hex } })).toEqual({ ok: true, deliveryId: null })
  })

  it('refuses other bodies, other secrets, garbage, no signature and empty secrets', () => {
    expect(verifyWebhook(scheme, ['secret'], { rawBody: `${body} `, headers: { 'x-signature': hex } })).toEqual({ ok: false, reason: 'bad-signature' })
    expect(verifyWebhook(scheme, ['other'], { rawBody: body, headers: { 'x-signature': hex } })).toEqual({ ok: false, reason: 'bad-signature' })
    expect(verifyWebhook(scheme, ['secret'], { rawBody: body, headers: { 'x-signature': 'nope' } })).toEqual({ ok: false, reason: 'bad-signature' })
    expect(verifyWebhook(scheme, ['secret'], { rawBody: body, headers: {} })).toEqual({ ok: false, reason: 'no-signature' })
    expect(verifyWebhook(scheme, ['', undefined], { rawBody: body, headers: { 'x-signature': createHmac('sha256', '').update(body).digest('hex') } })).toEqual({ ok: false, reason: 'no-secret' })
  })

  it('refuses a delivery id that cannot be kept as a key', () => {
    expect(verifyWebhook(scheme, ['secret'], { rawBody: body, headers: { 'x-signature': hex, 'x-delivery': 'has space' } })).toEqual({ ok: false, reason: 'bad-delivery-id' })
    expect(verifyWebhook(scheme, ['secret'], { rawBody: body, headers: { 'x-signature': hex, 'x-delivery': 'd'.repeat(129) } })).toEqual({ ok: false, reason: 'bad-delivery-id' })
  })
})

describe('verifyWebhook: Stripe', () => {
  const secret = 'whsec_stripe_test_secret'
  const body = '{"id":"evt_1","type":"payment_intent.succeeded"}'

  it('accepts `t=,v1=` signed with the secret as text over `<t>.<body>`, the event id as the delivery id', () => {
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], stripeRequest(secret, body), NOW)).toEqual({ ok: true, deliveryId: 'evt_1' })
    // Several v1 signatures (Stripe sends one per active secret) and a v0 it ignores.
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], stripeRequest(secret, body, NOW, ',v1=00ff,v0=abc'), NOW)).toEqual({ ok: true, deliveryId: 'evt_1' })
  })

  it('checks the timestamp before the signature: an old or future request is stale, whoever signed it', () => {
    const late = stripeRequest(secret, body, NOW - WEBHOOK_TOLERANCE_MS - 1000)
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], late, NOW)).toEqual({ ok: false, reason: 'stale' })
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], stripeRequest(secret, body, NOW + WEBHOOK_TOLERANCE_MS + 1000), NOW)).toEqual({ ok: false, reason: 'stale' })
    // Stale is said even with a wrong secret: no signature is computed for a request outside the window.
    expect(verifyWebhook({ scheme: 'stripe' }, ['other'], late, NOW)).toEqual({ ok: false, reason: 'stale' })
    // Just inside the window either way.
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], stripeRequest(secret, body, NOW - WEBHOOK_TOLERANCE_MS + 1000), NOW).ok).toBe(true)
  })

  it('refuses a timestamp changed after signing, a changed body, and a header without t or v1', () => {
    const signed = stripeRequest(secret, body)
    const moved = signed.headers['stripe-signature']!.replace(`t=${seconds(NOW)}`, `t=${seconds(NOW) + 1}`)
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], { ...signed, headers: { 'stripe-signature': moved } }, NOW)).toEqual({ ok: false, reason: 'bad-signature' })
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], { ...signed, rawBody: '{"id":"evt_1", "type":"payment_intent.succeeded"}' }, NOW)).toEqual({ ok: false, reason: 'bad-signature' })
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], { rawBody: body, headers: { 'stripe-signature': `t=${seconds(NOW)}` } }, NOW)).toEqual({ ok: false, reason: 'no-signature' })
    expect(verifyWebhook({ scheme: 'stripe' }, [secret], { rawBody: body, headers: { 'stripe-signature': 'v1=abcd' } }, NOW)).toEqual({ ok: false, reason: 'no-signature' })
  })

  it('accepts the previous secret while rotating, and never a third', () => {
    expect(verifyWebhook({ scheme: 'stripe' }, ['whsec_new', 'whsec_old'], stripeRequest('whsec_old', body), NOW).ok).toBe(true)
    expect(verifyWebhook({ scheme: 'stripe' }, ['whsec_new', 'whsec_old'], stripeRequest('whsec_new', body), NOW).ok).toBe(true)
    expect(verifyWebhook({ scheme: 'stripe' }, ['whsec_new', 'whsec_old', 'whsec_older'], stripeRequest('whsec_older', body), NOW)).toEqual({ ok: false, reason: 'bad-signature' })
  })
})

describe('verifyWebhook: Standard Webhooks', () => {
  it('accepts the specification\'s own example', () => {
    const request = {
      rawBody: '{"test": 2432232314}',
      headers: { 'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek', 'webhook-timestamp': '1614265330', 'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=' }
    }
    expect(verifyWebhook({ scheme: 'standard' }, ['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'], request, 1614265330_000)).toEqual({ ok: true, deliveryId: 'msg_p5jXN8AQM9LWM0D4loKWxJek' })
  })

  it('accepts what SHADE\'s own outgoing webhooks send, with several signatures in the header', () => {
    const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'
    const body = '{"type":"lead-probe.lead.received"}'
    const headers = webhookHeaders(secret, 'd1', body, NOW)
    expect(verifyWebhook({ scheme: 'standard' }, [secret], { rawBody: body, headers }, NOW)).toEqual({ ok: true, deliveryId: 'd1' })
    const several = { ...headers, 'webhook-signature': `v1a,ignored v1,AAAA ${headers['webhook-signature']}` }
    expect(verifyWebhook({ scheme: 'standard' }, [secret], { rawBody: body, headers: several }, NOW).ok).toBe(true)
  })

  it('refuses a replay outside the window before checking the signature, a forged id and a missing header', () => {
    const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'
    const body = '{"a":1}'
    const old = webhookHeaders(secret, 'd1', body, NOW - WEBHOOK_TOLERANCE_MS - 1000)
    expect(verifyWebhook({ scheme: 'standard' }, [secret], { rawBody: body, headers: old }, NOW)).toEqual({ ok: false, reason: 'stale' })
    const headers = webhookHeaders(secret, 'd1', body, NOW)
    // The id is signed: another delivery id cannot be put on a captured request to get past the dedupe.
    expect(verifyWebhook({ scheme: 'standard' }, [secret], { rawBody: body, headers: { ...headers, 'webhook-id': 'd2' } }, NOW)).toEqual({ ok: false, reason: 'bad-signature' })
    const { 'webhook-id': _id, ...withoutId } = headers
    expect(verifyWebhook({ scheme: 'standard' }, [secret], { rawBody: body, headers: withoutId }, NOW)).toEqual({ ok: false, reason: 'no-signature' })
    expect(verifyWebhook({ scheme: 'standard' }, [secret], { rawBody: body, headers: { ...headers, 'webhook-timestamp': 'soon' } }, NOW)).toEqual({ ok: false, reason: 'stale' })
  })

  it('accepts the previous secret while rotating', () => {
    const body = '{"a":1}'
    const headers = webhookHeaders('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'd1', body, NOW)
    expect(verifyWebhook({ scheme: 'standard' }, ['whsec_bmV3IHNlY3JldCBvZiB0aGUgcHJvdmlkZXI=', 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'], { rawBody: body, headers }, NOW).ok).toBe(true)
    expect(verifyWebhook({ scheme: 'standard' }, ['whsec_bmV3IHNlY3JldCBvZiB0aGUgcHJvdmlkZXI='], { rawBody: body, headers }, NOW)).toEqual({ ok: false, reason: 'bad-signature' })
  })
})

describe('verifyByFetchingBack', () => {
  const pattern = /tr_[A-Za-z0-9]{4,40}/

  it('trusts the body for an id of the provider\'s shape only, and the state the provider answers', async () => {
    const fetch = vi.fn(async (id: string) => ({ id, status: 'paid' }))
    expect(await verifyByFetchingBack('id=tr_abcd1234', { field: 'id', pattern, fetch })).toEqual({ ok: true, id: 'tr_abcd1234', resource: { id: 'tr_abcd1234', status: 'paid' } })
    expect(await verifyByFetchingBack('{"id":"tr_abcd1234","status":"failed"}', { field: 'id', pattern, fetch })).toEqual({ ok: true, id: 'tr_abcd1234', resource: { id: 'tr_abcd1234', status: 'paid' } })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('never asks the provider about an id of another shape, even one the pattern would find inside it', async () => {
    const fetch = vi.fn(async () => ({}))
    for (const body of ['', 'id=', 'id=re_abcd1234', 'id=tr_abcd1234/../refunds', 'id=xtr_abcd1234', 'other=tr_abcd1234', '{"id":5}', '{"id":', `id=tr_${'a'.repeat(200)}`]) {
      expect(await verifyByFetchingBack(body, { field: 'id', pattern, fetch })).toEqual({ ok: false, reason: 'no-id' })
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('says unknown when the provider or SHADE does not know the resource', async () => {
    expect(await verifyByFetchingBack('id=tr_abcd1234', { field: 'id', pattern, fetch: async () => null })).toEqual({ ok: false, reason: 'unknown' })
  })
})
