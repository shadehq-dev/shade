import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { generateWebhookSecret, signWebhook, webhookHeaders } from '../../../../features/webhooks/server/signing.ts'

/*
 * Signing outgoing webhooks with the Standard Webhooks spec: the spec's own example, a
 * secret's shape, and the headers of one try.
 */

describe('signing webhooks (Standard Webhooks)', () => {
  it('signs as the spec\'s example does', () => {
    // The example in the Standard Webhooks specification.
    const signature = signWebhook('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'msg_p5jXN8AQM9LWM0D4loKWxJek', 1614265330, '{"test": 2432232314}')
    expect(signature).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=')
  })

  it('makes a new secret of 32 random bytes each time', () => {
    const one = generateWebhookSecret()
    expect(one).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
    expect(Buffer.from(one.slice(6), 'base64')).toHaveLength(32)
    expect(generateWebhookSecret()).not.toBe(one)
  })

  it('gives each try its id, its own timestamp and the signature of both with the body', () => {
    const secret = generateWebhookSecret()
    const body = JSON.stringify({ type: 'lead-probe.lead.received', data: { id: 'o1' } })
    const headers = webhookHeaders(secret, 'd1', body, 1_700_000_000_500)
    expect(headers).toEqual({ 'content-type': 'application/json', 'webhook-id': 'd1', 'webhook-timestamp': '1700000000', 'webhook-signature': expect.stringMatching(/^v1,/) })
    const expected = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`d1.1700000000.${body}`).digest('base64')
    expect(headers['webhook-signature']).toBe(`v1,${expected}`)
    // A later try is signed for its own time.
    expect(webhookHeaders(secret, 'd1', body, 1_700_000_060_000)['webhook-signature']).not.toBe(headers['webhook-signature'])
  })
})
