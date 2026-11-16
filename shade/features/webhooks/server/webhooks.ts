import { randomUUID } from 'node:crypto'
import { and, count, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { PgTransaction } from 'drizzle-orm/pg-core'
import { afterCommit, asPlugin, inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { settleDelivery } from '../../../kernel/deliveries.ts'
import { assertUnchangedSince, conflict, forbidden, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { pluginOf, requireCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { currentRequestId } from '../../../kernel/log-context.ts'
import { postWebhook, type WebhookOptions } from '../../../kernel/post-webhook.ts'
import { webhookRedirectMessage } from '../../../kernel/webhook-addresses.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { recordError } from '../../errors/server/index.ts'
import { announceJobs, defineQueue, enqueue } from '../../queue/server/index.ts'
import { emit, eventCatalog, eventDeclaration, subscribeAll, type EventDeclaration } from '../../events/server/index.ts'
import { UpdateWebhookEndpointInput, WebhookEndpointInput, type WebhookDelivery, type WebhookDeliveryPage, type WebhookDeliveryStatus, type WebhookEndpoint, type WebhookEndpointCreated, type WebhookEvent } from '../shared/webhooks.ts'
import { generateWebhookSecret, webhookHeaders } from './signing.ts'
import { webhookDeliveries, webhookEndpoints } from './webhooks.sql.ts'
// What the delivery log keeps about people, and for how long (privacy and retention, decision 0018).
import './kept-data.ts'

/*
 * Outgoing signed webhooks (decision 0010 point 20): plugins send events, admins choose where
 * they go on the Webhooks screen, and SHADE signs, sends, retries and logs each one.
 *
 * - A plugin declares the events it sends in its `webhooks` capability (`order.paid`: what it means) and sends one with
 *   `sendWebhookEvent(ctx, 'order.paid', data)`, in the transaction of the change it is about: one delivery per
 *   address that takes `<plugin>.order.paid`, and a job of the `webhooks.deliver` queue for each, so a delivery exists
 *   exactly when the change commits.
 * - Admins (`plugins.manage`: where the plugins' data goes is the admins' to decide, as connecting a form is) add an
 *   address (https, public), pick its events, and see its signing secret once. Audited.
 * - Each message is `{ type, timestamp, data }`, signed with the Standard Webhooks spec (`signing.ts`) and sent
 *   through `postWebhook` (https only, public addresses only, no redirects, 10 seconds). A try that fails waits
 *   (`queued`) and is tried again after 1, 2, 4, 8 and 16 minutes; after the sixth it is `failed`, its error in the
 *   error log and the plugin's health, and the log offers Send again.
 * - The delivery log keeps what was sent, for `WEBHOOK_LOG_DAYS` by default (retention `webhook-deliveries`), and
 *   privacy finds and erases what carries a person's address (`kept-data.ts`).
 */

/** Tries after the first, and the first retry's wait (then 2, 4, 8 and 16 minutes): about half an hour in all. */
export const WEBHOOK_RETRIES = 5
export const WEBHOOK_BACKOFF_MS = 60_000
/** A `sending` delivery older than this was cut off (its worker stopped): the queue gives it again. */
const SENDING_GIVES_UP_MS = 60_000
/** Deliveries per page of an address's log. */
const PAGE_SIZE = 50

/** Stand-ins for the network (tests): `postWebhook`'s seams. */
let seams: WebhookOptions = {}
export function setWebhookSeams(given: WebhookOptions): void {
  seams = given
}

/** The events each plugin that is on declares, as `<plugin>.<event>` with what it means. */
/** The request that caused the delivery (the job runs under its id), for the receiver's own logs (decision 0019 point 11.1). */
function requestIdHeader(): Record<string, string> {
  const id = currentRequestId()
  return id ? { 'X-Request-Id': id } : {}
}

/** Whether a plugin may send its events to webhooks: it is on and declares the `webhooks` capability. */
const pluginSends = (plugin: string) => isPluginOn(plugin) && !!installedPlugins().find(candidate => candidate.name === plugin)?.capabilities?.webhooks

/** Whether an event goes to webhooks (decision 0051): it has an external view, and a plugin's own may send it. */
const sendable = (declaration: EventDeclaration) => !!declaration.external && !declaration.immediateOnly && (!declaration.plugin || pluginSends(declaration.source))

function declaredEvents(): WebhookEvent[] {
  return eventCatalog()
    .filter(sendable)
    .map(declaration => ({
      key: declaration.name,
      plugin: declaration.source,
      description: declaration.description,
      ...(declaration.externalOptIn ? { drafts: true as const } : {}),
      ...(declaration.personal ? { personal: true as const } : {})
    }))
    .sort((a, b) => a.key.localeCompare(b.key))
}

/** The events an admin can send to an address. Permission `plugins.manage`. */
export async function listWebhookEvents(ctx: ServiceContext): Promise<WebhookEvent[]> {
  assertCan(ctx.actor, 'plugins.manage')
  return declaredEvents()
}

/**
 * The input checked: events that go to webhooks (VALIDATION names the others), and an entry's drafts only for an address
 * that takes drafts (`sendDrafts`).
 */
function checkedInput<T extends { events: string[], sendDrafts?: boolean | undefined }>(parsed: T): T {
  const known = new Map(declaredEvents().map(event => [event.key, event]))
  const unknown = parsed.events.filter(event => !known.has(event))
  if (unknown.length) throw validation({ key: 'webhooks.errors.noPluginSends' }, 'No plugin that is on sends these events', unknown.map(event => ({ path: 'events', message: `No plugin that is on sends ${event}` })))
  const drafts = parsed.events.filter(event => known.get(event)?.drafts)
  if (drafts.length && !parsed.sendDrafts) throw validation({ key: 'webhooks.errors.draftsNotAsked' }, 'These events send drafts: tick "Also send drafts" first', drafts.map(event => ({ path: 'events', message: `${event} sends drafts` })))
  return { ...parsed, events: [...new Set(parsed.events)].sort() }
}

async function endpointsOf(db: DbOrTx, ids?: readonly string[]): Promise<WebhookEndpoint[]> {
  const rows = await db.select().from(webhookEndpoints).where(ids ? inArray(webhookEndpoints.id, [...ids]) : undefined).orderBy(webhookEndpoints.createdAt)
  if (!rows.length) return []
  const last = await db.selectDistinctOn([webhookDeliveries.endpointId], { endpointId: webhookDeliveries.endpointId, status: webhookDeliveries.status, at: webhookDeliveries.at })
    .from(webhookDeliveries).where(inArray(webhookDeliveries.endpointId, rows.map(row => row.id)))
    .orderBy(webhookDeliveries.endpointId, desc(webhookDeliveries.createdAt))
  const lastOf = new Map(last.map(row => [row.endpointId, { status: row.status as WebhookDeliveryStatus, at: toIso(row.at) }]))
  return rows.map(row => ({
    id: row.id,
    url: row.url,
    events: row.events,
    description: row.description,
    enabled: row.enabled,
    sendDrafts: row.sendDrafts,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    lastDelivery: lastOf.get(row.id) ?? null
  }))
}

/** Every address, oldest first, with how its last delivery went. Permission `plugins.manage`. */
export async function listWebhookEndpoints(ctx: ServiceContext): Promise<WebhookEndpoint[]> {
  assertCan(ctx.actor, 'plugins.manage')
  return endpointsOf(ctx.db)
}

/** An address by id; NOT_FOUND when there is none. */
async function endpointRow(db: DbOrTx, id: string) {
  const key = normalizeUuid(id)
  const [row] = key ? await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, key)) : []
  if (!row) throw notFound({ key: 'webhooks.errors.addressNotFound' }, 'Webhook address not found')
  return row
}

/**
 * Adds an address with its events and a new signing secret, given back this once (sealed with the vault after).
 * Permission `plugins.manage`. VALIDATION for an address that isn't https or an event no plugin that is on sends.
 * Audited (`webhooks.create`).
 */
export async function createWebhookEndpoint(ctx: ServiceContext, input: z.input<typeof WebhookEndpointInput>): Promise<WebhookEndpointCreated> {
  assertCan(ctx.actor, 'plugins.manage')
  const parsed = checkedInput(parseInput(WebhookEndpointInput, input))
  if (!ctx.vault) throw new Error('Webhooks need the vault (APP_SECRET) to keep their secrets')
  const secret = generateWebhookSecret()
  const id = await ctx.db.transaction(async (tx) => {
    const [row] = await tx.insert(webhookEndpoints).values({
      url: parsed.url,
      events: parsed.events,
      description: parsed.description || null,
      enabled: parsed.enabled ?? true,
      sendDrafts: parsed.sendDrafts ?? false,
      secretSealed: ctx.vault!.seal(secret),
      createdBy: ctx.actor?.id ?? null
    }).returning({ id: webhookEndpoints.id })
    await recordAudit(tx, ctx, { action: 'webhooks.create', targetType: 'webhook', targetId: row!.id, summary: `Added a webhook address for ${parsed.events.length} event${parsed.events.length === 1 ? '' : 's'}`, meta: { host: new URL(parsed.url).host, events: parsed.events } })
    return row!.id
  })
  return { endpoint: (await endpointsOf(ctx.db, [id]))[0]!, secret }
}

/**
 * Changes an address, its events or whether it is on (the secret stays). Permission `plugins.manage`. Audited
 * (`webhooks.update`). NOT_FOUND, also for one removed meanwhile; CONFLICT (`common.errors.changedMeanwhile`) when
 * `baseUpdatedAt` is sent and the address was changed since: the form sends every field, `enabled` too, and would
 * switch an address back on that another admin switched off.
 */
export async function updateWebhookEndpoint(ctx: ServiceContext, id: string, input: z.input<typeof UpdateWebhookEndpointInput>): Promise<WebhookEndpoint> {
  assertCan(ctx.actor, 'plugins.manage')
  const { id: known } = await endpointRow(ctx.db, id)
  const parsed = checkedInput(parseInput(UpdateWebhookEndpointInput, input))
  const row = await ctx.db.transaction(async (tx) => {
    // Locked, and read again: it may have been changed or removed since.
    const [row] = await tx.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, known)).for('update')
    if (!row) throw notFound({ key: 'webhooks.errors.addressNotFound' }, 'Webhook address not found')
    assertUnchangedSince(parsed.baseUpdatedAt, row.updatedAt)
    await tx.update(webhookEndpoints).set({ url: parsed.url, events: parsed.events, description: parsed.description || null, enabled: parsed.enabled ?? row.enabled, sendDrafts: parsed.sendDrafts ?? false, updatedAt: new Date() }).where(eq(webhookEndpoints.id, row.id))
    await recordAudit(tx, ctx, { action: 'webhooks.update', targetType: 'webhook', targetId: row.id, summary: 'Changed a webhook address', meta: { host: new URL(parsed.url).host, events: parsed.events, enabled: parsed.enabled ?? row.enabled } })
    return row
  })
  return (await endpointsOf(ctx.db, [row.id]))[0]!
}

/** Removes an address and its log. Permission `plugins.manage`. Audited (`webhooks.delete`). */
export async function deleteWebhookEndpoint(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'plugins.manage')
  const row = await endpointRow(ctx.db, id)
  await ctx.db.transaction(async (tx) => {
    await tx.delete(webhookEndpoints).where(eq(webhookEndpoints.id, row.id))
    await recordAudit(tx, ctx, { action: 'webhooks.delete', targetType: 'webhook', targetId: row.id, summary: 'Removed a webhook address and its delivery log', meta: { host: new URL(row.url).host } })
  })
}

const toDelivery = (row: typeof webhookDeliveries.$inferSelect): WebhookDelivery => {
  // A try cut off when its worker stopped: the queue gives it again.
  const cutOff = row.status === 'sending' && row.at.getTime() < Date.now() - SENDING_GIVES_UP_MS
  return {
    id: row.id,
    event: row.event,
    status: cutOff ? 'queued' : row.status as WebhookDeliveryStatus,
    attempts: row.attempts,
    responseStatus: row.responseStatus,
    error: row.error,
    createdAt: toIso(row.createdAt),
    at: toIso(row.at)
  }
}

/** An address's delivery log, newest first, 50 a page. Permission `plugins.manage`. */
export async function listWebhookDeliveries(ctx: ServiceContext, endpointId: string, page = 1): Promise<WebhookDeliveryPage> {
  assertCan(ctx.actor, 'plugins.manage')
  const row = await endpointRow(ctx.db, endpointId)
  const offset = (Math.max(1, Math.floor(page)) - 1) * PAGE_SIZE
  const [items, [total]] = await Promise.all([
    ctx.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.endpointId, row.id)).orderBy(desc(webhookDeliveries.createdAt)).limit(PAGE_SIZE).offset(offset),
    ctx.db.select({ value: count() }).from(webhookDeliveries).where(eq(webhookDeliveries.endpointId, row.id))
  ])
  return { items: items.map(toDelivery), total: total?.value ?? 0 }
}

/** Claims a delivery for a try (waiting, `from`, or cut off while `sending`) and counts it; null when it isn't. */
async function claimDelivery(db: DbOrTx, id: string, from: readonly WebhookDeliveryStatus[]) {
  const [claimed] = await db.update(webhookDeliveries)
    .set({ status: 'sending', attempts: sql`${webhookDeliveries.attempts} + 1`, at: new Date() })
    .where(and(eq(webhookDeliveries.id, id), or(
      inArray(webhookDeliveries.status, [...from]),
      and(eq(webhookDeliveries.status, 'sending'), lt(webhookDeliveries.at, new Date(Date.now() - SENDING_GIVES_UP_MS)))
    )))
    .returning()
  return claimed ?? null
}

/**
 * Sends a delivery that did not get through again, from its first try: back to `queued` with a new job. Permission
 * `plugins.manage`. NOT_FOUND for an unknown delivery; CONFLICT unless it failed. Audited (`webhooks.resend`).
 */
export async function resendWebhookDelivery(ctx: ServiceContext, endpointId: string, deliveryId: string): Promise<WebhookDelivery> {
  assertCan(ctx.actor, 'plugins.manage')
  const endpoint = await endpointRow(ctx.db, endpointId)
  const key = normalizeUuid(deliveryId)
  const [delivery] = key ? await ctx.db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.id, key), eq(webhookDeliveries.endpointId, endpoint.id))) : []
  if (!delivery) throw notFound({ key: 'webhooks.errors.deliveryNotFound' }, 'Delivery not found')
  const row = await ctx.db.transaction(async (tx) => {
    const [queued] = await tx.update(webhookDeliveries).set({ status: 'queued', attempts: 0, error: null, responseStatus: null, at: new Date() })
      .where(and(eq(webhookDeliveries.id, delivery.id), eq(webhookDeliveries.status, 'failed'))).returning()
    if (!queued) throw conflict(delivery.status === 'delivered' ? 'This event was delivered already' : 'This event is still being sent')
    await enqueue(tx, webhookQueue, { deliveryId: queued.id })
    await recordAudit(tx, ctx, { action: 'webhooks.resend', targetType: 'webhook', targetId: endpoint.id, summary: `Sent the event ${queued.event} to a webhook address again`, meta: { delivery: queued.id, event: queued.event } })
    return queued
  })
  announceJobs(ctx)
  return toDelivery(row)
}

/**
 * Sends an event of the plugin `ctx` was made for, with `data`: until 0.1.0 the same as `emit(ctx, event, { type:
 * <plugin>, id: event }, data)` (decision 0051), which writes the event in the change's transaction; the webhooks hear
 * it and send it to every address that takes it. Called outside a transaction, it opens its own. How many addresses take
 * it now. Use `emit`, with the event's subject.
 * @deprecated Use `emit` (decision 0051).
 */
export async function sendWebhookEvent(ctx: ServiceContext, event: string, data: unknown): Promise<number> {
  if (!(ctx.db instanceof PgTransaction)) return inTransaction(ctx, tx => sendWebhookEvent(tx, event, data))
  const plugin = pluginOf(ctx, () => forbidden({ key: 'webhooks.errors.pluginsOwn' }, 'Webhook events are a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  const key = `${plugin}.${event}`
  await emit(ctx, event, { type: plugin, id: event }, data)
  const endpoints = await ctx.db.select({ id: webhookEndpoints.id }).from(webhookEndpoints)
    .where(and(eq(webhookEndpoints.enabled, true), sql`${webhookEndpoints.events} ? ${key}`))
  return endpoints.length
}

/**
 * The webhooks hear every event with an external view (decision 0051 point 6): durably, in that view, on the worker. Each
 * address that takes it gets one delivery, logged, signed and resent as before; a plugin's event only while it may send
 * (on, with `webhooks` active); an entry's drafts only to an address that takes drafts. Delivered twice, it writes no
 * second delivery (one per address and event).
 */
subscribeAll('webhooks.send', declaration => !!declaration.external, async (ctx, event) => {
  const declaration = eventDeclaration(event.name)
  if (!declaration || !sendable(declaration)) return
  if (declaration.plugin && !await requireCapability(asPlugin(ctx, declaration.source), 'webhooks').then(() => true, () => false)) return
  const endpoints = await ctx.db.select({ id: webhookEndpoints.id }).from(webhookEndpoints)
    .where(and(eq(webhookEndpoints.enabled, true), sql`${webhookEndpoints.events} ? ${event.name}`, declaration.externalOptIn ? eq(webhookEndpoints.sendDrafts, true) : undefined))
  if (!endpoints.length) return
  await inTransaction(ctx, async ({ db: tx }) => {
    for (const endpoint of endpoints) {
      const [delivery] = await tx.insert(webhookDeliveries)
        .values({ id: randomUUID(), endpointId: endpoint.id, plugin: declaration.source, event: event.name, payload: (event.data ?? null) as object, status: 'queued', eventId: event.id })
        .onConflictDoNothing()
        .returning({ id: webhookDeliveries.id })
      if (delivery) await enqueue(tx, webhookQueue, { deliveryId: delivery.id })
    }
    await afterCommit(ctx, () => announceJobs(ctx))
  })
}, {
  feature: 'webhooks',
  view: 'external',
  // Only when an address that is on takes it: an event no address takes writes no delivery.
  wants: async (db, name) => (await db.select({ id: webhookEndpoints.id }).from(webhookEndpoints).where(and(eq(webhookEndpoints.enabled, true), sql`${webhookEndpoints.events} ? ${name}`)).limit(1)).length > 0
})

/** Where a failed delivery is recorded: its plugin's, or the webhooks' own for a core feature's event. */
const sourceOf = (source: string) => (installedPlugins().some(plugin => plugin.name === source) ? { source: `plugin:${source}` as const, plugin: source } : { source: 'api' as const })

/** The message a delivery sends: its event, when it happened and the plugin's data. */
const messageOf = (row: typeof webhookDeliveries.$inferSelect) => JSON.stringify({ type: row.event, timestamp: row.createdAt.toISOString(), data: row.payload })

/** Records how a try went: delivered, or after a failure `queued` for the next try or `failed` on the last. Only while the delivery is still in this try's claim: a try cut off and claimed again changes nothing. */
async function recordTry(ctx: ServiceContext, row: typeof webhookDeliveries.$inferSelect, result: { ok: boolean, status: number | null, error: string | null }, last: boolean): Promise<void> {
  const status: WebhookDeliveryStatus = result.ok ? 'delivered' : last ? 'failed' : 'queued'
  const settled = await settleDelivery(ctx.db, webhookDeliveries, eq(webhookDeliveries.id, row.id), { status, responseStatus: result.status, error: result.ok ? null : result.error, at: new Date() }, { attempts: row.attempts })
  if (settled && !result.ok && last) {
    await recordError(ctx, { ...sourceOf(row.plugin), scope: 'webhooks.deliver', error: new Error(`The webhook event ${row.event} did not get through: ${result.error ?? 'no answer'}`) }).catch(() => null)
  }
}

/**
 * The deliveries' queue: one job per delivery, run on the worker as the system. A delivery no longer waiting (sent
 * again, delivered, or gone with its address) does nothing, so a job given twice sends once.
 */
export const webhookQueue = defineQueue<{ deliveryId: string }>({
  name: 'webhooks.deliver',
  feature: 'webhooks',
  concurrency: 4,
  retries: WEBHOOK_RETRIES,
  backoffMs: WEBHOOK_BACKOFF_MS,
  timeoutMs: 15_000,
  handle: async (ctx, { deliveryId }, { last }) => {
    const row = await claimDelivery(ctx.db, deliveryId, ['queued'])
    if (!row) return
    const [endpoint] = await ctx.db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, row.endpointId))
    if (!endpoint) return
    if (!endpoint.enabled) {
      await recordTry(ctx, row, { ok: false, status: null, error: 'The address is switched off' }, true)
      return
    }
    if (!ctx.vault) throw new Error('Webhooks need the vault (APP_SECRET) to sign')
    const body = messageOf(row)
    const result = await postWebhook(endpoint.url, { ...seams, owner: 'webhooks', redirectMessage: webhookRedirectMessage, body, headers: { ...webhookHeaders(ctx.vault.open(endpoint.secretSealed), row.id, body), ...requestIdHeader() } })
    if (result.open) {
      // The host's breaker is open (decision 0019 point 13.8): nothing was sent, so the delivery waits as it was, its try not
      // counted, and the queue puts the job back until the breaker's time.
      await ctx.db.update(webhookDeliveries).set({ status: 'queued', attempts: row.attempts - 1 }).where(and(eq(webhookDeliveries.id, row.id), eq(webhookDeliveries.status, 'sending'), eq(webhookDeliveries.attempts, row.attempts)))
      throw result.open
    }
    await recordTry(ctx, row, result, last)
    if (!result.ok && !last) throw new Error(result.error ?? 'The webhook did not get through')
  },
  // Past its tries without a last word of its own (it stopped part way): failed, so it can be sent again.
  giveUp: async (ctx, { deliveryId }, error) => {
    const [row] = await ctx.db.update(webhookDeliveries).set({ status: 'failed', error: error instanceof Error ? error.message : 'It stopped part way', at: new Date() })
      .where(and(eq(webhookDeliveries.id, deliveryId), ne(webhookDeliveries.status, 'delivered'))).returning()
    if (row) await recordError(ctx, { ...sourceOf(row.plugin), scope: 'webhooks.deliver', error }).catch(() => null)
  }
})

/** How many of a plugin's events did not get through after all their tries, waiting to be sent again (its health). */
export async function failedWebhooksOf(db: DbOrTx, plugin: string): Promise<number> {
  const [row] = await db.select({ value: count() }).from(webhookDeliveries).where(and(eq(webhookDeliveries.plugin, plugin), eq(webhookDeliveries.status, 'failed')))
  return row?.value ?? 0
}
