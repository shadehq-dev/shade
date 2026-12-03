import { and, inArray, sql } from 'drizzle-orm'
import type { Paginated } from '../../../kernel/common.ts'
import { afterCommit, inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import { conflict } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { announceJobs, eventsWithUnfinishedDelivery, failedEventDeliveries, resendEventDelivery } from '../../../kernel/queue/queue.ts'
import type { FailedEventDelivery } from '../shared/events.ts'
import { events } from './events.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * The delivery records of durable subscribers (decision 0014 point 4): each delivery is its job's outbox row, with its
 * outcome, tries and last error. Admins read the ones that gave up (`errors.read`) and send one again
 * (`errors.manage`): failed work is the error log's, as its other failures are.
 */

/** Deliveries per page. */
const PER_PAGE = 50

/** The subscriber a delivery's queue belongs to: a core feature's key (`events:search.index` → `search.index`). */
const subscriberOf = (queue: string): string => queue.startsWith('events:') ? queue.slice('events:'.length) : queue

/** The deliveries that gave up, newest first, with their event while it is kept. Permission: `errors.read`. */
export async function listFailedEventDeliveries(ctx: ServiceContext, page = 1): Promise<Paginated<FailedEventDelivery>> {
  assertCan(ctx.actor, 'errors.read')
  const query = { page: Math.max(1, Math.floor(page)), perPage: PER_PAGE }
  const { items, total } = await failedEventDeliveries(db(ctx), pageOf(query))
  const ids = [...new Set(items.map(item => item.eventId))]
  const stored = ids.length ? await db(ctx).select({ id: events.id, name: events.name, subjectType: events.subjectType, subjectId: events.subjectId, at: events.at }).from(events).where(inArray(events.id, ids)) : []
  const byId = new Map(stored.map(row => [row.id, row]))
  return {
    items: items.map((item) => {
      const event = byId.get(item.eventId)
      return {
        id: item.id,
        eventId: item.eventId,
        event: event ? { name: event.name, subject: { type: event.subjectType, id: event.subjectId }, at: toIso(event.at) } : null,
        subscriber: subscriberOf(item.queue),
        attempts: item.attempts ?? 0,
        error: item.error,
        failedAt: item.finishedAt ? toIso(item.finishedAt) : null
      }
    }),
    total,
    ...query
  }
}

/**
 * Sends a delivery that gave up again: a new try of its subscriber with the same event, which must still be kept
 * (a purged event can't be sent again). Permission: `errors.manage`. CONFLICT `events.errors.notFailed` when it is no
 * delivery that gave up (sent again already), `events.errors.eventGone` when its event was purged. Audited `events.resend`.
 */
export async function resendFailedEventDelivery(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'errors.manage')
  const key = normalizeUuid(id)
  if (!key) throw conflict({ key: 'events.errors.notFailed' }, 'This delivery did not give up, or was sent again already')
  await inTransaction(ctx, async (tx) => {
    const { items } = await failedEventDeliveries(db(tx), { limit: 1, offset: 0, id: key })
    const delivery = items[0]
    if (!delivery) throw conflict({ key: 'events.errors.notFailed' }, 'This delivery did not give up, or was sent again already')
    const [event] = await db(tx).select({ name: events.name }).from(events).where(inArray(events.id, [delivery.eventId]))
    if (!event) throw conflict({ key: 'events.errors.eventGone' }, 'Its event is no longer kept: it can\'t be sent again')
    if (!await resendEventDelivery(db(tx), key)) throw conflict({ key: 'events.errors.notFailed' }, 'This delivery did not give up, or was sent again already')
    await recordAudit(tx, tx, {
      action: 'events.resend',
      targetType: 'event',
      targetId: delivery.eventId,
      summary: `Sent ${event.name} to ${subscriberOf(delivery.queue)} again`,
      meta: { deliveryId: key, subscriber: subscriberOf(delivery.queue) }
    })
    await afterCommit(tx, () => announceJobs(tx))
  })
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
