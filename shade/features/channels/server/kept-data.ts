import { lt } from 'drizzle-orm'
import { toIso } from '../../../kernel/service-helpers.ts'
import { mentionsAddress, registerPersonalData } from '../../privacy/server/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { channelDeliveries } from './channels.sql.ts'

/*
 * What channels keep about people, and for how long (decision 0018): the delivery log keeps each message as the plugin
 * sent it, which may name a person. A person's export lists the messages that carry their address, erasing them
 * removes those deliveries, and the log is purged after its period.
 */

const naming = (email: string) => mentionsAddress(channelDeliveries.message, email)

registerPersonalData({
  key: 'channel-deliveries',
  label: 'privacy.kinds.channelDeliveries',
  find: async (ctx, email) => (await ctx.db.select({ kind: channelDeliveries.kind, status: channelDeliveries.status, message: channelDeliveries.message, createdAt: channelDeliveries.createdAt })
    .from(channelDeliveries).where(naming(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(channelDeliveries).where(naming(email)).returning({ id: channelDeliveries.id })).length
})

registerRetention({
  key: 'channel-deliveries',
  label: 'retention.kinds.channelDeliveries',
  help: 'retention.kinds.channelDeliveriesHelp',
  defaultDays: 30,
  minDays: 7,
  purge: async (db, before) => (await db.delete(channelDeliveries).where(lt(channelDeliveries.createdAt, before)).returning({ id: channelDeliveries.id })).length
})
