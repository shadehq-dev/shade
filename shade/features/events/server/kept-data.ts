import { lt } from 'drizzle-orm'
import { registerRetention } from '../../retention/server/index.ts'
import { events } from './events.sql.ts'

/*
 * What the bus keeps of an event (decision 0051): the event, for 7 days by default, then purged, as the queue keeps a
 * finished job. Registered by the events feature itself, so retention never reads its table.
 */
registerRetention({
  key: 'events',
  label: 'retention.kinds.events',
  help: 'retention.kinds.eventsHelp',
  defaultDays: 7,
  minDays: 1,
  purge: async (db, before) => (await db.delete(events).where(lt(events.at, before)).returning({ id: events.id })).length
})
