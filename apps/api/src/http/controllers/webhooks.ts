import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  listWebhookEvents,
  resendWebhookDelivery,
  updateWebhookEndpoint
} from '@shadestack/core/services'
import { UpdateWebhookEndpointInput, WebhookEndpointInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/** The Webhooks screen (decision 0013 point 16): addresses, the events plugins send, each address's delivery log. */
export const events = async (c: Ctx) => c.json(await listWebhookEvents(c.var.ctx))
export const index = async (c: Ctx) => c.json(await listWebhookEndpoints(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createWebhookEndpoint(c.var.ctx, await body(c, WebhookEndpointInput)), 201)
export const update = async (c: Ctx) => c.json(await updateWebhookEndpoint(c.var.ctx, param(c, 'id'), await body(c, UpdateWebhookEndpointInput)))
export const destroy = async (c: Ctx) => {
  await deleteWebhookEndpoint(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
export const deliveries = async (c: Ctx) => c.json(await listWebhookDeliveries(c.var.ctx, param(c, 'id'), Number(c.req.query('page') ?? 1) || 1))
export const resend = async (c: Ctx) => c.json(await resendWebhookDelivery(c.var.ctx, param(c, 'id'), param(c, 'delivery')))
