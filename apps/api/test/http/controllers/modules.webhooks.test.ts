import { createHmac } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/testing'
import { SYSTEM_ACTOR_ID, updateModuleSettings } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadDevModules, loadModules, type LoadedModules } from '@shadestack/core/installed'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'
import { createApp } from '../../../src/bootstrap/app.ts'
import { baseContext } from '../../../src/http/context.ts'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { testRuntimeOn } from '../../testing/app.ts'

/*
 * Incoming webhooks on modules' routes (decision 0002 point 9.9, batch C1), end to end on the real app: core's
 * webhook-probe fixture, written against the public module SDK, receiving Stripe's `t=,v1=` and Standard Webhooks'
 * signed deliveries with its sealed secret settings, the previous secret while it rotates, and each delivery once.
 */

const fixtures = fileURLToPath(new URL('../../../../../shade/test/testing/fixtures/modules', import.meta.url))

const STRIPE = 'whsec_stripe_probe_current'
const STRIPE_BEFORE = 'whsec_stripe_probe_previous'
const STANDARD = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'
const STANDARD_BEFORE = 'whsec_bmV3IHNlY3JldCBvZiB0aGUgcHJvdmlkZXI='

/** Stripe's signature header for `body`, signed at `now` with `secret`. */
function stripeHeaders(secret: string, body: string, now = Date.now()): Record<string, string> {
  const t = Math.floor(now / 1000)
  return { 'stripe-signature': `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}` }
}

/** Standard Webhooks' headers for one delivery, signed at `now` with `secret`. */
function standardHeaders(secret: string, id: string, body: string, now = Date.now()): Record<string, string> {
  const t = Math.floor(now / 1000)
  const signature = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${id}.${t}.${body}`).digest('base64')
  return { 'webhook-id': id, 'webhook-timestamp': String(t), 'webhook-signature': `v1,${signature}` }
}

describe('incoming webhooks on a plugin\'s routes (decision 0002 point 9.9)', () => {
  let test: TestDatabase
  let loaded: LoadedModules
  let redis: RedisPorts
  let runtime: Runtime

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevModules([`${fixtures}/webhook-probe`])
    loaded = await loadModules([probe!.plugin], { db: test.db, owner: test.owner, migrate: true, modulesDir: fixtures })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    vi.useRealTimers()
    redis = memoryRedis()
    runtime = testRuntimeOn(test.db, { redis, plugins: loaded })
    await test.owner.delete(tables.idempotencyKeys)
    await test.owner.delete(tables.auditLog)
    await test.owner.delete(tables.moduleKvData)
    await setSecrets({ stripeSecret: STRIPE, stripePreviousSecret: '', standardSecret: STANDARD, standardPreviousSecret: '' })
  })

  /** Sets the probe's signing secrets as an admin does: sealed in the vault. */
  async function setSecrets(values: Record<string, string>) {
    await updateModuleSettings({ ...baseContext(runtime, 'admin'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' } }, 'webhook-probe', { values })
  }

  const post = (path: string, body: string, headers: Record<string, string>) =>
    createApp(runtime).request(`/api/v1/account/webhook-probe${path}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers } })
  const received = async () => (await createApp(runtime).request('/api/v1/account/webhook-probe/received', { headers: { 'x-forwarded-for': '203.0.113.9' } })).json()
  const refusals = async () => (await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'protection.webhook-refused').map(entry => [entry.targetId, entry.meta])

  it('keeps the signing secrets sealed in the vault, never as they were typed', async () => {
    const [row] = await test.owner.select().from(tables.plugins)
    expect(JSON.stringify(row?.secrets)).not.toContain(STRIPE)
    expect(JSON.stringify(row?.secrets)).toMatch(/v2\./)
  })

  it('takes a Stripe event signed with the secret, once, however often Stripe delivers it', async () => {
    const body = '{"id":"evt_1","type":"payment_intent.succeeded"}'
    const first = await post('/stripe', body, stripeHeaders(STRIPE, body))
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ handled: 1, type: 'payment_intent.succeeded' })
    // Stripe retries the same event, signed anew: the first answer, the handler not run again.
    const retry = await post('/stripe', body, stripeHeaders(STRIPE, body, Date.now() + 1000))
    expect(retry.headers.get('idempotent-replayed')).toBe('true')
    expect(await retry.json()).toEqual({ handled: 1, type: 'payment_intent.succeeded' })
    expect(await received()).toEqual({ stripe: 1, standard: 0 })
  })

  it('refuses forged, changed, stale and unsigned Stripe calls with 401, audited once a minute with why', async () => {
    const body = '{"id":"evt_2","type":"charge.refunded"}'
    expect((await post('/stripe', body, stripeHeaders('whsec_someone_else', body))).status).toBe(401)
    expect((await post('/stripe', body.replace('refunded', 'captured'), stripeHeaders(STRIPE, body))).status).toBe(401)
    expect((await post('/stripe', body, stripeHeaders(STRIPE, body, Date.now() - 10 * 60_000))).status).toBe(401)
    const unsigned = await post('/stripe', body, {})
    expect(unsigned.status).toBe(401)
    expect(await unsigned.json()).toMatchObject({ error: { code: 'UNAUTHORIZED', message: 'Invalid signature' } })
    expect(await received()).toEqual({ stripe: 0, standard: 0 })
    expect(await refusals()).toEqual([['webhook-probe:POST /stripe', { reason: 'bad-signature' }]])
  })

  it('takes Standard Webhooks deliveries once each, and refuses one replayed after the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const body = '{"type":"booking.created"}'
    const headers = standardHeaders(STANDARD, 'msg_1', body)
    expect(await (await post('/standard', body, headers)).json()).toEqual({ handled: 1, type: 'booking.created' })
    expect((await post('/standard', body, headers)).headers.get('idempotent-replayed')).toBe('true')
    expect(await (await post('/standard', body, standardHeaders(STANDARD, 'msg_2', body))).json()).toEqual({ handled: 2, type: 'booking.created' })
    // The captured request sent again after six minutes: stale.
    vi.setSystemTime(Date.now() + 6 * 60_000)
    expect((await post('/standard', body, headers)).status).toBe(401)
    // Another delivery id on the captured signature: refused, the id is signed.
    expect((await post('/standard', body, { ...headers, 'webhook-id': 'msg_3' })).status).toBe(401)
    expect(await received()).toEqual({ stripe: 0, standard: 2 })
  })

  it('takes the previous secret while the provider rotates, and only while it is set', async () => {
    const body = '{"id":"evt_3","type":"invoice.paid"}'
    expect((await post('/stripe', body, stripeHeaders(STRIPE_BEFORE, body))).status).toBe(401)
    await setSecrets({ stripeSecret: STRIPE, stripePreviousSecret: STRIPE_BEFORE, standardPreviousSecret: STANDARD_BEFORE })
    expect((await post('/stripe', body, stripeHeaders(STRIPE_BEFORE, body))).status).toBe(200)
    const event = '{"type":"rotated"}'
    expect((await post('/standard', event, standardHeaders(STANDARD_BEFORE, 'msg_9', event))).status).toBe(200)
    // The rotation done: the previous secret cleared, its signatures refused again.
    await setSecrets({ stripePreviousSecret: '' })
    expect((await post('/stripe', '{"id":"evt_4"}', stripeHeaders(STRIPE_BEFORE, '{"id":"evt_4"}'))).status).toBe(401)
  })

  it('refuses every call while no secret is set', async () => {
    await setSecrets({ stripeSecret: '' })
    const body = '{"id":"evt_5"}'
    expect((await post('/stripe', body, stripeHeaders('', body))).status).toBe(401)
    expect(await refusals()).toEqual([['webhook-probe:POST /stripe', { reason: 'no-secret' }]])
  })
})
