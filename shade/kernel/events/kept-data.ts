import { and, lt, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/index.ts'
import { kernelData } from '../data/module-data.ts'
import { mentionsAddress } from '../mentions.ts'
import { eventsWithUnfinishedDelivery } from '../queue/queue.ts'
import { toIso } from '../service-helpers.ts'
import { events } from './events.sql.ts'

/*
 * What the bus keeps of an event (decision 0014): the event, for 7 days by default, then purged, as the queue keeps a
 * finished job; never while one of its deliveries still waits or runs (a switched-off feature's or module's). The
 * retention and privacy parts register the kinds about the kernel's table and call these, so the kernel names no
 * module (decision 0019 point 1.3).
 */

// A module's event may carry a person's address in its data (a shop's customer; decision 0017): a person's export lists
// the events that name it, and erasing them deletes those events, so their deliveries that still wait send nothing.
const naming = (email: string) => mentionsAddress(events.data, email)

/** The events whose data names `email`, as the personal data screen shows them. */
export async function findEventsNaming(handle: DbOrTx, email: string): Promise<{ name: string, data: unknown, at: string }[]> {
  const db = kernelData.db({ db: handle })
  return (await db.select({ name: events.name, data: events.data, at: events.at }).from(events).where(naming(email)))
    .map(row => ({ ...row, at: toIso(row.at) }))
}

/** Deletes the events whose data names `email`; how many. */
export async function eraseEventsNaming(handle: DbOrTx, email: string): Promise<number> {
  const db = kernelData.db({ db: handle })
  return (await db.delete(events).where(naming(email)).returning({ id: events.id })).length
}

/** The events older than `before`, except those a delivery still waits or runs for; how many purged. */
export async function purgeEvents(handle: DbOrTx, before: Date): Promise<number> {
  const db = kernelData.db({ db: handle })
  // The queue's rows are the kernel's: it says which events still wait for a delivery, read in the same transaction,
  // and they go in as one array parameter, however many there are.
  const waiting = await eventsWithUnfinishedDelivery({ db })
  // Counted in the delete itself (a `with deleted as …`): after a long pause the purged ids are many, and they are not
  // held in memory (evaluation, 1 December 2026, events' performance).
  const where = and(lt(events.at, before), sql`${events.id} <> all(${sql.param(waiting)}::uuid[])`)
  const [row] = await db.execute(sql`with deleted as (delete from ${events} where ${where} returning id) select count(*)::int as count from deleted`) as unknown as { count: number }[]
  return row?.count ?? 0
}
