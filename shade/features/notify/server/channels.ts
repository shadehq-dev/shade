import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { createRegistry } from '../../../kernel/registry.ts'
import type { EmailMessage } from '../../email/server/index.ts'
import { providerStatus } from '../../providers/server/index.ts'

/*
 * Notify's channels (decision 0049 point 9.6): the ways a notification reaches a person. Each channel names the
 * provider behind it in the provider registry (`registerProviderSetup`: email, later an SMS or WhatsApp provider with
 * its first plugin), and is usable only while that provider is ready (configured and on). Email is the first channel
 * (`email-channel.ts`), the one a person needs no opt-in for: the plugin writes to the address they gave it. Every other
 * channel needs the person's own opt-in (`preferences.ts`), and is used only for a person who chose it.
 */

/** Whom a channel reaches: the person a plugin addressed, by the address they gave it. */
export interface NotifyPerson {
  email: string
}

/** One message on its way through one channel. */
export interface ChannelDelivery {
  /** The plugin the message is from (its source in the channel's log). */
  plugin: string
  /** The person's address on this channel (`NotifyChannel.addressOf`). */
  to: string
  subject: string
  text: string
  replyTo?: string
  /** Only with a message sent at once, and only on a channel that carries files. */
  attachments?: z.input<typeof EmailMessage>['attachments']
}

/** How a channel answered: sent, or not and why (a blocked address, the day's limit). */
export type ChannelOutcome = 'sent' | 'suppressed' | 'limited'

export interface NotifyChannel {
  /** `email`; a plugin's capability names it in `notify.channels`. Lowercase letters, digits and `-`. */
  name: string
  /** The provider behind it, by its name in the provider registry: the channel is usable while that one is ready. */
  provider: string
  /** Whether a person must opt in before it is used for them (every channel but email). */
  needsOptIn: boolean
  /** The person's address on this channel, or null when it can't reach them. */
  addressOf: (person: NotifyPerson) => string | null
  /** Sends; throws a ShadeError when it refuses (not set up, an odd message): the notification fails visibly. */
  send: (ctx: ServiceContext, delivery: ChannelDelivery) => Promise<ChannelOutcome>
}

/** A channel's name, as a capability declares it. */
export const CHANNEL_NAME = /^[a-z][a-z0-9-]{0,39}$/

const channels = createRegistry<NotifyChannel>('notify channel', 'replace')

/** Adds a channel (email's own module; later a provider's). Registering a name again replaces it. */
export function registerNotifyChannel(channel: NotifyChannel): void {
  if (!CHANNEL_NAME.test(channel.name)) throw new Error(`A notify channel's name is lowercase letters, digits and -: "${channel.name}"`)
  channels.register(channel.name, channel)
}

/** Removes a channel (tests). */
export function unregisterNotifyChannel(name: string): void {
  channels.unregister(name)
}

export function notifyChannel(name: string): NotifyChannel | undefined {
  return channels.get(name)
}

export function notifyChannelNames(): string[] {
  return channels.names()
}

/** Whether a channel is registered and its provider ready now. */
export async function isChannelReady(db: DbOrTx, name: string): Promise<boolean> {
  const channel = channels.get(name)
  return !!channel && (await providerStatus(db, channel.provider)).ready
}
