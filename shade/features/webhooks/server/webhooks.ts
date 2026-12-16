import { randomUUID } from 'node:crypto'
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { afterCommit, asModule, inTransaction, type ServiceContext, withDb } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { claimDelivery, deliveryPage, giveUpDelivery, settleDelivery, settleTry, shownStatus } from '../../../kernel/deliveries.ts'
import { assertUnchangedSince, conflict, notFound, parseInput, refusedAction, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { requireCapability } from '../../../kernel/modules/capabilities/index.ts'
import { installedModules } from '../../../kernel/modules/loader.ts'
import { isInstalledModuleOn } from '../../../kernel/modules/switch.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { currentRequestId } from '../../../kernel/log-context.ts'
import { postWebhook, type WebhookOptions } from '../../../kernel/post-webhook.ts'
import { webhookRedirectMessage } from '../../../kernel/webhook-addresses.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { recordError } from '../../errors/server/index.ts'
import { announceJobs, defineQueue, enqueue } from '../../../kernel/queue/queue.ts'
import { eventCatalog, eventDeclaration, subscribeAll, type EventDeclaration } from '../../../kernel/events/index.ts'
import { UpdateWebhookEndpointInput, WebhookEndpointInput, type WebhookDelivery, type WebhookDeliveryPage, type WebhookDeliveryStatus, type WebhookEndpoint, type WebhookEndpointCreated, type WebhookEvent } from '../shared/webhooks.ts'
import { generateWebhookSecret, webhookHeaders } from './signing.ts'
import { webhookDeliveries, webhookEndpoints } from './webhooks.sql.ts'
// What the delivery log keeps about people, and for how long (privacy and retention, decision 0017).
import './kept-data.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * Outgoing signed webhooks (decision 0013 point 16): modules send events, admins choose where
 * they go on the Webhooks screen, and SHADE signs, sends, retries and logs each one.
 *
 * - A module declares the events it sends in its manifest part `emits`, each with an external view (decision 0014), and
 *   sends one with `emit(ctx, 'order.paid', subject, data)`, in the transaction of the change it is about: one delivery
 *   per address that takes `<module>.order.paid`, and a job of the `webhooks.deliver` queue for each, so a delivery
 *   exists exactly when the change commits. It needs the `webhooks` capability.
 * - Admins (`packages.manage`: where the modules' data goes is the admins' to decide, as connecting a form is) add an
 *   address (https, public), pick its events, and see its signing secret once. Audited.
 * - Each message is `{ type, timestamp, data }`, signed with the Standard Webhooks spec (`signing.ts`) and sent
 *   through `postWebhook` (https only, public addresses only, no redirects, 10 seconds). A try that fails waits
 *   (`queued`) and is tried again after 1, 2, 4, 8 and 16 minutes; after the sixth it is `failed`, its error in the
 *   error log and the module's health, and the log offers Send again.
 * - The delivery log keeps what was sent, for `WEBHOOK_LOG_DAYS` by default (retention `webhook-deliveries`), and
 *   privacy finds and erases what carries a person's address (`kept-data.ts`).
 */

/** Tries after the first, and the first retry's wait (then 2, 4, 8 and 16 minutes): about half an hour in all. */
export const WEBHOOK_RETRIES = 5
export const WEBHOOK_BACKOFF_MS = 60_000
/** Deliveries per page of an address's log. */
const PAGE_SIZE = 50

/** Stand-ins for the network (tests): `postWebhook`'s seams. */
let seams: WebhookOptions = {}
export function setWebhookSeams(given: WebhookOptions): void {
  seams = given
}

/** The events each module that is on declares, as `<module>.<event>` with what it means. */
/** The request that caused the delivery (the job runs under its id), for the receiver's own logs (decision 0018 point 11.1). */
function requestIdHeader(): Record<string, string> {
  const id = currentRequestId()
  return id ? { 'X-Request-Id': id } : {}
}

/** Whether a module may send its events to webhooks: it is on and declares the `webhooks` capability. */
const moduleSends = (plugin: string) => isInstalledModuleOn(plugin) && !!installedModules().find(candidate => candidate.name === plugin)?.capabilities?.webhooks

/** Whether an event goes to webhooks (decision 0014): it has an external view, and a module's own may send it. */
const sendable = (declaration: EventDeclaration) => !!declaration.external && !declaration.immediateOnly && (!declaration.plugin || moduleSends(declaration.source))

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

/** The events an admin can send to an address. Permission `packages.manage`. */
export async function listWebhookEvents(ctx: ServiceContext): Promise<WebhookEvent[]> {
  assertCan(ctx.actor, 'packages.manage')
  return declaredEvents()
}

/**
 * The input checked: events that go to webhooks (VALIDATION names the others), and an entry's drafts only for an address
 * that takes drafts (`sendDrafts`). A change also accepts the events the address already has (`kept`), so one from a
 * module that is switched off now does not stop it being edited.
 */
function checkedInput<T extends { events: string[], sendDrafts?: boolean | undefined }>(parsed: T, kept: readonly string[] = []): T {
  const known = new Map(declaredEvents().map(event => [event.key, event]))
  const unknown = parsed.events.filter(event => !known.has(event) && !kept.includes(event))
  if (unknown.length) throw validation({ key: 'webhooks.errors.noModuleSends' }, 'No plugin that is on sends these events', unknown.map(event => ({ path: 'events', message: `No plugin that is on sends ${event}` })))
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

/** Every address, oldest first, with how its last delivery went. Permission `packages.manage`. */
export async function listWebhookEndpoints(ctx: ServiceContext): Promise<WebhookEndpoint[]> {
  assertCan(ctx.actor, 'packages.manage')
  return endpointsOf(db(ctx))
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
 * Permission `packages.manage`. VALIDATION for an address that isn't https or an event no module that is on sends.
 * Audited (`webhooks.create`).
 */
export async function createWebhookEndpoint(ctx: ServiceContext, input: z.input<typeof WebhookEndpointInput>): Promise<WebhookEndpointCreated> {
  assertCan(ctx.actor, 'packages.manage')
  const parsed = checkedInput(parseInput(WebhookEndpointInput, input))
  if (!ctx.vault) throw new Error('Webhooks need the vault (APP_SECRET) to keep their secrets')
  const secret = generateWebhookSecret()
  const id = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.insert(webhookEndpoints).values({
      url: parsed.url,
      events: parsed.events,
      description: parsed.description || null,
      enabled: parsed.enabled ?? true,
      sendDrafts: parsed.sendDrafts ?? false,
      secretSealed: ctx.vault!.seal(secret),
      createdBy: ctx.actor?.id ?? null
    }).returning({ id: webhookEndpoints.id })
    await recordAudit(withDb(ctx, tx), ctx, { action: 'webhooks.create', targetType: 'webhook', targetId: row!.id, summary: `Added a webhook address for ${parsed.events.length} event${parsed.events.length === 1 ? '' : 's'}`, meta: { host: new URL(parsed.url).host, events: parsed.events } })
    return row!.id
  })
  return { endpoint: (await endpointsOf(db(ctx), [id]))[0]!, secret }
}

/**
 * Changes an address, its events or whether it is on (the secret stays). Permission `packages.manage`. Audited
 * (`webhooks.update`). NOT_FOUND, also for one removed meanwhile; CONFLICT (`common.errors.changedMeanwhile`) when
 * `baseUpdatedAt` is sent and the address was changed since: the form sends every field, `enabled` too, and would
 * switch an address back on that another admin switched off.
 */
export async function updateWebhookEndpoint(ctx: ServiceContext, id: string, input: z.input<typeof UpdateWebhookEndpointInput>): Promise<WebhookEndpoint> {
  assertCan(ctx.actor, 'packages.manage')
  const { id: known } = await endpointRow(db(ctx), id)
  const given = parseInput(UpdateWebhookEndpointInput, input)
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Locked, and read again: it may have been changed or removed since.
    const [row] = await tx.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, known)).for('update')
    if (!row) throw notFound({ key: 'webhooks.errors.addressNotFound' }, 'Webhook address not found')
    const parsed = checkedInput(given, row.events)
    assertUnchangedSince(parsed.baseUpdatedAt, row.updatedAt)
    await tx.update(webhookEndpoints).set({ url: parsed.url, events: parsed.events, description: parsed.description || null, enabled: parsed.enabled ?? row.enabled, sendDrafts: parsed.sendDrafts ?? false, updatedAt: new Date() }).where(eq(webhookEndpoints.id, row.id))
    await recordAudit(withDb(ctx, tx), ctx, { action: 'webhooks.update', targetType: 'webhook', targetId: row.id, summary: 'Changed a webhook address', meta: { host: new URL(parsed.url).host, events: parsed.events, enabled: parsed.enabled ?? row.enabled } })
    return row
  })
  return (await endpointsOf(db(ctx), [row.id]))[0]!
}

/** Removes an address and its log. Permission `packages.manage`. Audited (`webhooks.delete`). */
export async function deleteWebhookEndpoint(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  const row = await endpointRow(db(ctx), id)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await tx.delete(webhookEndpoints).where(eq(webhookEndpoints.id, row.id))
    await recordAudit(withDb(ctx, tx), ctx, { action: 'webhooks.delete', targetType: 'webhook', targetId: row.id, summary: 'Removed a webhook address and its delivery log', meta: { host: new URL(row.url).host } })
  })
}

const toDelivery = (row: typeof webhookDeliveries.$inferSelect): WebhookDelivery => {
  return {
    id: row.id,
    event: row.event,
    // A try cut off when its worker stopped shows as queued: the queue gives it again.
    status: shownStatus(row) as WebhookDeliveryStatus,
    attempts: row.attempts,
    responseStatus: row.responseStatus,
    error: row.error,
    createdAt: toIso(row.createdAt),
    at: toIso(row.at)
  }
}

/** An address's delivery log, newest first, 50 a page. Permission `packages.manage`. */
export async function listWebhookDeliveries(ctx: ServiceContext, endpointId: string, page = 1): Promise<WebhookDeliveryPage> {
  assertCan(ctx.actor, 'packages.manage')
  const row = await endpointRow(db(ctx), endpointId)
  const { rows, total } = await deliveryPage(db(ctx), webhookDeliveries, db(ctx).select().from(webhookDeliveries).$dynamic(), eq(webhookDeliveries.endpointId, row.id), page, PAGE_SIZE)
  return { items: rows.map(toDelivery), total }
}

/**
 * Sends a delivery that did not get through again, from its first try: back to `queued` with a new job. Permission
 * `packages.manage`. NOT_FOUND for an unknown delivery; CONFLICT unless it failed. Audited (`webhooks.resend`).
 */
export async function resendWebhookDelivery(ctx: ServiceContext, endpointId: string, deliveryId: string): Promise<WebhookDelivery> {
  assertCan(ctx.actor, 'packages.manage')
  const endpoint = await endpointRow(db(ctx), endpointId)
  const key = normalizeUuid(deliveryId)
  const [delivery] = key ? await db(ctx).select().from(webhookDeliveries).where(and(eq(webhookDeliveries.id, key), eq(webhookDeliveries.endpointId, endpoint.id))) : []
  if (!delivery) throw notFound({ key: 'webhooks.errors.deliveryNotFound' }, 'Delivery not found')
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [queued] = await tx.update(webhookDeliveries).set({ status: 'queued', attempts: 0, error: null, responseStatus: null, at: new Date() })
      .where(and(eq(webhookDeliveries.id, delivery.id), eq(webhookDeliveries.status, 'failed'))).returning()
    if (!queued) throw conflict(delivery.status === 'delivered' ? 'This event was delivered already' : 'This event is still being sent')
    await enqueue(tx, webhookQueue, { deliveryId: queued.id })
    await recordAudit(withDb(ctx, tx), ctx, { action: 'webhooks.resend', targetType: 'webhook', targetId: endpoint.id, summary: `Sent the event ${queued.event} to a webhook address again`, meta: { delivery: queued.id, event: queued.event } })
    return queued
  })
  announceJobs(ctx)
  return toDelivery(row)
}

/**
 * Whether a module may send its events to the webhooks now. Only the webhooks capability's own refusal (an optional one
 * left off) means its events go nowhere; any other failure of the check is thrown, so the delivery is tried again and
 * recorded as failed instead of dropped.
 */
async function maySend(ctx: ServiceContext): Promise<boolean> {
  try {
    await requireCapability(ctx, 'webhooks')
    return true
  } catch (error) {
    if (refusedAction(error) === 'capability.webhooks') return false
    throw error
  }
}

/**
 * The webhooks hear every event with an external view (decision 0014 point 6): durably, in that view, on the worker. Each
 * address that takes it gets one delivery, logged, signed and resent as before; a module's event only while it may send
 * (on, with `webhooks` active); an entry's drafts only to an address that takes drafts. Delivered twice, it writes no
 * second delivery (one per address and event).
 */
subscribeAll('webhooks.send', declaration => !!declaration.external, async (ctx, event) => {
  const declaration = eventDeclaration(event.name)
  if (!declaration || !sendable(declaration)) return
  if (declaration.plugin && !await maySend(asModule(ctx, declaration.source))) return
  const endpoints = await db(ctx).select({ id: webhookEndpoints.id }).from(webhookEndpoints)
    .where(and(eq(webhookEndpoints.enabled, true), sql`${webhookEndpoints.events} ? ${event.name}`, declaration.externalOptIn ? eq(webhookEndpoints.sendDrafts, true) : undefined))
  if (!endpoints.length) return
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    for (const endpoint of endpoints) {
      const [delivery] = await tx.insert(webhookDeliveries)
        .values({ id: randomUUID(), endpointId: endpoint.id, module: declaration.source, event: event.name, payload: (event.data ?? null) as object, status: 'queued', eventId: event.id })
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
  wants: own(async (db, name) => (await db.select({ id: webhookEndpoints.id }).from(webhookEndpoints).where(and(eq(webhookEndpoints.enabled, true), sql`${webhookEndpoints.events} ? ${name}`)).limit(1)).length > 0)
})

/** Where a failed delivery is recorded: its module's, or the webhooks' own for a core feature's event. */
const sourceOf = (source: string) => (installedModules().some(plugin => plugin.name === source) ? { source: `package:${source}` as const, plugin: source } : { source: 'api' as const })

/** The message a delivery sends: its event, when it happened and the module's data. */
const messageOf = (row: typeof webhookDeliveries.$inferSelect) => JSON.stringify({ type: row.event, timestamp: row.createdAt.toISOString(), data: row.payload })

/** Records how a try went (`settleTry`), and a delivery that failed on its last try in the error log. */
async function recordTry(ctx: ServiceContext, row: typeof webhookDeliveries.$inferSelect, result: { ok: boolean, status: number | null, error: string | null }, last: boolean): Promise<void> {
  if (await settleTry(db(ctx), webhookDeliveries, row, result, last) === 'failed') {
    await recordError(ctx, { ...sourceOf(row.module), scope: 'webhooks.deliver', error: new Error(`The webhook event ${row.event} did not get through: ${result.error ?? 'no answer'}`) }).catch(() => null)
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
    const row = await claimDelivery(db(ctx), webhookDeliveries, deliveryId, ['queued'])
    if (!row) return
    const [endpoint] = await db(ctx).select().from(webhookEndpoints).where(eq(webhookEndpoints.id, row.endpointId))
    if (!endpoint) return
    if (!endpoint.enabled) {
      await recordTry(ctx, row, { ok: false, status: null, error: 'The address is switched off' }, true)
      return
    }
    if (!ctx.vault) throw new Error('Webhooks need the vault (APP_SECRET) to sign')
    const body = messageOf(row)
    const result = await postWebhook(endpoint.url, { ...seams, owner: 'webhooks', redirectMessage: webhookRedirectMessage, body, headers: { ...webhookHeaders(ctx.vault.open(endpoint.secretSealed), row.id, body), ...requestIdHeader() } })
    if (result.open) {
      // The host's breaker is open (decision 0018 point 13.8): nothing was sent, so the delivery waits as it was, its try not
      // counted, and the queue puts the job back until the breaker's time.
      await settleDelivery(db(ctx), webhookDeliveries, eq(webhookDeliveries.id, row.id), { status: 'queued', attempts: row.attempts - 1 }, { attempts: row.attempts })
      throw result.open
    }
    await recordTry(ctx, row, result, last)
    if (!result.ok && !last) throw new Error(result.error ?? 'The webhook did not get through')
  },
  // Past its tries without a last word of its own (it stopped part way): failed, so it can be sent again.
  giveUp: async (ctx, { deliveryId }, error) => {
    const row = await giveUpDelivery(db(ctx), webhookDeliveries, deliveryId, error)
    if (row) await recordError(ctx, { ...sourceOf(row.module), scope: 'webhooks.deliver', error }).catch(() => null)
  }
})

/** How many of a module's events did not get through after all their tries, waiting to be sent again (its health). */
export async function failedWebhooksOf(ctx: DataContext, plugin: string): Promise<number> {
  const [row] = await db(ctx).select({ value: count() }).from(webhookDeliveries).where(and(eq(webhookDeliveries.module, plugin), eq(webhookDeliveries.status, 'failed')))
  return row?.value ?? 0
}
