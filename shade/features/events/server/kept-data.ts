import { and, lt, sql } from 'drizzle-orm'
import { toIso } from '../../../kernel/service-helpers.ts'
import { mentionsAddress, registerPersonalData } from '../../privacy/server/index.ts'
import { eventsWithUnfinishedDelivery } from '../../../kernel/queue/queue.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { events } from './events.sql.ts'
import { db, own } from './data.ts'

/*
 * What the bus keeps of an event (decision 0014): the event, for 7 days by default, then purged, as the queue keeps a
 * finished job; never while one of its deliveries still waits or runs (a switched-off feature's or module's).
 * Registered by the events feature itself, so retention never reads its table.
 */
// A module's event may carry a person's address in its data (a shop's customer; decision 0017): a person's export lists
// the events that name it, and erasing them deletes those events, so their deliveries that still wait send nothing.
const naming = (email: string) => mentionsAddress(events.data, email)

registerPersonalData({
  key: 'events',
  label: 'privacy.kinds.events',
  find: async (ctx, email) => (await db(ctx).select({ name: events.name, data: events.data, at: events.at }).from(events).where(naming(email)))
    .map(row => ({ ...row, at: toIso(row.at) })),
  erase: async (ctx, email) => (await db(ctx).delete(events).where(naming(email)).returning({ id: events.id })).length
})

registerRetention({
  key: 'events',
  label: 'retention.kinds.events',
  help: 'retention.kinds.eventsHelp',
  defaultDays: 7,
  minDays: 1,
  purge: own(async (db, before) => {
    // The queue's rows are the kernel's: it says which events still wait for a delivery, read in the same transaction,
    // and they go in as one array parameter, however many there are.
    const waiting = await eventsWithUnfinishedDelivery({ db })
    return (await db.delete(events).where(and(lt(events.at, before), sql`${events.id} <> all(${sql.param(waiting)}::uuid[])`)).returning({ id: events.id })).length
  })
})
