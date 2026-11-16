import { and, lt, not } from 'drizzle-orm'
import { eventDeliveryUnfinished } from '../../queue/server/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { events } from './events.sql.ts'

/*
 * What the bus keeps of an event (decision 0051): the event, for 7 days by default, then purged, as the queue keeps a
 * finished job; never while one of its deliveries still waits or runs (a switched-off feature's or plugin's).
 * Registered by the events feature itself, so retention never reads its table.
 */
registerRetention({
  key: 'events',
  label: 'retention.kinds.events',
  help: 'retention.kinds.eventsHelp',
  defaultDays: 7,
  minDays: 1,
  purge: async (db, before) => (await db.delete(events).where(and(lt(events.at, before), not(eventDeliveryUnfinished(events.id)))).returning({ id: events.id })).length
})
