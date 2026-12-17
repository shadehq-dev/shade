// What the delivery log keeps about people is registered with the services (as in the API).
import { webhookRedirectMessage } from '../../../../../kernel/webhook-addresses.ts'
import { useBreakers } from '../../../../../kernel/breaker.ts'
import '../../../../../modules/team/team/server/kept-data.ts'
// The capability check the API runs (a module without `webhooks` is refused), as the module manager registers it; put
// back after a test swaps it.
import { activeCapabilityParams } from '../../../../../modules/packages/packages/server/capabilities.ts'
import { and, eq, isNull, ne } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { loadModules } from '../../../../../exports/installed-all.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import { asModule, inTransaction, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { runWithRequestId } from '../../../../../kernel/log-context.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { setCapabilityCheck } from '../../../../../kernel/modules/capabilities/index.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import type { OutboundRequest } from '../../../../../kernel/outbound.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { findPersonalData, erasePersonalData } from '../../../../../features/privacy/server/privacy.ts'
import { emit } from '../../../../../kernel/events/index.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { postWebhook, signWebhook } from '../../../../../kernel/post-webhook.ts'
import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  failedWebhooksOf,
  listWebhookDeliveries,
  listWebhookEndpoints,
  listWebhookEvents,
  resendWebhookDelivery,
  setWebhookSeams,
  updateWebhookEndpoint,
  webhookQueue,
  WEBHOOK_RETRIES
} from '../../../../../modules/webhooks/webhooks/server/webhooks.ts'

/*
 * Outgoing signed webhooks (decision 0013 point 16): admins add addresses and pick events
 * the modules declare; a module sends an event with its change; SHADE signs each message (Standard Webhooks), tries
 * six times, logs every delivery, and an admin sends one that did not get through again.
 */

const shop = defineModule({
  name: 'shop',
  version: '1.0.0',
  description: 'Test only',
  emits: { 'order.paid': { description: 'An order was paid', external: true }, 'order.refunded': { description: 'An order was refunded', external: true } },
  capabilities: { webhooks: {} }
})
/** Without the capability: it sends nothing. */
const quiet = defineModule({ name: 'quiet', version: '1.0.0', description: 'Test only' })
/** What the events it sends are about. */
const order = { type: 'order', id: 'A-1' }
/** With webhooks optional, which nobody switched on: its events go nowhere, and its code is not told off for it. */
const maybe = defineModule({ name: 'maybe', version: '1.0.0', description: 'Test only', emits: { 'order.paid': { description: 'An order was paid', external: true } }, capabilities: { webhooks: { need: 'optional' } } })

/** What the stand-in receiver got, and how it answers (200 unless told otherwise). */
const received: { url: string, headers: Record<string, string>, body: string, address: string }[] = []
let answer = 200
/** While set, the stand-in receiver takes the request but waits for it before it answers (a try that hangs). */
let gate: Promise<void> | null = null

describe('outgoing webhooks (decision 0013 point 16)', () => {
  let test: TestDatabase
  const vault = createVault('webhooks-test-secret-0123456789abcdef-0123456789')
  beforeAll(async () => {
    await loadModules([shop, quiet], { db: undefined as never, migrate: false })
    test = await createTestDatabase()
    setWebhookSeams({
      resolve: async host => (host === 'inside.example' ? ['10.0.0.5'] : ['8.8.8.8']),
      send: async (url: URL, request: OutboundRequest) => {
        const status = answer
        received.push({ url: url.toString(), headers: Object.fromEntries(request.headers.entries()), body: new TextDecoder().decode(request.body ?? new Uint8Array()), address: request.address })
        if (gate) await gate
        return new Response('ok', { status })
      }
    })
  })
  afterAll(async () => {
    setWebhookSeams({})
    await loadModules([], { db: undefined as never, migrate: false })
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    received.length = 0
    answer = 200
    gate = null
    useBreakers(null)
    setInstalledModuleSwitch(['shop', 'quiet', 'maybe'], ['shop', 'quiet', 'maybe'])
    for (const table of [tables.webhookEndpoints, tables.queueOutbox, tables.auditLog, tables.errorLog]) await test.owner.delete(table)
  })

  const admin: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'Ann' }
  const editor: Actor = { id: '00000000-0000-0000-0000-000000000001', role: 'editor', name: 'Eve' }
  const ctx = (actor: Actor | null = admin): ServiceContext => ({ db: test.db, actor, via: actor ? 'admin' : 'api', vault } as ServiceContext)
  const shopCtx = () => asModule(ctx(null), 'shop')
  /**
   * Sends `event` as the shop would, in a change's transaction (a context on the module's, with the transaction), and
   * runs the event's delivery to the webhooks, as the worker would (decision 0014): it writes the deliveries.
   */
  const send = async (event: string, data: unknown) => {
    const sent = await inTransaction(shopCtx(), txCtx => emit(txCtx, event, order, data))
    await runQueuedJobs(ctx())
    return (await test.owner.select().from(tables.webhookDeliveries).where(eq(tables.webhookDeliveries.eventId, sent.id))).length
  }

  it('offers admins the events of the plugins that are on, and keeps addresses to admins', async () => {
    const shops = async () => (await listWebhookEvents(ctx())).filter(event => event.plugin === 'shop')
    expect(await shops()).toEqual([
      { key: 'shop.order.paid', plugin: 'shop', description: 'An order was paid' },
      { key: 'shop.order.refunded', plugin: 'shop', description: 'An order was refunded' }
    ])
    // A module that is off sends nothing, so offers nothing.
    setInstalledModuleSwitch(['shop', 'quiet'], ['quiet'])
    expect(await shops()).toEqual([])
    setInstalledModuleSwitch(['shop', 'quiet'], ['shop', 'quiet'])
    // Editors may neither see nor change where events go.
    for (const run of [() => listWebhookEndpoints(ctx(editor)), () => listWebhookEvents(ctx(editor)), () => createWebhookEndpoint(ctx(editor), { url: 'https://hooks.example/in', events: ['shop.order.paid'] })]) {
      await expect(run()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    await expect(listWebhookEndpoints(ctx(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    // Only https, and only events a module that is on sends.
    await expect(createWebhookEndpoint(ctx(), { url: 'http://hooks.example/in', events: ['shop.order.paid'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.lost'] })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'events', message: 'No plugin that is on sends shop.order.lost' }] })
  })

  it('gives a new address its secret once, keeps it sealed, and audits changes', async () => {
    const { endpoint, secret } = await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid'], description: 'Bookkeeping' })
    expect(secret).toMatch(/^whsec_/)
    expect(endpoint).toMatchObject({ url: 'https://hooks.example/in', events: ['shop.order.paid'], description: 'Bookkeeping', enabled: true, lastDelivery: null })
    const [row] = await test.owner.select().from(tables.webhookEndpoints)
    expect(row!.secretSealed).not.toContain(secret.slice(6))
    expect(vault.open(row!.secretSealed)).toBe(secret)
    expect(JSON.stringify(await listWebhookEndpoints(ctx()))).not.toContain(secret)
    await updateWebhookEndpoint(ctx(), endpoint.id, { url: 'https://hooks.example/in', events: ['shop.order.paid', 'shop.order.refunded'], enabled: false })
    expect((await listWebhookEndpoints(ctx()))[0]).toMatchObject({ events: ['shop.order.paid', 'shop.order.refunded'], enabled: false })
    await deleteWebhookEndpoint(ctx(), endpoint.id)
    expect(await listWebhookEndpoints(ctx())).toEqual([])
    expect((await test.owner.select().from(tables.auditLog)).map(entry => entry.action)).toEqual(expect.arrayContaining(['webhooks.create', 'webhooks.update', 'webhooks.delete']))
  })

  it('edits an address whose event comes from a plugin that is switched off, and lets that event be dropped', async () => {
    const { endpoint } = await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid', 'shop.order.refunded'] })
    setInstalledModuleSwitch(['shop', 'quiet', 'maybe'], ['quiet', 'maybe'])
    const edit = (events: string[]) => updateWebhookEndpoint(ctx(), endpoint.id, { url: 'https://hooks.example/elsewhere', events })
    expect(await edit(['shop.order.paid', 'shop.order.refunded'])).toMatchObject({ url: 'https://hooks.example/elsewhere' })
    expect(await edit(['shop.order.paid'])).toMatchObject({ events: ['shop.order.paid'] })
    await expect(edit(['shop.order.paid', 'shop.order.refunded'])).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('refuses a change from a form loaded before someone else changed the address, and one to an address removed meanwhile (the concurrency pass)', async () => {
    const { endpoint } = await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid'], description: 'Bookkeeping' })
    // One admin switches the address off (its receiver leaked); another, from a form loaded before, edits its description.
    const off = await updateWebhookEndpoint(ctx(), endpoint.id, { url: endpoint.url, events: endpoint.events, description: 'Bookkeeping', enabled: false, baseUpdatedAt: endpoint.updatedAt })
    await expect(updateWebhookEndpoint(ctx(), endpoint.id, { url: endpoint.url, events: endpoint.events, description: 'Boekhouding', enabled: true, baseUpdatedAt: endpoint.updatedAt }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect((await listWebhookEndpoints(ctx()))[0]).toMatchObject({ enabled: false, description: 'Bookkeeping' })
    // Removed meanwhile: not found, and nothing audited.
    await deleteWebhookEndpoint(ctx(), endpoint.id)
    await expect(updateWebhookEndpoint(ctx(), endpoint.id, { url: endpoint.url, events: endpoint.events, baseUpdatedAt: off.updatedAt })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'webhooks.update')).toHaveLength(1)
  })

  it('sends a plugin\'s event with its change to the addresses that take it, signed, once delivered', async () => {
    const { endpoint, secret } = await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid'] })
    await createWebhookEndpoint(ctx(), { url: 'https://other.example/in', events: ['shop.order.refunded'] })
    // Only from a module's own context, with the capability, for an event it declares.
    await expect(emit(ctx(), 'order.paid', order, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // An event the module doesn't declare is refused (decision 0014: `emit`).
    await expect(emit(asModule(ctx(null), 'quiet'), 'order.paid', order, {})).rejects.toThrow('does not declare the event order.paid')
    await expect(send('order.lost', {})).rejects.toThrow('does not declare the event order.lost')
    // Optional and skipped: nothing is sent, and the module's code goes on.
    await loadModules([shop, quiet, maybe], { db: undefined as never, migrate: false })
    setInstalledModuleSwitch(['shop', 'quiet', 'maybe'], ['shop', 'quiet', 'maybe'])
    await inTransaction(asModule(ctx(null), 'maybe'), txCtx => emit(txCtx, 'order.paid', order, {}))
    await runQueuedJobs(ctx())
    expect(await test.owner.select().from(tables.webhookDeliveries).where(eq(tables.webhookDeliveries.module, 'maybe'))).toEqual([])
    await loadModules([shop, quiet], { db: undefined as never, migrate: false })
    setInstalledModuleSwitch(['shop', 'quiet'], ['shop', 'quiet'])
    // A change that rolls back sends nothing.
    await expect(inTransaction(shopCtx(), async (txCtx) => {
      await emit(txCtx, 'order.paid', order, { id: 'gone' })
      throw new Error('The change failed')
    })).rejects.toThrow('The change failed')
    expect(await runWithRequestId('req-paid', () => send('order.paid', { id: 'o1', email: 'ann@example.org' }))).toBe(1)
    await runQueuedJobs(ctx())
    expect(received).toHaveLength(1)
    const [message] = received
    // The delivery carries the id of the request that caused it (decision 0018 point 11.1).
    expect(message!.headers['x-request-id']).toBe('req-paid')
    expect(message!.url).toBe('https://hooks.example/in')
    const body = JSON.parse(message!.body)
    expect(body).toEqual({ type: 'shop.order.paid', timestamp: expect.any(String), data: { id: 'o1', email: 'ann@example.org' } })
    // The receiver checks the signature with its secret: id, timestamp and body.
    const { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature } = message!.headers
    expect(signature).toBe(signWebhook(secret, id!, Number(timestamp), message!.body))
    const log = await listWebhookDeliveries(ctx(), endpoint.id)
    expect(log).toMatchObject({ total: 1, items: [{ id, event: 'shop.order.paid', status: 'delivered', attempts: 1, responseStatus: 200, error: null }] })
    expect((await listWebhookEndpoints(ctx()))[0]!.lastDelivery).toMatchObject({ status: 'delivered' })
    // Nothing goes to an address that is off.
    await updateWebhookEndpoint(ctx(), endpoint.id, { url: 'https://hooks.example/in', events: ['shop.order.paid'], enabled: false })
    expect(await send('order.paid', { id: 'o2' })).toBe(0)
  })

  it('drops a plugin\'s event only when webhooks itself is refused, and tries again when the check fails', async () => {
    await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid'] })
    // The event's delivery to the webhooks (not the deliveries' own queue) that has not finished.
    const waiting = () => test.owner.select().from(tables.queueOutbox).where(and(isNull(tables.queueOutbox.finishedAt), ne(tables.queueOutbox.queue, webhookQueue.name)))
    try {
      // The check fails for another reason (its database): never taken for "may not send", the event waits to be
      // tried again (and is recorded as failed on its outbox row after its last try).
      await inTransaction(shopCtx(), txCtx => emit(txCtx, 'order.paid', order, { id: 'o1' }))
      setCapabilityCheck(async () => {
        throw new Error('the database went away')
      })
      await runQueuedJobs(ctx())
      expect(await test.owner.select().from(tables.webhookDeliveries)).toEqual([])
      expect(await waiting()).toHaveLength(1)

      // Back: the next try writes the delivery and sends it.
      setCapabilityCheck(activeCapabilityParams)
      await runQueuedJobs(ctx(), 2, new Date(Date.now() + 60 * 60_000))
      await runQueuedJobs(ctx(), 1, new Date(Date.now() + 60 * 60_000))
      expect(await waiting()).toEqual([])
      expect(received.map(message => JSON.parse(message.body).data)).toEqual([{ id: 'o1' }])
    } finally {
      setCapabilityCheck(activeCapabilityParams)
    }
  })

  it('tries six times, calls it failed after the last, counts it for the plugin\'s health, and sends it again when asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { endpoint } = await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid'] })
    answer = 503
    await send('order.paid', { id: 'o1' })
    await runQueuedJobs(ctx(), 1)
    let [delivery] = (await listWebhookDeliveries(ctx(), endpoint.id)).items
    expect(delivery).toMatchObject({ status: 'queued', attempts: 1, responseStatus: 503, error: 'The webhook answered 503' })
    expect(await test.owner.select().from(tables.errorLog)).toEqual([])
    // Not something to send again while it waits for its next try.
    await expect(resendWebhookDelivery(ctx(), endpoint.id, delivery!.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    // The tries are minutes apart, each past the time an open breaker waits (decision 0018 point 13): fresh breakers stand for that.
    for (let attempt = 2; attempt <= WEBHOOK_RETRIES + 1; attempt++) {
      useBreakers(null)
      await runQueuedJobs(ctx(), attempt)
    }
    ;[delivery] = (await listWebhookDeliveries(ctx(), endpoint.id)).items
    expect(delivery).toMatchObject({ status: 'failed', attempts: WEBHOOK_RETRIES + 1 })
    expect(received).toHaveLength(WEBHOOK_RETRIES + 1)
    // Every try is the same message: the receiver takes it once by its id.
    expect(new Set(received.map(message => message.headers['webhook-id']))).toEqual(new Set([delivery!.id]))
    expect(await test.owner.select().from(tables.errorLog)).toMatchObject([{ module: 'shop', scope: 'webhooks.deliver' }])
    expect(await failedWebhooksOf(test, 'shop')).toBe(1)
    // Sent again by an admin, it gets through.
    answer = 200
    await resendWebhookDelivery(ctx(), endpoint.id, delivery!.id)
    await expect(resendWebhookDelivery(ctx(), endpoint.id, delivery!.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await runQueuedJobs(ctx())
    expect((await listWebhookDeliveries(ctx(), endpoint.id)).items[0]).toMatchObject({ status: 'delivered', attempts: 1 })
    expect(await failedWebhooksOf(test, 'shop')).toBe(0)
    expect((await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'webhooks.resend')))).toHaveLength(1)
  })

  it('leaves a delivery waiting, its try not counted and nothing logged, while the address\'s breaker is open (decision 0018 point 13)', async () => {
    const { endpoint } = await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid'] })
    await send('order.paid', { id: 'o1' })
    const [queued] = await test.owner.select().from(tables.webhookDeliveries)
    // The host failed five times for other deliveries: its breaker is open.
    answer = 503
    for (let i = 0; i < 5; i++) await postWebhook('https://hooks.example/other', { owner: 'webhooks', redirectMessage: webhookRedirectMessage, resolve: async () => ['8.8.8.8'], send: async () => new Response('', { status: 503 }) })
    const open = await webhookQueue.handle(ctx(null), { deliveryId: queued!.id }, { attempt: 1, last: true, signal: new AbortController().signal }).catch((error: unknown) => error)
    expect(open).toMatchObject({ name: 'OutboundFailure', reason: 'open', target: 'hooks.example' })
    expect(received).toEqual([])
    expect((await listWebhookDeliveries(ctx(), endpoint.id)).items[0]).toMatchObject({ status: 'queued', attempts: 0 })
    expect(await test.owner.select().from(tables.errorLog)).toEqual([])
    expect(await failedWebhooksOf(test, 'shop')).toBe(0)
  })

  it('lets a try that was cut off and finished late change nothing once its delivery was claimed again', async () => {
    const { endpoint } = await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid'] })
    await send('order.paid', { id: 'o1' })
    const [queued] = await test.owner.select().from(tables.webhookDeliveries)
    const job = { deliveryId: queued!.id }
    // The first try hangs at the receiver, and gets an error when it finally answers.
    let release: () => void = () => {}
    gate = new Promise((resolve) => {
      release = resolve
    })
    answer = 500
    const first = webhookQueue.handle(ctx(null), job, { attempt: 1, last: true, signal: new AbortController().signal })
    await vi.waitFor(() => expect(received).toHaveLength(1))
    // Its claim ran out; the queue gives the job again, and the second try delivers.
    await test.owner.update(tables.webhookDeliveries).set({ at: new Date(Date.now() - 10 * 60_000) })
    gate = null
    answer = 200
    await webhookQueue.handle(ctx(null), job, { attempt: 2, last: true, signal: new AbortController().signal })
    expect((await listWebhookDeliveries(ctx(), endpoint.id)).items[0]).toMatchObject({ status: 'delivered', attempts: 2, responseStatus: 200 })
    release()
    await first
    expect((await listWebhookDeliveries(ctx(), endpoint.id)).items[0]).toMatchObject({ status: 'delivered', attempts: 2, responseStatus: 200, error: null })
    expect(await test.owner.select().from(tables.errorLog)).toEqual([])
  })

  it('never sends into the server\'s own network', async () => {
    const { endpoint } = await createWebhookEndpoint(ctx(), { url: 'https://inside.example/in', events: ['shop.order.paid'] })
    await send('order.paid', { id: 'o1' })
    await runQueuedJobs(ctx(), WEBHOOK_RETRIES + 1)
    expect(received).toEqual([])
    expect((await listWebhookDeliveries(ctx(), endpoint.id)).items[0]).toMatchObject({ status: 'failed', responseStatus: null, error: 'The webhook points into the server’s own network, which is not allowed here' })
  })

  it('finds and erases the deliveries that name a person, and goes with its address', async () => {
    const { endpoint } = await createWebhookEndpoint(ctx(), { url: 'https://hooks.example/in', events: ['shop.order.paid'] })
    await send('order.paid', { id: 'o1', customer: { email: 'Ann@Example.org' } })
    await send('order.paid', { id: 'o2', customer: { email: 'bob@example.org' } })
    const found = await findPersonalData(ctx(), { email: 'ann@example.org' })
    expect(JSON.stringify(found)).toContain('o1')
    expect(JSON.stringify(found)).not.toContain('o2')
    await erasePersonalData(ctx(), { email: 'ann@example.org' })
    expect((await listWebhookDeliveries(ctx(), endpoint.id)).items.map(delivery => delivery.event)).toHaveLength(1)
    await deleteWebhookEndpoint(ctx(), endpoint.id)
    expect(await test.owner.select().from(tables.webhookDeliveries)).toEqual([])
  })
})
