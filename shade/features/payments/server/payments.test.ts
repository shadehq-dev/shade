// Every feature's plugin slot, as the API loads them (decision 0004).
import * as tables from '../../../exports/tables'
import '../../../exports/plugin-slots'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { loadPlugins } from '../../../platform/plugins/loader'
import { setPluginSwitch } from '../../../platform/plugins/switch'
import { createVault } from '../../../platform/vault'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { pluginActor } from '../../../platform/actor'
import { createLocalStorage } from '../../media/server/storage'
import type { Payment, PaymentStatus } from '../shared/payments'
import { clearPaymentHandlers, createCheckout, deliverMissedPaymentStatuses, getPaymentById, getPaymentSettings, handlePaymentWebhook, isPaymentsConfigured, listPayments, refundPayment, registerPaymentHandler, updatePaymentSettings } from './payments'
import type { PaymentProvider } from './providers/types'

/** A provider in memory: payments are created open; tests set their status and amount at "the provider". */
function fakeProvider() {
  const remote = new Map<string, { status: PaymentStatus, amountCents: number, currency: string, refundedCents?: number }>()
  const created: Parameters<PaymentProvider['createPayment']>[0][] = []
  const refunds: { id: string, amountCents: number }[] = []
  const provider: PaymentProvider = {
    name: 'mollie',
    mode: 'test',
    async createPayment(input) {
      created.push(input)
      const id = `tr_${created.length}aaaa`
      remote.set(id, { status: 'open', amountCents: input.amountCents, currency: 'EUR' })
      return { providerPaymentId: id, checkoutUrl: `https://mollie.test/checkout/${id}` }
    },
    async getPayment(id) {
      return remote.get(id)!
    },
    async refund(id, amountCents) {
      // Takes a moment, like a real call, so refunds started together really overlap.
      await new Promise(resolve => setTimeout(resolve, 20))
      refunds.push({ id, amountCents })
      return { providerRefundId: `re_${refunds.length}` }
    },
    parseWebhook: ({ rawBody }) => {
      const id = new URLSearchParams(rawBody).get('id')
      return id ? { providerPaymentId: id } : null
    }
  }
  return { provider, remote, created, refunds }
}

describe.skipIf(!TEST_DATABASE_URL)('payments', () => {
  let test: TestDatabase
  let fake: ReturnType<typeof fakeProvider>

  beforeEach(async () => {
    test = await createTestDatabase()
    fake = fakeProvider()
    setPluginSwitch(['shop'], ['shop'])
  })
  afterEach(async () => {
    clearPaymentHandlers()
    setPluginSwitch([], [])
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' | null = 'admin', provider: PaymentProvider | undefined = fake.provider): ServiceContext => ({
    db: test.db,
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'CLI' } : null,
    via: 'api',
    storage: createLocalStorage({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault: createVault('a-secret-that-is-long-enough-for-tests', 'shade:plugin-settings'),
    publicUrl: 'https://admin.example.org',
    ...(provider ? { payments: provider } : {})
  })

  const checkout = (key = 'checkout-1', amountCents = 2550) => createCheckout(context(null), {
    source: 'shop', reference: 'order-1', amountCents, description: 'Bestelling 1001', redirectUrl: 'https://example.org/bedankt', locale: 'nl', idempotencyKey: key
  })
  const webhook = (id: string) => handlePaymentWebhook(context(null), { rawBody: `id=${id}`, headers: {} })

  it('stores the Mollie key sealed and knows test from live', async () => {
    expect(await isPaymentsConfigured(test.db)).toBe(false)
    await expect(updatePaymentSettings(context('editor'), { provider: 'mollie' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: 'sk_nope' })).rejects.toMatchObject({ code: 'VALIDATION' })

    const view = await updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    expect(view).toEqual({ settings: { provider: 'mollie' }, secrets: { mollieApiKey: true }, mode: 'test', configured: true, needKey: 0 })
    expect(JSON.stringify(await test.db.select().from(tables.serviceSettings))).not.toContain('test_aaaa')
    // Saving without a key keeps it.
    expect((await updatePaymentSettings(context(), { provider: 'mollie' })).mode).toBe('test')
    expect((await getPaymentSettings(context())).configured).toBe(true)
  })

  it('keeps the key while a plugin that takes payments is on (decision 0010; architecture review, bug 5)', async () => {
    await loadPlugins([{ name: 'shop', version: '1.0.0', description: 'Takes payments', services: ['payments'] }], { db: test.db, migrate: false, pluginsDir: '.' })
    try {
      await updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
      await expect(updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: null }))
        .rejects.toMatchObject({ code: 'CONFLICT', message: 'Payments are still needed by a plugin that takes payments: switch it off first' })
      expect((await getPaymentSettings(context())).configured).toBe(true)
      setPluginSwitch(['shop'], [])
      expect((await updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: null })).configured).toBe(false)
    } finally {
      await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    }
  })

  it('starts a checkout once per idempotency key, with the webhook address', async () => {
    const first = await checkout()
    expect(first.checkoutUrl).toBe('https://mollie.test/checkout/tr_1aaaa')
    expect(fake.created[0]).toMatchObject({ amountCents: 2550, webhookUrl: 'https://admin.example.org/api/v1/visitor/payments/webhook', locale: 'nl', idempotencyKey: 'shop:checkout-1' })
    expect(await checkout()).toEqual(first)
    expect(fake.created).toHaveLength(1)

    const payments = await listPayments(context(), {})
    expect(payments.items).toMatchObject([{ source: 'shop', reference: 'order-1', amountCents: 2550, status: 'open', mode: 'test' }])
    await expect(listPayments(context('editor'), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('follows the provider on webhooks and tells the plugin each change once, as the plugin itself', async () => {
    const heard: Payment[] = []
    const actors: unknown[] = []
    registerPaymentHandler('shop', async (ctx, payment) => {
      heard.push(payment)
      actors.push({ actor: ctx.actor, plugin: ctx.plugin })
    })
    await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    await webhook('tr_1aaaa')
    expect(heard.map(payment => payment.status)).toEqual(['paid'])
    expect(heard[0]!.paidAt).not.toBeNull()
    // Nobody signed in started it (decision 0008): the plugin acts as itself, with only what its `uses` lists.
    expect(actors).toEqual([{ actor: pluginActor('shop'), plugin: 'shop' }])

    // Unknown payments are ignored; a request without one is refused.
    await webhook('tr_unknown')
    await expect(handlePaymentWebhook(context(null), { rawBody: 'nothing', headers: {} })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('passes on a status that came in while the plugin was off as the plugin itself, not as the admin who switched it on', async () => {
    const heard: string[] = []
    const actors: unknown[] = []
    registerPaymentHandler('shop', async (ctx, payment) => {
      heard.push(payment.status)
      actors.push({ actor: ctx.actor, plugin: ctx.plugin })
    })
    await checkout()
    setPluginSwitch(['shop'], [])
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    expect(heard).toEqual([])

    setPluginSwitch(['shop'], ['shop'])
    const adminCtx: ServiceContext = { ...context(), actor: { id: '11111111-1111-4111-8111-111111111111', role: 'admin', name: 'Ann' } }
    expect(await deliverMissedPaymentStatuses(adminCtx, 'shop')).toBe(1)
    expect(heard).toEqual(['paid'])
    // The status is no admin's doing (decision 0008): the handler acts with the plugin's own actor and its uses.
    expect(actors).toEqual([{ actor: pluginActor('shop'), plugin: 'shop' }])
    // Delivered once: the next switch-on has nothing left to pass on.
    expect(await deliverMissedPaymentStatuses(adminCtx, 'shop')).toBe(0)
    expect(heard).toEqual(['paid'])
  })

  it('retries a failed plugin handler on the next webhook', async () => {
    let fail = true
    const heard: string[] = []
    registerPaymentHandler('shop', async (_ctx, payment) => {
      if (fail) throw new Error('database away')
      heard.push(payment.status)
    })
    await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await expect(webhook('tr_1aaaa')).rejects.toThrow('database away')
    fail = false
    await webhook('tr_1aaaa')
    expect(heard).toEqual(['paid'])
  })

  it('counts a payment of the wrong amount as failed', async () => {
    const heard: string[] = []
    registerPaymentHandler('shop', async (_ctx, payment) => void heard.push(payment.status))
    await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 1, currency: 'EUR' })
    await webhook('tr_1aaaa')
    expect(heard).toEqual(['failed'])
  })

  it('refunds at most what was paid', async () => {
    const { paymentId } = await checkout()
    await expect(refundPayment(context(), paymentId, { amountCents: 100 })).rejects.toMatchObject({ code: 'CONFLICT' })
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    expect((await refundPayment(context(), paymentId, { amountCents: 2000 })).refundedCents).toBe(2000)
    await expect(refundPayment(context(), paymentId, { amountCents: 600 })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(fake.refunds).toEqual([{ id: 'tr_1aaaa', amountCents: 2000 }])
  })

  it('records refunds made at the same moment, and refuses what is no longer left', async () => {
    const { paymentId } = await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    // Two partial refunds at once both reach Mollie, and both are recorded.
    await Promise.all([
      refundPayment(context(), paymentId, { amountCents: 1000 }),
      refundPayment(context(), paymentId, { amountCents: 500 })
    ])
    expect((await getPaymentById(context(), paymentId)).refundedCents).toBe(1500)
    // Two that together exceed what is left: the second is refused before it reaches Mollie.
    const results = await Promise.allSettled([
      refundPayment(context(), paymentId, { amountCents: 1000 }),
      refundPayment(context(), paymentId, { amountCents: 1000 })
    ])
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(fake.refunds).toHaveLength(3)
    expect((await getPaymentById(context(), paymentId)).refundedCents).toBe(2500)
  })

  it('keeps a refund Mollie made even when recording it failed, and never refunds it twice', async () => {
    const { paymentId } = await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    // Mollie refunded 1000, but the database update after it was lost.
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR', refundedCents: 1000 })
    await expect(refundPayment(context(), paymentId, { amountCents: 2000 })).rejects.toMatchObject({ code: 'CONFLICT', message: 'At most 1550 cents can still be refunded' })
    expect((await getPaymentById(context(), paymentId)).refundedCents).toBe(1000)
    // The webhook catches up too.
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR', refundedCents: 1500 })
    await webhook('tr_1aaaa')
    expect((await getPaymentById(context(), paymentId)).refundedCents).toBe(1500)
  })

  it('gives two checkouts with the same key at the same moment one payment', async () => {
    const [first, second] = await Promise.all([checkout('checkout-race'), checkout('checkout-race')])
    expect(first.paymentId).toBe(second.paymentId)
    expect((await listPayments(context(), {})).total).toBe(1)
  })

  it('counts the payments that still need the stored key (decision 3)', async () => {
    await updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    const open = await checkout('need-key-1')
    const paid = await checkout('need-key-2')
    fake.remote.set('tr_2aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_2aaaa')
    expect((await getPaymentSettings(context())).needKey).toBe(2)
    // Fully refunded: nothing left to do with it at Mollie.
    await refundPayment(context(), paid.paymentId, { amountCents: 2550 })
    fake.remote.set('tr_1aaaa', { status: 'expired', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    expect(open.paymentId).toBeTruthy()
    expect((await getPaymentSettings(context())).needKey).toBe(0)
  })

  it('refuses checkouts until payments are set up', async () => {
    await expect(createCheckout({ ...context(null), payments: undefined }, {
      source: 'shop', reference: 'o', amountCents: 100, description: 'x', redirectUrl: 'https://example.org/', idempotencyKey: 'abcdefgh'
    })).rejects.toMatchObject({ code: 'CONFLICT' })
  })
})
