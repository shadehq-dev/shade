import { randomUUID } from 'node:crypto'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { afterCommit, inTransaction, type ServiceContext, withDb } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { claimDelivery, deliveryPage, giveUpDelivery, settleDelivery, settleTry, shownStatus } from '../../../../kernel/deliveries.ts'
import { assertUnchangedSince, conflict, forbidden, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { requireModuleCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { normalizeUuid, toIso } from '../../../../kernel/service-helpers.ts'
import { postWebhook, type WebhookOptions } from '../../../../kernel/post-webhook.ts'
import { webhookRedirectMessage } from '../../../../kernel/webhook-addresses.ts'
import { recordError } from '../../../errors/errors/server/index.ts'
import { announceJobs, defineQueue, enqueue } from '../../../../kernel/queue/queue.ts'
import { generateWebhookSecret, webhookHeaders } from '../../../../kernel/post-webhook.ts'
import { ChannelInput, ChannelMessage, UpdateChannelInput, type Channel, type ChannelCreated, type ChannelDelivery, type ChannelDeliveryPage, type ChannelDeliveryStatus, type ChannelKind, type ChannelTransport } from '../shared/channels.ts'
import { ChannelsParamsSchema } from '../shared/capability.ts'
import { channelDeliveries, channels } from './channels.sql.ts'
import { discordBody, matrixBody, slackBody, webhookBody } from './format.ts'
// What the delivery log keeps about people, and for how long (privacy and retention, decision 0017).
import './kept-data.ts'
import { db } from './data.ts'

/*
 * Channels (decision 0013): the team's chats (a Slack or Discord channel, a Matrix room, a generic webhook) that
 * modules' messages go to. Core owns the transport; a module owns its message.
 *
 * - A module declares the kinds of message it sends in its `channels` capability (`{ kinds: { submission: '…' } }`)
 *   and sends one with `sendChannelMessage(ctx, 'submission', message)`, in the transaction of the change it is about:
 *   one delivery per channel that takes `<module>.<kind>`, and a job of the `channels.deliver` queue for each.
 * - Admins (`packages.manage`, as for webhooks: where the modules' data goes is theirs to decide) add a channel, pick its
 *   kinds and may send it a test message. Its secret (a Slack or Discord address, a Matrix token, a webhook's signing
 *   secret) is sealed with the vault; a webhook's is shown once. Audited.
 * - Each try draws the message for its chat (`format.ts`) and sends it through `postWebhook` (https only, public
 *   addresses only, no redirects, 10 seconds, the `channels` breaker per host). A try that fails waits and is tried
 *   again after 1, 2, 4, 8 and 16 minutes; after the sixth it is `failed`, in the error log, and the log offers Send again.
 */

export const CHANNEL_RETRIES = 5
export const CHANNEL_BACKOFF_MS = 60_000
const PAGE_SIZE = 50
/** The kind of a test message an admin sends from the Channels screen. */
const TEST_KIND = 'test'

let seams: WebhookOptions = {}
/** Stand-ins for the network (tests): `postWebhook`'s seams. */
export function setChannelSeams(given: WebhookOptions): void {
  seams = given
}

/** The kinds a module that is on declares in its `channels` capability. */
function declaredKinds(): ChannelKind[] {
  return installedModules()
    .filter(plugin => isInstalledModuleOn(plugin.name) && plugin.capabilities?.channels)
    .flatMap((plugin) => {
      const params = ChannelsParamsSchema.safeParse(plugin.capabilities!.channels)
      return params.success ? Object.entries(params.data.kinds).map(([kind, description]) => ({ key: `${plugin.name}.${kind}`, plugin: plugin.name, description })) : []
    })
    .sort((a, b) => a.key.localeCompare(b.key))
}

/** The kinds an admin can send to a channel. Permission `packages.manage`. */
export async function listChannelKinds(ctx: ServiceContext): Promise<ChannelKind[]> {
  assertCan(ctx.actor, 'packages.manage')
  return declaredKinds()
}

/**
 * The kinds checked: only those a module that is on declares (VALIDATION names the others), each once, sorted. A change
 * also accepts the kinds the channel already has (`kept`), so one from a module that is switched off now does not stop it being edited.
 */
function checkedKinds(kinds: string[], kept: readonly string[] = []): string[] {
  const known = new Set([...declaredKinds().map(kind => kind.key), ...kept])
  const unknown = kinds.filter(kind => !known.has(kind))
  if (unknown.length) throw validation({ key: 'channels.errors.noModuleSends' }, 'No plugin that is on sends these kinds', unknown.map(kind => ({ path: 'kinds', message: `No plugin that is on sends ${kind}` })))
  return [...new Set(kinds)].sort()
}

/** What a channel shows of where it sends: never a secret. */
function targetOf(transport: ChannelTransport, target: Record<string, string>): string {
  if (transport === 'matrix') return `${target.room} (${target.server})`
  if (transport === 'webhook') return target.url!
  return target.host!
}

async function channelsOf(db: DbOrTx, ids?: readonly string[]): Promise<Channel[]> {
  const rows = await db.select().from(channels).where(ids ? inArray(channels.id, [...ids]) : undefined).orderBy(channels.createdAt)
  if (!rows.length) return []
  const last = await db.selectDistinctOn([channelDeliveries.channelId], { channelId: channelDeliveries.channelId, status: channelDeliveries.status, at: channelDeliveries.at })
    .from(channelDeliveries).where(inArray(channelDeliveries.channelId, rows.map(row => row.id)))
    .orderBy(channelDeliveries.channelId, desc(channelDeliveries.createdAt))
  const lastOf = new Map(last.map(row => [row.channelId, { status: row.status as ChannelDeliveryStatus, at: toIso(row.at) }]))
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    transport: row.transport as ChannelTransport,
    target: targetOf(row.transport as ChannelTransport, row.target),
    ...(row.transport === 'matrix' ? { matrix: { server: row.target.server!, room: row.target.room! } } : {}),
    kinds: row.kinds,
    enabled: row.enabled,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    lastDelivery: lastOf.get(row.id) ?? null
  }))
}

/** Every channel, oldest first, with how its last delivery went. Permission `packages.manage`. */
export async function listChannels(ctx: ServiceContext): Promise<Channel[]> {
  assertCan(ctx.actor, 'packages.manage')
  return channelsOf(db(ctx))
}

async function channelRow(db: DbOrTx, id: string) {
  const key = normalizeUuid(id)
  const [row] = key ? await db.select().from(channels).where(eq(channels.id, key)) : []
  if (!row) throw notFound({ key: 'channels.errors.channelNotFound' }, 'Channel not found')
  return row
}

/** Where a channel sends, split into what may be shown (`target`) and its secret. */
function storedTarget(input: z.infer<typeof ChannelInput>): { target: Record<string, string>, secret: string } {
  switch (input.transport) {
    case 'slack':
    case 'discord':
      return { target: { host: new URL(input.url).host }, secret: input.url }
    case 'matrix':
      return { target: { server: input.server.replace(/\/+$/, ''), room: input.room }, secret: input.token }
    case 'webhook':
      return { target: { url: input.url }, secret: generateWebhookSecret() }
  }
}

const auditMeta = (transport: string, target: Record<string, string>, kinds: string[]) => ({ transport, host: target.host ?? new URL(target.url ?? target.server!).host, kinds })

/**
 * Adds a channel with its kinds. Its secret is sealed with the vault; a webhook's new signing secret is given back this
 * once. Permission `packages.manage`. VALIDATION for an address that isn't https or a kind no module that is on sends.
 * Audited (`channels.create`).
 */
export async function createChannel(ctx: ServiceContext, input: z.input<typeof ChannelInput>): Promise<ChannelCreated> {
  assertCan(ctx.actor, 'packages.manage')
  const parsed = parseInput(ChannelInput, input)
  const kinds = checkedKinds(parsed.kinds)
  if (!ctx.vault) throw new Error('Channels need the vault (APP_SECRET) to keep their secrets')
  const { target, secret } = storedTarget(parsed)
  const id = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.insert(channels).values({ name: parsed.name, transport: parsed.transport, target, kinds, secretSealed: ctx.vault!.seal(secret), enabled: parsed.enabled ?? true, createdBy: ctx.actor?.id ?? null })
      .returning({ id: channels.id })
    await recordAudit(withDb(ctx, tx), ctx, { action: 'channels.create', targetType: 'channel', targetId: row!.id, summary: `Added the ${parsed.transport} channel ${parsed.name}`, meta: auditMeta(parsed.transport, target, kinds) })
    return row!.id
  })
  return { channel: (await channelsOf(db(ctx), [id]))[0]!, secret: parsed.transport === 'webhook' ? secret : null }
}

/**
 * Changes a channel's name, kinds, where it sends or whether it is on; its transport stays, and a secret left out stays
 * as it was (a webhook's signing secret always does). Permission `packages.manage`. Audited (`channels.update`).
 * NOT_FOUND, also for one removed meanwhile; CONFLICT (`common.errors.changedMeanwhile`) when it changed since
 * `baseUpdatedAt`.
 */
export async function updateChannel(ctx: ServiceContext, id: string, input: z.input<typeof UpdateChannelInput>): Promise<Channel> {
  assertCan(ctx.actor, 'packages.manage')
  const { id: known } = await channelRow(db(ctx), id)
  const parsed = parseInput(UpdateChannelInput, input)
  if (!ctx.vault) throw new Error('Channels need the vault (APP_SECRET) to keep their secrets')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.select().from(channels).where(eq(channels.id, known)).for('update')
    if (!row) throw notFound({ key: 'channels.errors.channelNotFound' }, 'Channel not found')
    const kinds = checkedKinds(parsed.kinds, row.kinds)
    assertUnchangedSince(parsed.baseUpdatedAt, row.updatedAt)
    if (row.transport !== parsed.transport) throw validation({ key: 'channels.errors.transportStays' }, 'A channel keeps its kind of chat: add a new channel instead', [{ path: 'transport', message: 'A channel keeps its kind of chat', key: 'channels.errors.transportStays' }])
    let target = row.target
    let secretSealed = row.secretSealed
    if ((parsed.transport === 'slack' || parsed.transport === 'discord') && parsed.url) {
      target = { host: new URL(parsed.url).host }
      secretSealed = ctx.vault!.seal(parsed.url)
    }
    if (parsed.transport === 'matrix') {
      target = { server: parsed.server.replace(/\/+$/, ''), room: parsed.room }
      if (parsed.token) secretSealed = ctx.vault!.seal(parsed.token)
    }
    if (parsed.transport === 'webhook') target = { url: parsed.url }
    const enabled = parsed.enabled ?? row.enabled
    await tx.update(channels).set({ name: parsed.name, kinds, target, secretSealed, enabled, updatedAt: new Date() }).where(eq(channels.id, row.id))
    await recordAudit(withDb(ctx, tx), ctx, { action: 'channels.update', targetType: 'channel', targetId: row.id, summary: `Changed the channel ${parsed.name}`, meta: { ...auditMeta(row.transport, target, kinds), enabled } })
  })
  return (await channelsOf(db(ctx), [known]))[0]!
}

/** Removes a channel and its log. Permission `packages.manage`. Audited (`channels.delete`). */
export async function deleteChannel(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  const row = await channelRow(db(ctx), id)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await tx.delete(channels).where(eq(channels.id, row.id))
    await recordAudit(withDb(ctx, tx), ctx, { action: 'channels.delete', targetType: 'channel', targetId: row.id, summary: `Removed the channel ${row.name} and its delivery log`, meta: { transport: row.transport } })
  })
}

/** Queues one delivery of `message` to each channel, in the caller's transaction, and wakes the queue after it commits. */
async function queueDeliveries(ctx: ServiceContext, channelIds: string[], plugin: string, kind: string, message: ChannelMessage): Promise<string[]> {
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const ids: string[] = []
    for (const channelId of channelIds) {
      const [delivery] = await tx.insert(channelDeliveries).values({ id: randomUUID(), channelId, module: plugin, kind, message, status: 'queued' }).returning({ id: channelDeliveries.id })
      await enqueue(tx, channelQueue, { deliveryId: delivery!.id })
      ids.push(delivery!.id)
    }
    await afterCommit(ctx, () => announceJobs(ctx))
    return ids
  })
}

/**
 * Sends an admin's test message to a channel, whether or not it is on, so they see it arrive. Permission
 * `packages.manage`. Audited (`channels.test`).
 */
export async function sendTestMessage(ctx: ServiceContext, id: string): Promise<ChannelDelivery> {
  assertCan(ctx.actor, 'packages.manage')
  const row = await channelRow(db(ctx), id)
  const parsed: ChannelMessage = {
    title: 'A test message from SHADE',
    text: `The channel ${row.name} works: the messages it takes will arrive here.`,
    status: 'info',
    ...(ctx.adminUrl ? { link: { label: 'Channels', url: `${ctx.adminUrl.replace(/\/+$/, '')}/channels` } } : {})
  }
  const [deliveryId] = await inTransaction(ctx, async (inTx) => {
    const ids = await queueDeliveries(inTx, [row.id], 'core', TEST_KIND, parsed)
    await recordAudit(inTx, ctx, { action: 'channels.test', targetType: 'channel', targetId: row.id, summary: `Sent a test message to the channel ${row.name}` })
    return ids
  })
  const [delivery] = await db(ctx).select().from(channelDeliveries).where(eq(channelDeliveries.id, deliveryId!))
  return toDelivery(delivery!)
}

/**
 * A module's message to the team's chats (decision 0013): one delivery to each channel that is on and takes
 * `<module>.<kind>`, sent after the caller's change commits; none when no channel takes it. Needs the `channels`
 * capability with `kind` declared in it (VALIDATION otherwise). Gives how many channels it goes to.
 */
export async function sendChannelMessage(ctx: ServiceContext, kind: string, message: z.input<typeof ChannelMessage>): Promise<{ channels: number }> {
  const { plugin, params } = await requireModuleCapability(ctx, 'channels', () => forbidden({ key: 'channels.errors.modulesOwn' }, 'Channel messages are a module\'s own: use the context SHADE gave the module\'s code'))
  const declared = ChannelsParamsSchema.parse(params).kinds
  if (!Object.hasOwn(declared, kind)) throw validation({ key: 'channels.errors.kindNotDeclared' }, `The module does not declare the channel message kind ${kind}`, [{ path: 'kind', message: `Not in its channels capability: ${kind}` }])
  const parsed = parseInput(ChannelMessage, message)
  const full = `${plugin}.${kind}`
  const taking = await db(ctx).select({ id: channels.id }).from(channels).where(and(eq(channels.enabled, true), sql`${channels.kinds} ? ${full}`))
  if (!taking.length) return { channels: 0 }
  await queueDeliveries(ctx, taking.map(row => row.id), plugin, full, parsed)
  return { channels: taking.length }
}

function toDelivery(row: typeof channelDeliveries.$inferSelect): ChannelDelivery {
  const message = row.message as ChannelMessage
  return {
    id: row.id,
    kind: row.kind,
    title: message.title,
    status: shownStatus(row) as ChannelDeliveryStatus,
    attempts: row.attempts,
    responseStatus: row.responseStatus,
    error: row.error,
    createdAt: toIso(row.createdAt),
    at: toIso(row.at)
  }
}

/** A channel's delivery log, newest first, 50 a page. Permission `packages.manage`. */
export async function listChannelDeliveries(ctx: ServiceContext, channelId: string, page = 1): Promise<ChannelDeliveryPage> {
  assertCan(ctx.actor, 'packages.manage')
  const row = await channelRow(db(ctx), channelId)
  const { rows, total } = await deliveryPage(db(ctx), channelDeliveries, db(ctx).select().from(channelDeliveries).$dynamic(), eq(channelDeliveries.channelId, row.id), page, PAGE_SIZE)
  return { items: rows.map(toDelivery), total }
}

/**
 * Sends a message that did not get through again, from its first try. Permission `packages.manage`. NOT_FOUND for an
 * unknown delivery; CONFLICT unless it failed. Audited (`channels.resend`).
 */
export async function resendChannelDelivery(ctx: ServiceContext, channelId: string, deliveryId: string): Promise<ChannelDelivery> {
  assertCan(ctx.actor, 'packages.manage')
  const channel = await channelRow(db(ctx), channelId)
  const key = normalizeUuid(deliveryId)
  const [delivery] = key ? await db(ctx).select().from(channelDeliveries).where(and(eq(channelDeliveries.id, key), eq(channelDeliveries.channelId, channel.id))) : []
  if (!delivery) throw notFound({ key: 'channels.errors.deliveryNotFound' }, 'Delivery not found')
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [queued] = await tx.update(channelDeliveries).set({ status: 'queued', attempts: 0, error: null, responseStatus: null, at: new Date() })
      .where(and(eq(channelDeliveries.id, delivery.id), eq(channelDeliveries.status, 'failed'))).returning()
    if (!queued) throw conflict(delivery.status === 'delivered' ? 'This message was delivered already' : 'This message is still being sent')
    await enqueue(tx, channelQueue, { deliveryId: queued.id })
    await recordAudit(withDb(ctx, tx), ctx, { action: 'channels.resend', targetType: 'channel', targetId: channel.id, summary: `Sent a ${queued.kind} message to the channel ${channel.name} again`, meta: { delivery: queued.id, kind: queued.kind } })
    return queued
  })
  announceJobs(ctx)
  return toDelivery(row)
}

/** Where a failed delivery is recorded: its module's, or the API's for a test message. */
const sourceOf = (plugin: string) => (installedModules().some(candidate => candidate.name === plugin) ? { source: `package:${plugin}` as const, plugin } : { source: 'api' as const })

/** One try's request: the address, the method, the body in the chat's syntax and its headers. */
export function requestFor(channel: typeof channels.$inferSelect, secret: string, delivery: typeof channelDeliveries.$inferSelect): { url: string, method: 'POST' | 'PUT', body: string, headers: Record<string, string> } {
  const message = delivery.message as ChannelMessage
  const json = { 'content-type': 'application/json' }
  switch (channel.transport as ChannelTransport) {
    case 'slack':
      return { url: secret, method: 'POST', body: JSON.stringify(slackBody(message)), headers: json }
    case 'discord':
      return { url: secret, method: 'POST', body: JSON.stringify(discordBody(message)), headers: json }
    case 'matrix':
      // The delivery's id is the transaction id: a try sent twice posts once (the Matrix client-server API).
      return { url: `${channel.target.server}/_matrix/client/v3/rooms/${encodeURIComponent(channel.target.room!)}/send/m.room.message/${delivery.id}`, method: 'PUT', body: JSON.stringify(matrixBody(message)), headers: { ...json, authorization: `Bearer ${secret}` } }
    case 'webhook': {
      const body = JSON.stringify(webhookBody(delivery.kind, delivery.createdAt, message))
      return { url: channel.target.url!, method: 'POST', body, headers: webhookHeaders(secret, delivery.id, body) }
    }
  }
}

async function recordTry(ctx: ServiceContext, row: typeof channelDeliveries.$inferSelect, result: { ok: boolean, status: number | null, error: string | null }, last: boolean): Promise<void> {
  if (await settleTry(db(ctx), channelDeliveries, row, result, last) === 'failed') {
    await recordError(ctx, { ...sourceOf(row.module), scope: 'channels.deliver', error: new Error(`The ${row.kind} message did not get through to its channel: ${result.error ?? 'no answer'}`) }).catch(() => null)
  }
}

/**
 * The deliveries' queue: one job per delivery, on the worker as the system. A delivery no longer waiting (sent again,
 * delivered, or gone with its channel) does nothing, so a job given twice sends once.
 */
export const channelQueue = defineQueue<{ deliveryId: string }>({
  name: 'channels.deliver',
  feature: 'channels',
  concurrency: 4,
  retries: CHANNEL_RETRIES,
  backoffMs: CHANNEL_BACKOFF_MS,
  timeoutMs: 15_000,
  handle: async (ctx, { deliveryId }, { last }) => {
    const row = await claimDelivery(db(ctx), channelDeliveries, deliveryId, ['queued'])
    if (!row) return
    const [channel] = await db(ctx).select().from(channels).where(eq(channels.id, row.channelId))
    if (!channel) return
    // A test message goes to a channel that is off too: the admin asked for it.
    if (!channel.enabled && row.kind !== TEST_KIND) {
      await recordTry(ctx, row, { ok: false, status: null, error: 'The channel is switched off' }, true)
      return
    }
    if (!ctx.vault) throw new Error('Channels need the vault (APP_SECRET) to send')
    const request = requestFor(channel, ctx.vault.open(channel.secretSealed), row)
    const result = await postWebhook(request.url, { ...seams, owner: 'channels', method: request.method, redirectMessage: webhookRedirectMessage, body: request.body, headers: request.headers })
    if (result.open) {
      // The host's breaker is open (decision 0018 point 13.8): nothing was sent, so the try is not counted.
      await settleDelivery(db(ctx), channelDeliveries, eq(channelDeliveries.id, row.id), { status: 'queued', attempts: row.attempts - 1 }, { attempts: row.attempts })
      throw result.open
    }
    await recordTry(ctx, row, result, last)
    if (!result.ok && !last) throw new Error(result.error ?? 'The message did not get through')
  },
  giveUp: async (ctx, { deliveryId }, error) => {
    const row = await giveUpDelivery(db(ctx), channelDeliveries, deliveryId, error)
    if (row) await recordError(ctx, { ...sourceOf(row.module), scope: 'channels.deliver', error }).catch(() => null)
  }
})
