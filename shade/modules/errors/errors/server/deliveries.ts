import type { Paginated } from '../../../../kernel/common.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { afterCommit, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { conflict } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { normalizeUuid, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import { readEventSummaries } from '../../../../kernel/events/deliveries.ts'
import { announceJobs, failedEventDeliveries, resendEventDelivery } from '../../../../kernel/queue/queue.ts'
import type { FailedEventDelivery } from '../../../../kernel/events/shared/events.ts'
import { db } from './data.ts'

/*
 * The delivery records of durable subscribers (decision 0014 point 4): each delivery is its job's outbox row, in the
 * kernel's queue, with its outcome, tries and last error. Admins read the ones that gave up here (`errors.read`) and
 * send one again (`errors.manage`): failed work is the error log's, as its other failures are. The kernel's records
 * are read through its front door, as the queue's report is.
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
  const stored = await readEventSummaries(db(ctx), ids)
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
    const [event] = await readEventSummaries(db(tx), [delivery.eventId])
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
