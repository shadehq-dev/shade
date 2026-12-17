import { lt } from 'drizzle-orm'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { mentionsAddress, registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { webhookDeliveries } from './webhooks.sql.ts'
import { db, own } from './data.ts'

/*
 * What outgoing webhooks keep about people, and for how long (decision 0017): the delivery log keeps what each event
 * carried, which may name a person (a shop's customer). A person's export lists the events that carry their address,
 * and erasing them removes those deliveries; the log is purged after its period.
 */

/** Deliveries whose message names this address anywhere. */
const naming = (email: string) => mentionsAddress(webhookDeliveries.payload, email)

registerPersonalData({
  key: 'webhook-deliveries',
  label: 'privacy.kinds.webhookDeliveries',
  find: async (ctx, email) => (await db(ctx).select({ event: webhookDeliveries.event, status: webhookDeliveries.status, data: webhookDeliveries.payload, createdAt: webhookDeliveries.createdAt })
    .from(webhookDeliveries).where(naming(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await db(ctx).delete(webhookDeliveries).where(naming(email)).returning({ id: webhookDeliveries.id })).length
})

registerRetention({
  key: 'webhook-deliveries',
  label: 'retention.kinds.webhookDeliveries',
  help: 'retention.kinds.webhookDeliveriesHelp',
  defaultDays: 30,
  minDays: 7,
  purge: own(async (db, before) => (await db.delete(webhookDeliveries).where(lt(webhookDeliveries.createdAt, before)).returning({ id: webhookDeliveries.id })).length)
})
