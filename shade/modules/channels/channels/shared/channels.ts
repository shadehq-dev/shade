import * as z from 'zod'
import { BaseUpdatedAt } from '../../../../kernel/common.ts'

/*
 * Channels (decision 0013): the team's chats an admin adds on the Channels screen (a Slack or Discord channel, a Matrix
 * room, or a generic webhook), the message kinds modules send there, and each channel's delivery log. Core owns the
 * transport; a module owns its message, as a structure core draws in each chat's own way. Browser-safe.
 */

/** How a channel is reached. */
export const CHANNEL_TRANSPORTS = ['slack', 'discord', 'matrix', 'webhook'] as const
export type ChannelTransport = typeof CHANNEL_TRANSPORTS[number]

/** A full message kind, `<module>.<kind>`, such as `forms.submission`. */
export const ChannelKindKey = z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/).max(81)

const httpsAddress = z.string().trim().url().max(2000).refine(url => url.startsWith('https://'), 'The address must start with https://')

/** What every channel has: its name on the screen, the kinds it takes, and whether it is on. */
const ChannelBase = {
  name: z.string().trim().min(1).max(80),
  kinds: z.array(ChannelKindKey).min(1).max(100),
  enabled: z.boolean().optional()
}

/**
 * Where each transport sends. A Slack or Discord channel is its incoming webhook's address, which is a secret: whoever
 * has it can post. A Matrix room is its server, the room's id (`!abc:example.org`) and a bot account's access token. A
 * generic webhook is an address; SHADE signs its messages with a secret of its own, shown once.
 */
const SlackTarget = z.strictObject({ transport: z.literal('slack'), url: httpsAddress })
const DiscordTarget = z.strictObject({ transport: z.literal('discord'), url: httpsAddress })
const MatrixTarget = z.strictObject({
  transport: z.literal('matrix'),
  server: httpsAddress,
  room: z.string().trim().regex(/^![^:\s]+:[^\s]+$/, 'A room id looks like !abc:example.org').max(255),
  token: z.string().trim().min(1).max(1000)
})
const WebhookTarget = z.strictObject({ transport: z.literal('webhook'), url: httpsAddress })

/** A new channel. */
export const ChannelInput = z.discriminatedUnion('transport', [
  SlackTarget.extend(ChannelBase),
  DiscordTarget.extend(ChannelBase),
  MatrixTarget.extend(ChannelBase),
  WebhookTarget.extend(ChannelBase)
])

/**
 * A change to a channel, with its `updatedAt` as the form loaded it. Its transport stays; a secret left out (a Slack
 * or Discord address, a Matrix token) stays as it is.
 */
export const UpdateChannelInput = z.discriminatedUnion('transport', [
  SlackTarget.extend({ ...ChannelBase, url: httpsAddress.optional(), baseUpdatedAt: BaseUpdatedAt }),
  DiscordTarget.extend({ ...ChannelBase, url: httpsAddress.optional(), baseUpdatedAt: BaseUpdatedAt }),
  MatrixTarget.extend({ ...ChannelBase, token: z.string().trim().min(1).max(1000).optional(), baseUpdatedAt: BaseUpdatedAt }),
  WebhookTarget.extend({ ...ChannelBase, baseUpdatedAt: BaseUpdatedAt })
])

/** How a message looks: `compact`, its title and link on one line; `detailed`, every part of it. */
export const CHANNEL_LAYOUTS = ['compact', 'detailed'] as const
/** A colour chats show beside a detailed message. */
export const CHANNEL_STATUSES = ['info', 'success', 'warning', 'danger'] as const

const ShortText = (max: number) => z.string().trim().min(1).max(max)
const MessageField = z.strictObject({ label: ShortText(60), value: ShortText(200) })

/**
 * A module's message (decision 0013): plain text in parts, which core draws in each chat's syntax (Slack blocks,
 * Discord embeds, Matrix HTML) and sends as it is to a generic webhook. Never markup: core escapes every part.
 */
export const ChannelMessage = z.strictObject({
  layout: z.enum(CHANNEL_LAYOUTS).optional(),
  title: ShortText(200),
  text: ShortText(1000).optional(),
  status: z.enum(CHANNEL_STATUSES).optional(),
  fields: z.array(MessageField).max(10).optional(),
  sections: z.array(z.strictObject({ title: ShortText(200).optional(), text: ShortText(1000).optional(), fields: z.array(MessageField).max(10).optional() })).max(5).optional(),
  link: z.strictObject({ label: ShortText(60), url: z.string().trim().url().max(2000).refine(url => /^https?:\/\//.test(url), 'A link starts with https:// or http://') }).optional()
})
export type ChannelMessage = z.infer<typeof ChannelMessage>

/** A kind of message a channel can take: one a module that is on declares. */
export interface ChannelKind {
  /** Its full name, `<module>.<kind>`. */
  key: string
  plugin: string
  /** What it is about, in the module's words (English). */
  description: string
}

/** A channel as the screen shows it: never its secrets. */
export interface Channel {
  id: string
  name: string
  transport: ChannelTransport
  /** Where it sends, without a secret: a Slack or Discord host, a Matrix server and room, a webhook's address. */
  target: string
  /** A Matrix channel's server and room, for its form. */
  matrix?: { server: string, room: string }
  kinds: string[]
  enabled: boolean
  createdAt: string
  /** When it was last changed: a change sends it back as `baseUpdatedAt`. */
  updatedAt: string
  /** The last delivery's status, or null before the first. */
  lastDelivery: { status: ChannelDeliveryStatus, at: string } | null
}

export interface ChannelCreated {
  channel: Channel
  /** A generic webhook's signing secret (`whsec_…`), shown this once; null for the others. */
  secret: string | null
}

/** `queued` waits for a try (the first, or the next after a failed one); `failed` ran out of tries. */
export type ChannelDeliveryStatus = 'queued' | 'sending' | 'delivered' | 'failed'

/** One message sent to one channel, as its log shows it. */
export interface ChannelDelivery {
  id: string
  /** Its kind, or `test` for a test message. */
  kind: string
  title: string
  status: ChannelDeliveryStatus
  attempts: number
  responseStatus: number | null
  /** Why the last try failed, in SHADE's words. */
  error: string | null
  createdAt: string
  at: string
}

export interface ChannelDeliveryPage {
  items: ChannelDelivery[]
  total: number
}
