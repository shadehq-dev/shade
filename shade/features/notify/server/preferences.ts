import { and, asc, eq, inArray } from 'drizzle-orm'
import * as z from 'zod'
import { requestAccountOf, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { forbidden, parseInput } from '../../../kernel/errors.ts'
import { requirePluginCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { registerAccountData } from '../../privacy/server/index.ts'
import { CHANNEL_NAME, isChannelReady, notifyChannel } from './channels.ts'
import { notifyChannelChoices } from './preferences.sql.ts'

/*
 * A person's own choice of notify channels (decision 0049 point 9.6), kept with their account. Choosing a channel
 * is their opt-in to it; a person who chose nothing gets email. Only the signed-in account of the request a plugin's account
 * route serves reads or changes their own choice (as `assignAccountRole`, decision 0011): never an id a plugin took from a
 * body, a schedule or a public route, so a plugin cannot opt someone into a channel, nor spoof their choice.
 */

/** A channel a plugin offers a person, and whether they chose it. */
export interface NotifyChannelChoice {
  /** `email`. */
  name: string
  /** The person chose it (email also when they chose nothing). */
  chosen: boolean
  /** Its provider is set up and on now; one that isn't falls back to email. */
  ready: boolean
}

const ChosenChannels = z.array(z.string().regex(CHANNEL_NAME)).max(5)

/** The plugin, its declared channels, and the request's signed-in account (`by`, its `request.account`). */
async function ownChoice(ctx: ServiceContext, by: { id: string } | null | undefined): Promise<{ declared: string[], account: string }> {
  const { params } = await requirePluginCapability(ctx, 'notify', () => forbidden({ key: 'notify.errors.pluginsOwn' }, 'Notifications are a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  const account = normalizeUuid(by?.id ?? '')
  if (!account) throw forbidden({ key: 'notify.errors.signedInOnly' }, 'Only a signed-in account chooses their channels')
  if (normalizeUuid(requestAccountOf(ctx) ?? '') !== account) throw forbidden({ key: 'notify.errors.requestAccountOnly' }, 'Only the signed-in account of this request chooses their channels')
  return { declared: declaredChannels(params), account }
}

/** The channels a plugin's `notify` capability declares (none for core's own contexts). */
export function declaredChannels(params: Record<string, unknown> | null): string[] {
  const channels = params?.['channels']
  return Array.isArray(channels) ? channels.filter((name): name is string => typeof name === 'string') : []
}

/** The channels the accounts of this address chose, in the order chosen; none means email. */
export async function chosenChannelsOf(db: DbOrTx, accountIds: readonly string[]): Promise<string[]> {
  if (!accountIds.length) return []
  const rows = await db.select({ channel: notifyChannelChoices.channel }).from(notifyChannelChoices)
    .where(inArray(notifyChannelChoices.accountId, [...accountIds])).orderBy(asc(notifyChannelChoices.chosenAt), asc(notifyChannelChoices.channel))
  return [...new Set(rows.map(row => row.channel))]
}

/**
 * The channels this plugin offers the signed-in account of the request, each with whether they chose it and whether it
 * works now. Only in the plugin's account route, for `request.account`.
 */
export async function notifyChoices(ctx: ServiceContext, by: { id: string } | null | undefined): Promise<NotifyChannelChoice[]> {
  const { declared, account } = await ownChoice(ctx, by)
  const chosen = await chosenChannelsOf(ctx.db, [account])
  const offered = declared.filter(name => notifyChannel(name))
  return Promise.all(offered.map(async name => ({
    name,
    chosen: chosen.length ? chosen.includes(name) : name === 'email',
    ready: await isChannelReady(ctx.db, name)
  })))
}

/**
 * Saves the signed-in account's choice among the channels this plugin offers: those in `channels` are chosen (their opt-in,
 * with its time; one chosen before keeps its time), the plugin's other channels are not. Channels other plugins offer
 * stay as the person chose them. A channel the plugin does not declare, or that no provider gives, is refused.
 */
export async function chooseNotifyChannels(ctx: ServiceContext, by: { id: string } | null | undefined, channels: readonly string[]): Promise<NotifyChannelChoice[]> {
  const { declared, account } = await ownChoice(ctx, by)
  const wanted = [...new Set(parseInput(ChosenChannels, channels))]
  const offered = declared.filter(name => notifyChannel(name))
  const unknown = wanted.filter(name => !offered.includes(name))
  if (unknown.length) throw forbidden({ key: 'notify.errors.notOffered', params: { channels: unknown.join(', ') } }, `Not a channel this plugin offers: ${unknown.join(', ')}`)
  await ctx.db.transaction(async (tx) => {
    const dropped = offered.filter(name => !wanted.includes(name))
    if (dropped.length) await tx.delete(notifyChannelChoices).where(and(eq(notifyChannelChoices.accountId, account), inArray(notifyChannelChoices.channel, dropped)))
    if (wanted.length) await tx.insert(notifyChannelChoices).values(wanted.map(channel => ({ accountId: account, channel }))).onConflictDoNothing()
  })
  return notifyChoices(ctx, by)
}

// Found, downloaded and erased with the person, and deleted with their account (decision 0018 point 3).
registerAccountData({
  key: 'notify-channels',
  label: 'privacy.kinds.notifyChannels',
  find: async (db, accountIds) => (await db.select().from(notifyChannelChoices).where(inArray(notifyChannelChoices.accountId, [...accountIds])).orderBy(asc(notifyChannelChoices.chosenAt)))
    .map(row => ({ channel: row.channel, chosenAt: row.chosenAt.toISOString() })),
  erase: async (db, accountIds) => (await db.delete(notifyChannelChoices).where(inArray(notifyChannelChoices.accountId, [...accountIds])).returning({ channel: notifyChannelChoices.channel })).length
})
