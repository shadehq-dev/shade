import {
  createChannel,
  deleteChannel,
  listChannelDeliveries,
  listChannelKinds,
  listChannels,
  resendChannelDelivery,
  sendTestMessage,
  updateChannel
} from '@shadestack/core/services'
import { ChannelInput, UpdateChannelInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/** The Channels screen (decision 0013): the team's chats, the kinds plugins send, a test, each channel's delivery log. */
export const kinds = async (c: Ctx) => c.json(await listChannelKinds(c.var.ctx))
export const index = async (c: Ctx) => c.json(await listChannels(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createChannel(c.var.ctx, await body(c, ChannelInput)), 201)
export const update = async (c: Ctx) => c.json(await updateChannel(c.var.ctx, param(c, 'id'), await body(c, UpdateChannelInput)))
export const destroy = async (c: Ctx) => {
  await deleteChannel(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
export const test = async (c: Ctx) => c.json(await sendTestMessage(c.var.ctx, param(c, 'id')), 201)
export const deliveries = async (c: Ctx) => c.json(await listChannelDeliveries(c.var.ctx, param(c, 'id'), Number(c.req.query('page') ?? 1) || 1))
export const resend = async (c: Ctx) => c.json(await resendChannelDelivery(c.var.ctx, param(c, 'id'), param(c, 'delivery')))
