import { and, inArray, sql } from 'drizzle-orm'
import type { DataContext } from '../data/module-data.ts'
import { kernelData } from '../data/module-data.ts'
import type { DbOrTx } from '../db/index.ts'
import { eventsWithUnfinishedDelivery } from '../queue/queue.ts'
import { db } from './data.ts'
import { events } from './events.sql.ts'

/*
 * The delivery records of durable subscribers (decision 0014 point 4): each delivery is its job's outbox row, with its
 * outcome, tries and last error. The failed-deliveries screen that reads them is the errors module's
 * (`modules/errors/errors/server/deliveries.ts`), through the queue's and this front door.
 */

/** The events by their ids, as the failed-deliveries screen shows them beside their deliveries: null rows are left out. */
export async function readEventSummaries(handle: DbOrTx, ids: readonly string[]): Promise<{ id: string, name: string, subjectType: string, subjectId: string, at: Date }[]> {
  if (!ids.length) return []
  const scoped = kernelData.db({ db: handle })
  return scoped.select({ id: events.id, name: events.name, subjectType: events.subjectType, subjectId: events.subjectId, at: events.at }).from(events).where(inArray(events.id, [...ids]))
}

/**
 * Whether a delivery of an event named one of `names` still waits or runs (decision 0014): the rebuild trigger waits
 * while the path moves' deliveries (the website's redirects) are under way, so a site never builds without them.
 */
export async function deliveriesUnfinished(ctx: DataContext, names: readonly string[]): Promise<boolean> {
  const waiting = await eventsWithUnfinishedDelivery(ctx)
  if (!waiting.length) return false
  // One array parameter, however many events wait.
  const [row] = await db(ctx).select({ id: events.id }).from(events).where(and(inArray(events.name, [...names]), sql`${events.id} = any(${sql.param(waiting)}::uuid[])`)).limit(1)
  return !!row
}
