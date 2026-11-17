// Every feature's manifest part, as the API loads them (decision 0004).
import { OutboundFailure } from '../../../../kernel/outbound-errors.ts'
import * as tables from '../../../../exports/tables.ts'
import '../../../../exports/manifest-parts.ts'
// The capability check the API runs (a plugin without `payments` is refused), as the plugin manager registers it.
import '../../../../features/plugin-manager/server/capabilities.ts'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { loadPlugins } from '../../../../kernel/plugins/loader.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { readPluginsOnWith } from '../../../../features/providers/server/registry.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { pluginActor } from '../../../../kernel/actor.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import type { Payment, PaymentStatus } from '../../../../features/payments/shared/payments.ts'
import { cancelPayment, clearPaymentHandlers, createCheckout, deliverMissedPaymentStatuses, getPaymentById, getPaymentsByIds, getPaymentSettings, handlePaymentWebhook, isPaymentsConfigured, listPayments, refundPayment, registerPaymentHandler, updatePaymentSettings } from '../../../../features/payments/server/payments.ts'
import type { PaymentProvider } from '../../../../features/payments/server/providers/types.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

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
    webhookId: { field: 'id', pattern: /tr_[A-Za-z0-9]+/ }
  }
  return { provider, remote, created, refunds }
}

/** The shop takes payments, so does another plugin; the third has no payments capability. */
const PLUGINS = [
  { name: 'shop', version: '1.0.0', description: 'Takes payments', capabilities: { payments: {} } },
  { name: 'rentals', version: '1.0.0', description: 'Takes payments too', capabilities: { payments: {} } },
  { name: 'quiet', version: '1.0.0', description: 'Takes none' }
]

describe('payments', () => {
  let test: TestDatabase
  let fake: ReturnType<typeof fakeProvider>

  beforeEach(async () => {
    test = await createTestDatabase()
    fake = fakeProvider()
    await loadPlugins(PLUGINS, { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch(['shop', 'rentals', 'quiet'], ['shop', 'rentals', 'quiet'])
    // Which plugins are on comes from the switch in memory here, not the plugins table, even when the plugin manager
    // (which reads the table) is among this file's imports.
    readPluginsOnWith(null)
  })
  afterEach(async () => {
    clearPaymentHandlers()
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch([], [])
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' | null = 'admin', provider: PaymentProvider | undefined = fake.provider): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'CLI' } : null,
    via: 'api',
    files: createLocalFiles({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    vault: createVault('a-secret-that-is-long-enough-for-tests', 'shade:plugin-settings'),
    apiUrl: 'https://admin.example.org',
    ...(provider ? { payments: provider } : {})
  })
  /** The context SHADE gives a plugin's code: the shop's by default. */
  const plugin = (name = 'shop', provider: PaymentProvider | undefined = fake.provider) => asPlugin(context(null, provider), name)

  const checkout = (key = 'checkout-1', amountCents = 2550) => createCheckout(plugin(), {
    reference: 'order-1', amountCents, description: 'Bestelling 1001', redirectUrl: 'https://example.org/bedankt', locale: 'nl', idempotencyKey: key
  })
  const webhook = (id: string) => handlePaymentWebhook(context(null), { rawBody: `id=${id}` })

  it('stores the Mollie key sealed and knows test from live', async () => {
    expect(await isPaymentsConfigured(test.db)).toBe(false)
    await expect(updatePaymentSettings(context('editor'), { provider: 'mollie' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: 'sk_nope' })).rejects.toMatchObject({ code: 'VALIDATION' })

    const view = await updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    expect(view).toEqual({ settings: { provider: 'mollie' }, secrets: { mollieApiKey: true }, mode: 'test', configured: true, needKey: 0 })
    expect(JSON.stringify(await test.db.select().from(tables.providerSettings))).not.toContain('test_aaaa')
    // Saving without a key keeps it.
    expect((await updatePaymentSettings(context(), { provider: 'mollie' })).mode).toBe('test')
    expect((await getPaymentSettings(context())).configured).toBe(true)
  })

  it('keeps the key while a plugin that takes payments is on (decision 0010; architecture review, bug 5)', async () => {
    await updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    await expect(updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: null }))
      .rejects.toMatchObject({ code: 'CONFLICT', message: 'Payments are still needed by a plugin that takes payments: switch it off first' })
    expect((await getPaymentSettings(context())).configured).toBe(true)
    setPluginSwitch(['shop', 'rentals', 'quiet'], ['quiet'])
    expect((await updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: null })).configured).toBe(false)
  })

  it('starts a checkout once per idempotency key, with the webhook address', async () => {
    const first = await checkout()
    expect(first.checkoutUrl).toBe('https://mollie.test/checkout/tr_1aaaa')
    expect(fake.created[0]).toMatchObject({ amountCents: 2550, webhookUrl: 'https://admin.example.org/api/v1/user/payments/webhook', locale: 'nl', idempotencyKey: 'shop:checkout-1' })
    expect(await checkout()).toEqual(first)
    expect(fake.created).toHaveLength(1)

    const payments = await listPayments(context(), {})
    expect(payments.items).toMatchObject([{ source: 'shop', reference: 'order-1', amountCents: 2550, status: 'open', mode: 'test' }])
    await expect(listPayments(context('editor'), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('says payments are not available while Mollie\'s breaker is open, and starts the same payment once it is back (decision 0019 point 13)', async () => {
    const create = fake.provider.createPayment
    fake.provider.createPayment = async () => {
      throw new OutboundFailure('open', 'api.mollie.com', 'SHADE stopped calling api.mollie.com after repeated failures; it tries again at 14:32 UTC', Date.now() + 30_000)
    }
    await expect(checkout()).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'payments.errors.unavailable', params: { host: 'api.mollie.com' } })
    // Nothing reached Mollie: the payment is not failed.
    expect((await listPayments(context(), {})).items.map(item => item.status)).not.toContain('failed')
    fake.provider.createPayment = create
    expect((await checkout()).checkoutUrl).toMatch(/^https:\/\/mollie\.test\/checkout\//)
    expect(fake.created).toHaveLength(1)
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

    // A refund made at the provider (its dashboard): the plugin hears the payment again, once, with what it holds now.
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR', refundedCents: 1000 })
    await webhook('tr_1aaaa')
    await webhook('tr_1aaaa')
    expect(heard.map(payment => [payment.status, payment.refundedCents])).toEqual([['paid', 0], ['paid', 1000]])

    // Unknown payments are ignored; a request without one is refused.
    await webhook('tr_unknown')
    await expect(handlePaymentWebhook(context(null), { rawBody: 'nothing' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('keeps a paid payment paid when a late report says open, and still takes refunds over', async () => {
    await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    // An out-of-order report: the provider's answer is stale, or the status was read before the payment came in.
    fake.remote.set('tr_1aaaa', { status: 'open', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    expect((await test.db.select().from(tables.payments))[0]).toMatchObject({ status: 'paid', refundedCents: 0 })
    // A refund shows as refunded cents on the paid payment, never as another status.
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR', refundedCents: 1000 })
    await webhook('tr_1aaaa')
    expect((await test.db.select().from(tables.payments))[0]).toMatchObject({ status: 'paid', refundedCents: 1000 })
    // A payment that finished without money never reopens.
    await checkout('checkout-2')
    fake.remote.set('tr_2aaaa', { status: 'expired', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_2aaaa')
    fake.remote.set('tr_2aaaa', { status: 'pending', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_2aaaa')
    expect((await test.db.select().from(tables.payments).where(eq(tables.payments.providerPaymentId, 'tr_2aaaa')))[0]).toMatchObject({ status: 'expired' })
  })

  it('ends in the later provider status when two webhooks are handled at the same moment', async () => {
    await checkout()
    // The first to ask is told "pending" only once the second webhook waits for the payment's row, the second "paid" at
    // once: taken in turns, the later answer stays. (Without the row lock the second would never wait, and this times out.)
    const answers: ('pending' | 'paid')[] = ['pending', 'paid']
    const waitingForRow = async () => (await test.db.execute<{ waiting: number }>(sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]!.waiting
    const slow: PaymentProvider = { ...fake.provider, async getPayment(id) {
      const status = answers.shift()!
      if (status === 'pending') await vi.waitFor(async () => expect(await waitingForRow()).toBeGreaterThan(0), { timeout: 10_000, interval: 20 })
      return { ...fake.remote.get(id)!, status }
    } }
    const ctxWith = context(null, slow)
    await Promise.all([
      handlePaymentWebhook(ctxWith, { rawBody: 'id=tr_1aaaa' }),
      handlePaymentWebhook(ctxWith, { rawBody: 'id=tr_1aaaa' })
    ])
    expect((await test.db.select().from(tables.payments))[0]).toMatchObject({ status: 'paid' })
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

  it('tells the plugin a refund made at the provider again when its handler failed, on the next webhook or the switch-on', async () => {
    const heard: number[] = []
    let failing = false
    registerPaymentHandler('shop', async (_ctx, payment) => {
      if (failing) throw new Error('the shop is busy')
      heard.push(payment.refundedCents)
    })
    await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    failing = true
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR', refundedCents: 500 })
    await expect(webhook('tr_1aaaa')).rejects.toThrow('the shop is busy')
    failing = false
    expect(await deliverMissedPaymentStatuses(context(), 'shop')).toBe(1)
    expect(heard).toEqual([0, 500])
    expect(await deliverMissedPaymentStatuses(context(), 'shop')).toBe(0)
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
    await expect(refundPayment(plugin(), paymentId, { amountCents: 100 })).rejects.toMatchObject({ code: 'CONFLICT' })
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    expect((await refundPayment(plugin(), paymentId, { amountCents: 2000 })).refundedCents).toBe(2000)
    await expect(refundPayment(plugin(), paymentId, { amountCents: 600 })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(fake.refunds).toEqual([{ id: 'tr_1aaaa', amountCents: 2000 }])
  })

  it('records refunds made at the same moment, and refuses what is no longer left', async () => {
    const { paymentId } = await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    // Two partial refunds at once both reach Mollie, and both are recorded.
    await Promise.all([
      refundPayment(plugin(), paymentId, { amountCents: 1000 }),
      refundPayment(plugin(), paymentId, { amountCents: 500 })
    ])
    expect((await getPaymentById(plugin(), paymentId)).refundedCents).toBe(1500)
    // Two that together exceed what is left: the second is refused before it reaches Mollie.
    const results = await Promise.allSettled([
      refundPayment(plugin(), paymentId, { amountCents: 1000 }),
      refundPayment(plugin(), paymentId, { amountCents: 1000 })
    ])
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(fake.refunds).toHaveLength(3)
    expect((await getPaymentById(plugin(), paymentId)).refundedCents).toBe(2500)
  })

  it('keeps a refund Mollie made even when recording it failed, and never refunds it twice', async () => {
    const { paymentId } = await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    // Mollie refunded 1000, but the database update after it was lost.
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR', refundedCents: 1000 })
    await expect(refundPayment(plugin(), paymentId, { amountCents: 2000 })).rejects.toMatchObject({ code: 'CONFLICT', message: 'At most 1550 cents can still be refunded' })
    expect((await getPaymentById(plugin(), paymentId)).refundedCents).toBe(1000)
    // The webhook catches up too.
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR', refundedCents: 1500 })
    await webhook('tr_1aaaa')
    expect((await getPaymentById(plugin(), paymentId)).refundedCents).toBe(1500)
  })

  it('gives two checkouts with the same key at the same moment one payment', async () => {
    const [first, second] = await Promise.all([checkout('checkout-race'), checkout('checkout-race')])
    expect(first.paymentId).toBe(second.paymentId)
    expect((await listPayments(context(), {})).total).toBe(1)
  })

  it('marks a payment failed when the provider refuses to start it, and starts it on a retry (codebase review F6)', async () => {
    let refuse = true
    const flaky: PaymentProvider = { ...fake.provider, async createPayment(input) {
      if (refuse) throw new Error('Mollie said no')
      return fake.provider.createPayment(input)
    } }
    const start = () => createCheckout(plugin('shop', flaky), { reference: 'order-1', amountCents: 2550, description: 'Bestelling 1001', redirectUrl: 'https://example.org/bedankt', idempotencyKey: 'retry-key-1' })
    await expect(start()).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('Mollie said no') })
    expect((await test.db.select().from(tables.payments))[0]).toMatchObject({ status: 'failed', checkoutUrl: null })
    refuse = false
    const started = await start()
    expect((await test.db.select().from(tables.payments))).toMatchObject([{ id: started.paymentId, status: 'open', checkoutUrl: started.checkoutUrl }])
  })

  it('refuses a reused key for another amount or a finished payment, and gives a live checkout back (codebase review F6)', async () => {
    const first = await checkout('reuse-key-1')
    expect(await checkout('reuse-key-1')).toEqual(first)
    await expect(checkout('reuse-key-1', 9999)).rejects.toMatchObject({ code: 'CONFLICT' })
    fake.remote.set('tr_1aaaa', { status: 'expired', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    await expect(checkout('reuse-key-1')).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('never writes open over a status a webhook set while a second checkout of the same key ran (codebase review F6)', async () => {
    // As Mollie does with one idempotency key: the second call gets the first call's payment, here only after the
    // webhook. The key is taken before anything is awaited, so two calls in one tick still make one payment; the first
    // answers only once the second has reached the provider, so under load the second start can't arrive after the
    // webhook (it would then rightly be refused a finished payment) instead of overlapping with it.
    const byKey = new Map<string, ReturnType<PaymentProvider['createPayment']>>()
    let arrived!: () => void
    const second = new Promise<void>(resolve => (arrived = resolve))
    let release!: () => void
    const gate = new Promise<void>(resolve => (release = resolve))
    const idempotent: PaymentProvider = { ...fake.provider, async createPayment(input) {
      const known = byKey.get(input.idempotencyKey)
      if (known) {
        arrived()
        await gate
        return known
      }
      const created = fake.provider.createPayment(input)
      byKey.set(input.idempotencyKey, created)
      await second
      return created
    } }
    const start = () => createCheckout(plugin('shop', idempotent), { reference: 'order-1', amountCents: 2550, description: 'Bestelling 1001', redirectUrl: 'https://example.org/bedankt', idempotencyKey: 'race-key-1' })
    const both = [start(), start()]
    await Promise.race(both)
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    release()
    await Promise.all(both)
    expect((await test.db.select().from(tables.payments))[0]).toMatchObject({ status: 'paid' })
  })

  it('tells the plugin a status once when webhooks for it come in together (codebase review F6)', async () => {
    const heard: string[] = []
    registerPaymentHandler('shop', async (_ctx, payment) => {
      await new Promise(resolve => setTimeout(resolve, 50))
      heard.push(payment.status)
    })
    await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await Promise.all([webhook('tr_1aaaa'), webhook('tr_1aaaa'), deliverMissedPaymentStatuses(context(), 'shop')])
    expect(heard).toEqual(['paid'])
  })

  it('keeps a status due when the plugin handler fails on switching on, and delivers it the next time (codebase review F6)', async () => {
    let fail = true
    const heard: string[] = []
    registerPaymentHandler('shop', async (_ctx, payment) => {
      if (fail) throw new Error('database away')
      heard.push(payment.status)
    })
    await checkout()
    setPluginSwitch(['shop'], [])
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    setPluginSwitch(['shop'], ['shop'])
    expect(await deliverMissedPaymentStatuses(context(), 'shop')).toBe(0)
    fail = false
    expect(await deliverMissedPaymentStatuses(context(), 'shop')).toBe(1)
    expect(heard).toEqual(['paid'])
  })

  it('cancels an open payment, and leaves a paid one or one the provider keeps open alone (codebase review F6)', async () => {
    let answer: PaymentStatus = 'canceled'
    const cancelling: PaymentProvider = { ...fake.provider, cancel: async () => ({ status: answer }) }
    const first = await checkout('cancel-key-1')
    expect(await cancelPayment(plugin('shop', cancelling), first.paymentId)).toBe(true)
    expect((await getPaymentById(plugin(), first.paymentId)).status).toBe('canceled')
    // Audited, as a refund is (mess review 4b).
    expect((await listAudit(context(), { action: 'payments.cancel', targetId: first.paymentId })).total).toBe(1)

    const second = await checkout('cancel-key-2')
    answer = 'open'
    expect(await cancelPayment(plugin('shop', cancelling), second.paymentId)).toBe(false)
    expect((await getPaymentById(plugin(), second.paymentId)).status).toBe('open')

    fake.remote.set('tr_2aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_2aaaa')
    answer = 'canceled'
    expect(await cancelPayment(plugin('shop', cancelling), second.paymentId)).toBe(false)
    expect((await getPaymentById(plugin(), second.paymentId)).status).toBe('paid')
  })

  it('counts the payments that still need the stored key (decision 3)', async () => {
    await updatePaymentSettings(context(), { provider: 'mollie', mollieApiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    const open = await checkout('need-key-1')
    const paid = await checkout('need-key-2')
    fake.remote.set('tr_2aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_2aaaa')
    expect((await getPaymentSettings(context())).needKey).toBe(2)
    // Fully refunded: nothing left to do with it at Mollie.
    await refundPayment(plugin(), paid.paymentId, { amountCents: 2550 })
    fake.remote.set('tr_1aaaa', { status: 'expired', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    expect(open.paymentId).toBeTruthy()
    expect((await getPaymentSettings(context())).needKey).toBe(0)
  })

  it('keeps a plugin to its own payments: another plugin\'s are not found, and only plugins take payments', async () => {
    const { paymentId } = await checkout()
    fake.remote.set('tr_1aaaa', { status: 'paid', amountCents: 2550, currency: 'EUR' })
    await webhook('tr_1aaaa')
    await expect(getPaymentById(plugin('rentals'), paymentId)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await getPaymentsByIds(plugin('rentals'), [paymentId])).toEqual([])
    await expect(refundPayment(plugin('rentals'), paymentId, { amountCents: 100 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(cancelPayment(plugin('rentals'), paymentId)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(fake.refunds).toEqual([])
    // The same idempotency key of another plugin is another payment.
    const theirs = await createCheckout(plugin('rentals'), { reference: 'r-1', amountCents: 500, description: 'Huur', redirectUrl: 'https://example.org/', idempotencyKey: 'checkout-1' })
    expect(theirs.paymentId).not.toBe(paymentId)
    expect((await getPaymentById(plugin(), paymentId)).status).toBe('paid')
    // Several at once (a list of orders): only the plugin's own, in one query; an id that is no uuid is skipped.
    expect((await getPaymentsByIds(plugin(), [paymentId, theirs.paymentId, 'not-a-uuid'])).map(payment => payment.id)).toEqual([paymentId])
    expect((await getPaymentsByIds(plugin('rentals'), [paymentId, theirs.paymentId])).map(payment => payment.id)).toEqual([theirs.paymentId])
    expect(await getPaymentsByIds(plugin(), [])).toEqual([])
    await expect(getPaymentsByIds(plugin('quiet'), [paymentId])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Without the capability, or with core's own context: nothing at all.
    await expect(getPaymentById(plugin('quiet'), paymentId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getPaymentById(context(), paymentId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createCheckout(context(null), { reference: 'x', amountCents: 100, description: 'x', redirectUrl: 'https://example.org/', idempotencyKey: 'abcdefgh' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('refuses checkouts until payments are set up', async () => {
    await expect(createCheckout(asPlugin({ ...context(null), payments: undefined }, 'shop'), {
      reference: 'o', amountCents: 100, description: 'x', redirectUrl: 'https://example.org/', idempotencyKey: 'abcdefgh'
    })).rejects.toMatchObject({ code: 'CONFLICT' })
  })
})
