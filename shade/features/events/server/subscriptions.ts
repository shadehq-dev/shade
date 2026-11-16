import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { isFeatureOn } from '../../../kernel/features.ts'
import { createRegistry } from '../../../kernel/registry.ts'
import { defineQueue, type QueueDefinition } from '../../queue/server/index.ts'
import type { ShadeEvent } from '../shared/events.ts'
import { eventInView } from './catalog.ts'
import { runInEvent } from './chain.ts'
import { events } from './events.sql.ts'

/*
 * Subscriptions (decision 0051 points 4 and 5). Core's features subscribe in code, at import:
 * `subscribe(name, key, handler, { delivery, feature, repair })`, each under a key of its own (`search.index`).
 * - **durable** (the default): the event's delivery to the subscriber is a job of its queue, `events:<key>`, written in
 *   the emitting transaction (`emitEvent`); it runs on the worker, at least once, retried with backoff, recorded on its
 *   outbox row (`queue_outbox.event_id`: outcome, tries, last error; resent by an admin, `deliveries.ts`). Its handler
 *   gets the `full` view, as the system, while it handles the event (`runInEvent`). Idempotent on the event's `id`.
 * - **immediate**: in the emitting process right after the commit, at most once, with the event as stored and no
 *   database (the transaction is over): cheap effects that a reconcile repairs and that must happen before the answer.
 *   It names its repair, or it is refused.
 * A subscriber with a `feature` is skipped while an admin has it off; its durable jobs wait meanwhile (the queue's rule).
 */

/** A durable subscriber's handler: the full view, as the system, on the worker; throws to be tried again. */
export type DurableHandler = (ctx: ServiceContext, event: ShadeEvent) => Promise<void>
/** An immediate subscriber's handler: the event as stored, after the commit, without a database. */
export type ImmediateHandler = (ctx: Omit<ServiceContext, 'db'>, event: ShadeEvent) => void | Promise<void>

export type SubscribeOptions
  = | { delivery?: 'durable', feature?: string }
    | { delivery: 'immediate', feature?: string, repair: string }

/** One subscription: the event it hears, its key, how it is delivered and its handler. */
export type Subscription
  = | { name: string, key: string, delivery: 'durable', feature?: string, queue: QueueDefinition<DeliveryJob>, handle: DurableHandler }
    | { name: string, key: string, delivery: 'immediate', feature?: string, repair: string, handle: ImmediateHandler }

/** What a delivery's job carries: the event's id. The event itself is read when it runs. */
export interface DeliveryJob {
  event: string
}

/** A durable subscriber's tries: as core's other queues, about half an hour in all. */
export const DELIVERY_RETRIES = 5
export const DELIVERY_BACKOFF_MS = 30_000

const subscriptions = createRegistry<Subscription>('subscription', 'refuse')
/** The durable subscribers' queues by key: one queue per key, which may hear several events. */
const queues = new Map<string, QueueDefinition<DeliveryJob>>()

/** The queue of the subscriber `key`. */
export const deliveryQueue = (key: string): string => `events:${key}`

/** The event stored as `id`, or null once it is purged. */
export async function readEvent(db: DbOrTx, id: string): Promise<(ShadeEvent & { depth: number }) | null> {
  const [row] = await db.select().from(events).where(eq(events.id, id))
  if (!row) return null
  return { id: row.id, name: row.name, source: row.source, subject: { type: row.subjectType, id: row.subjectId }, at: row.at.toISOString(), causedBy: row.causedBy, requestId: row.requestId, data: row.data, depth: row.depth }
}

function queueOf(key: string, feature: string | undefined): QueueDefinition<DeliveryJob> {
  const known = queues.get(key)
  if (known) return known
  const queue = defineQueue<DeliveryJob>({
    name: deliveryQueue(key),
    ...(feature ? { feature } : {}),
    concurrency: 2,
    retries: DELIVERY_RETRIES,
    backoffMs: DELIVERY_BACKOFF_MS,
    timeoutMs: 55_000,
    handle: async (ctx, { event: id }) => {
      const stored = await readEvent(ctx.db, id)
      // Purged meanwhile (past its retention), or no longer heard: nothing to do.
      const subscription = stored && subscriptions.get(`${stored.name}#${key}`)
      if (!stored || subscription?.delivery !== 'durable') return
      const { depth, ...event } = stored
      const full = await eventInView(ctx, event, 'full')
      if (!full) return
      await runInEvent({ id: event.id, depth }, () => subscription.handle(ctx, full))
    },
    // Recorded on its outbox row (gave up, with its last error), which the feature's health counts; an admin resends it.
    giveUp: async (ctx, { event }, error) => {
      ctx.log.warn('an event\'s delivery gave up', { event, subscriber: key, error })
    }
  })
  queues.set(key, queue)
  return queue
}

/**
 * Subscribes `handle` to the event `name` under `key` (at import, by the feature that cares). A key subscribes once
 * per event; the same key may hear several events (one queue). An immediate subscription names its `repair`.
 */
export function subscribe(name: string, key: string, handle: DurableHandler, options?: { delivery?: 'durable', feature?: string }): void
export function subscribe(name: string, key: string, handle: ImmediateHandler, options: { delivery: 'immediate', feature?: string, repair: string }): void
export function subscribe(name: string, key: string, handle: DurableHandler | ImmediateHandler, options: SubscribeOptions = {}): void {
  const feature = options.feature
  if (options.delivery === 'immediate') {
    if (!options.repair?.trim()) throw new Error(`The immediate subscription ${key} to ${name} must name its repair: what puts it right when it is lost`)
    subscriptions.register(`${name}#${key}`, { name, key, delivery: 'immediate', repair: options.repair, handle: handle as ImmediateHandler, ...(feature ? { feature } : {}) })
    return
  }
  subscriptions.register(`${name}#${key}`, { name, key, delivery: 'durable', queue: queueOf(key, feature), handle: handle as DurableHandler, ...(feature ? { feature } : {}) })
}

/** Takes back the subscription of `key` to `name` (a test's own); its queue stays for the deliveries already written. */
export function unsubscribe(name: string, key: string): void {
  subscriptions.unregister(`${name}#${key}`)
}

/** The subscribers of `name`, in the order they subscribed. */
export function subscribersOf(name: string): Subscription[] {
  return subscriptions.values().filter(subscription => subscription.name === name)
}

/** Whether a subscriber runs now: an immediate one is skipped while its feature is off (a durable one waits instead). */
export const isHeard = (subscription: Subscription): boolean => !subscription.feature || isFeatureOn(subscription.feature)
