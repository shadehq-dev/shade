// The capability check the API runs, as the plugin manager registers it.
import '../../../../features/plugin-manager/server/capabilities.ts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, publishEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { createWebhookEndpoint, listWebhookEvents, setWebhookSeams, updateWebhookEndpoint } from '../../../../features/webhooks/server/webhooks.ts'
import type { OutboundRequest } from '../../../../kernel/outbound.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

/*
 * Webhooks as an adapter of the event bus (decision 0051 point 6): core's events with an external view go to the
 * addresses that take them, in that view (an entry's address, never its fields); an entry's drafts only to an address
 * that asks for them; one delivery per address and event, however often the event is delivered.
 */

const received: { type: string, data: Record<string, unknown> }[] = []

describe.skipIf(!TEST_DATABASE_URL)('core\'s events to webhooks (decision 0051)', () => {
  let test: TestDatabase
  const vault = createVault('webhooks-test-secret-0123456789abcdef-0123456789')
  afterAll(async () => {
    setWebhookSeams({})
    resetEntryProbe()
    await test?.drop()
  })
  beforeEach(async () => {
    received.length = 0
    test ??= await createTestDatabase()
    await loadEntryProbe(test.db)
    for (const table of [tables.webhookEndpoints, tables.queueOutbox, tables.events]) await test.db.delete(table)
    setWebhookSeams({
      resolve: async () => ['8.8.8.8'],
      send: async (_url: URL, request: OutboundRequest) => {
        const body = JSON.parse(new TextDecoder().decode(request.body ?? new Uint8Array())) as { type: string, data: Record<string, unknown> }
        received.push({ type: body.type, data: body.data })
        return new Response('ok', { status: 200 })
      }
    })
  })
  const admin = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    vault,
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })
  /** The worker's rounds: the event's delivery writes the webhook deliveries, which then go out. */
  const deliver = async () => {
    for (let round = 0; round < 6 && (await runQueuedJobs(admin())).length; round++);
  }

  it('offers core\'s events with an external view, an entry\'s saves as drafts, never the error log', async () => {
    const events = await listWebhookEvents(admin())
    expect(events.find(event => event.key === 'entries.entry.published')).toMatchObject({ plugin: 'entries' })
    expect(events.find(event => event.key === 'entries.entry.saved')).toMatchObject({ drafts: true })
    expect(events.find(event => event.key === 'errors.error.reported')).toBeUndefined()
  })

  it('sends an entry that went live in its external view, with its address and without its fields', async () => {
    await createWebhookEndpoint(admin(), { url: 'https://hooks.example/in', events: ['entries.entry.published'] })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: { version: 2, nodes: [] } } })
    await publishEntry(admin(), PAGES, page.id, {})
    await deliver()
    expect(received).toEqual([{ type: 'entries.entry.published', data: { collection: PAGES, versionId: expect.any(String), status: 'published', title: 'Over ons', path: '/over-ons' } }])
    // Delivered to the webhooks again (a worker that died after writing): no second message.
    const [event] = await test.db.select().from(tables.events).where(eq(tables.events.name, 'entries.entry.published'))
    expect(event).toBeDefined()
    await test.db.insert(tables.queueOutbox).values({ queue: 'events:webhooks.send', payload: { event: event!.id }, eventId: event!.id })
    await deliver()
    expect(received).toHaveLength(1)
  })

  it('sends drafts only to an address that asks for them', async () => {
    await expect(createWebhookEndpoint(admin(), { url: 'https://hooks.example/in', events: ['entries.entry.saved'] })).rejects.toMatchObject({ code: 'VALIDATION', key: 'webhooks.errors.draftsNotAsked' })
    const { endpoint } = await createWebhookEndpoint(admin(), { url: 'https://hooks.example/in', events: ['entries.entry.saved'], sendDrafts: true })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept' } })
    await deliver()
    expect(received.map(message => message.type)).toEqual(['entries.entry.saved'])
    expect(received[0]!.data).not.toHaveProperty('content')

    // Drafts no longer asked for: the address's saved events stop too.
    await test.db.update(tables.webhookEndpoints).set({ sendDrafts: false })
    received.length = 0
    await saveEntry(admin(), PAGES, page.id, { data: { title: 'Concept 2', slug: 'concept' }, baseVersionId: page.meta.latestVersionId })
    await deliver()
    expect(received).toEqual([])
    await expect(updateWebhookEndpoint(admin(), endpoint.id, { url: endpoint.url, events: ['entries.entry.saved'] })).rejects.toMatchObject({ code: 'VALIDATION' })
  })
})
