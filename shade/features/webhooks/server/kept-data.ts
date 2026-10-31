import { lt, sql } from 'drizzle-orm'
import { toIso } from '../../../kernel/service-helpers'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'
import { webhookDeliveries } from './webhooks.sql'

/*
 * What outgoing webhooks keep about people, and for how long (decision 0018): the delivery log keeps what each event
 * carried, which may name a person (a shop's customer). A person's export lists the events that carry their address,
 * and erasing them removes those deliveries; the log is purged after its period.
 */

/** Deliveries whose message names this address anywhere. */
const naming = (email: string) => sql`lower(${webhookDeliveries.payload}::text) like ${`%${JSON.stringify(email).slice(1, -1).replace(/[\\%_]/g, '\\$&')}%`}`

registerPersonalData({
  key: 'webhook-deliveries',
  label: 'privacy.kinds.webhookDeliveries',
  find: async (ctx, email) => (await ctx.db.select({ event: webhookDeliveries.event, status: webhookDeliveries.status, data: webhookDeliveries.payload, createdAt: webhookDeliveries.createdAt })
    .from(webhookDeliveries).where(naming(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(webhookDeliveries).where(naming(email)).returning({ id: webhookDeliveries.id })).length
})

registerRetention({
  key: 'webhook-deliveries',
  label: 'retention.kinds.webhookDeliveries',
  help: 'retention.kinds.webhookDeliveriesHelp',
  defaultDays: 30,
  minDays: 7,
  purge: async (db, before) => (await db.delete(webhookDeliveries).where(lt(webhookDeliveries.createdAt, before)).returning({ id: webhookDeliveries.id })).length
})
