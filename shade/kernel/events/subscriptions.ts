import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../context.ts'
import type { DbOrTx } from '../db/index.ts'
import { isPartOn } from '../module-switch.ts'
import { createRegistry } from '../registry.ts'
import { defineQueue, unregisterQueue, type QueueDefinition } from '../queue/queue.ts'
import type { EventView, ShadeEvent } from './shared/events.ts'
import { eventDeclaration, eventInView, moduleHears, type EventDeclaration } from './catalog.ts'
import { runInEvent } from './chain.ts'
import { events } from './events.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../data/module-data.ts'

/*
 * Subscriptions (decision 0014 points 4 and 5). Core's features subscribe in code, at import:
 * `subscribe(name, key, handler, { delivery, feature, repair })`, each under a key of its own (`search.index`).
 * - **durable** (the default): the event's delivery to the subscriber is a job of its queue, `events:<key>`, written in
 *   the emitting transaction (`emitEvent`); it runs on the worker, at least once, retried with backoff, recorded on its
 *   outbox row (`queue_outbox.event_id`: outcome, tries, last error; resent by an admin, `deliveries.ts`). Its handler
 *   gets the `full` view, as the system, while it handles the event (`runInEvent`). Idempotent on the event's `id`.
 * - **immediate**: in the emitting process right after the commit, at most once, with the event as stored and no
 *   database (the transaction is over): cheap effects that a reconcile repairs and that must happen before the answer.
 *   It names its repair, or it is refused.
 * - **transaction**: run by `emitEvent` inside the caller's transaction, before it returns, in registration order,
 *   before the durable deliveries are written; a failure throws and the change rolls back. Only the kernel's own list
 *   `IN_TRANSACTION_SUBSCRIBERS` may register one (decision 0019 point 9: it holds `audit`), so a module or a plugin
 *   that tries is refused at start. A transaction-only record (`transactionOnly`) is never stored and has no durable
 *   or immediate subscriber.
 * A subscriber with a `feature` is skipped while an admin has it off; its durable jobs wait meanwhile (the queue's rule).
 */

/** A durable subscriber's handler: the full view, as the system, on the worker; throws to be tried again. */
export type DurableHandler = (ctx: ServiceContext, event: ShadeEvent) => Promise<void>
/** An immediate subscriber's handler: the event as stored, after the commit, without a database. */
export type ImmediateHandler = (ctx: Omit<ServiceContext, 'db'>, event: ShadeEvent) => void | Promise<void>
/** An in-transaction subscriber's handler: inside the emitting transaction, with its database; throws and the change rolls back. */
export type TransactionHandler = (ctx: ServiceContext, event: ShadeEvent) => Promise<void>

/** Whether this process claims a durable subscriber's deliveries now (the queue's `claimsHere`). */
type ClaimsHere = (ctx: ServiceContext) => Promise<boolean>

/**
 * The only subscribers that may register an in-transaction one (decision 0019 point 9): the kernel's own list, holding
 * `audit`, whose module writes the audit log in the change's transaction. A module or a plugin registering one is
 * refused at start (`subscribe` throws), and a later need goes to the project's owner.
 */
export const IN_TRANSACTION_SUBSCRIBERS: readonly string[] = ['audit']

type SubscribeOptions
  = | { delivery?: 'durable', feature?: string, plugin?: ModuleSubscriber, view?: EventView, claimsHere?: ClaimsHere }
    | { delivery: 'immediate', feature?: string, repair: string, plugin?: ModuleSubscriber }
    | { delivery: 'transaction' }

/** A module's subscription (`module-subscriptions.ts`): which module, and which load registered it. */
export interface ModuleSubscriber {
  name: string
  /** The catalog of trusted modules, the untrusted modules, or the realtime part's events: each forgets its own when it loads again. */
  from: 'catalog' | 'untrusted' | 'realtime'
}

/** One subscription: the event it hears, its key, how it is delivered and its handler. */
export type Subscription
  = | { name: string, key: string, delivery: 'durable', feature?: string, plugin?: ModuleSubscriber, view?: EventView, match?: EventMatch, wants?: EventWanted, queue: QueueDefinition<DeliveryJob>, handle: DurableHandler }
    | { name: string, key: string, delivery: 'immediate', feature?: string, plugin?: ModuleSubscriber, repair: string, handle: ImmediateHandler }
    | { name: string, key: string, delivery: 'transaction', handle: TransactionHandler }

/** Which declared events a subscription to many hears (`subscribeAll`). */
export type EventMatch = (declaration: EventDeclaration) => boolean
/** Whether it wants this one now, asked in the emitting transaction: no delivery is written for nobody (no address takes it). */
type EventWanted = (db: DbOrTx, name: string) => Promise<boolean>

/** What a delivery's job carries: the event's id. The event itself is read when it runs. */
interface DeliveryJob {
  event: string
}

/** A durable subscriber's tries: as core's other queues, about half an hour in all. */
export const DELIVERY_RETRIES = 5
export const DELIVERY_BACKOFF_MS = 30_000

const subscriptions = createRegistry<Subscription>('subscription', 'refuse')
/** The durable subscribers' queues by key: one queue per key, which may hear several events. */
const queues = new Map<string, QueueDefinition<DeliveryJob>>()

/** The queue of the subscriber `key`: a module's key is its queue already (`package:<module>:on:<event>`). */
export const deliveryQueue = (key: string): string => (key.startsWith('package:') ? key : `events:${key}`)

/** The event stored as `id`, or null once it is purged. */
export async function readEvent(ctx: DataContext, id: string): Promise<(ShadeEvent & { depth: number }) | null> {
  const [row] = await db(ctx).select().from(events).where(eq(events.id, id))
  if (!row) return null
  return { id: row.id, name: row.name, source: row.source, subject: { type: row.subjectType, id: row.subjectId }, at: row.at.toISOString(), causedBy: row.causedBy, requestId: row.requestId, data: row.data, depth: row.depth }
}

function queueOf(key: string, feature: string | undefined, plugin: string | undefined, claimsHere?: ClaimsHere): QueueDefinition<DeliveryJob> {
  const known = queues.get(key)
  if (known) return known
  const queue = defineQueue<DeliveryJob>({
    name: deliveryQueue(key),
    ...(feature ? { feature } : {}),
    ...(claimsHere ? { claimsHere } : {}),
    // A module's deliveries wait while it is off (decision 0014 point 5), as its jobs do.
    ...(plugin ? { plugin } : {}),
    concurrency: 2,
    retries: DELIVERY_RETRIES,
    backoffMs: DELIVERY_BACKOFF_MS,
    timeoutMs: 55_000,
    handle: async (ctx, { event: id }) => {
      const stored = await readEvent(ctx, id)
      // Purged meanwhile (past its retention), or no longer heard: nothing to do.
      const subscription = stored && (subscriptions.get(`${stored.name}#${key}`) ?? subscriptions.get(`*#${key}`))
      if (!stored || subscription?.delivery !== 'durable') return
      const { depth, ...event } = stored
      // Not for this module (its own switch-off, another module's hold), whatever its `on` says: done.
      if (subscription.plugin && !moduleHears(event, subscription.plugin.name)) return
      // The view its kind allows (decision 0014 point 2): core's and trusted modules' the full one.
      const viewed = await eventInView(ctx, event, subscription.view ?? 'full')
      if (!viewed) return
      await runInEvent({ id: event.id, depth }, () => subscription.handle(ctx, viewed))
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
 * per event; the same key may hear several events (one queue), whose options come from its first subscription. A
 * durable one's `claimsHere` keeps its deliveries to the worker it answers true on. An immediate subscription names its
 * `repair`. An in-transaction one (`delivery: 'transaction'`) is the kernel's alone: `key` must be on
 * `IN_TRANSACTION_SUBSCRIBERS`, and a module or a plugin registering one is refused.
 */
export function subscribe(name: string, key: string, handle: DurableHandler, options?: { delivery?: 'durable', feature?: string, plugin?: ModuleSubscriber, view?: EventView, claimsHere?: ClaimsHere }): void
export function subscribe(name: string, key: string, handle: ImmediateHandler, options: { delivery: 'immediate', feature?: string, repair: string, plugin?: ModuleSubscriber }): void
export function subscribe(name: string, key: string, handle: TransactionHandler, options: { delivery: 'transaction' }): void
export function subscribe(name: string, key: string, handle: DurableHandler | ImmediateHandler | TransactionHandler, options: SubscribeOptions = {}): void {
  const { feature, plugin } = options as { feature?: string, plugin?: ModuleSubscriber }
  if (options.delivery === 'transaction') {
    if (plugin || feature) throw new Error(`The in-transaction subscription ${key} to ${name} is refused: a module or plugin may not register one, only the kernel's list IN_TRANSACTION_SUBSCRIBERS (${IN_TRANSACTION_SUBSCRIBERS.join(', ')})`)
    if (!IN_TRANSACTION_SUBSCRIBERS.includes(key)) throw new Error(`The in-transaction subscription ${key} to ${name} is refused: only the kernel's list IN_TRANSACTION_SUBSCRIBERS (${IN_TRANSACTION_SUBSCRIBERS.join(', ')}) may register one; a later need goes to the project's owner`)
    const declaration = eventDeclaration(name)
    if (declaration && !declaration.transactionOnly) throw new Error(`The in-transaction subscription ${key} to ${name} is refused: ${name} is not a transaction-only record`)
    subscriptions.register(`${name}#${key}`, { name, key, delivery: 'transaction', handle: handle as TransactionHandler })
    return
  }
  const extra = { ...(feature ? { feature } : {}), ...(plugin ? { plugin } : {}) }
  if (options.delivery === 'immediate') {
    if (!options.repair?.trim()) throw new Error(`The immediate subscription ${key} to ${name} must name its repair: what puts it right when it is lost`)
    if (eventDeclaration(name)?.coreOnly && plugin) throw new Error(`The subscription ${key} to ${name} is refused: ${name} is heard by core alone, never by a plugin`)
    subscriptions.register(`${name}#${key}`, { name, key, delivery: 'immediate', repair: options.repair, handle: handle as ImmediateHandler, ...extra })
    return
  }
  if (eventDeclaration(name)?.immediateOnly) throw new Error(`${name} is heard immediately only: ${key} subscribes with { delivery: 'immediate', repair }`)
  if (eventDeclaration(name)?.coreOnly) throw new Error(`${name} is heard by core alone: no plugin subscribes to it`)
  if (eventDeclaration(name)?.transactionOnly) throw new Error(`${name} is a transaction-only record: ${key} hears it only as the kernel's in-transaction subscriber, with { delivery: 'transaction' }`)
  const view = options.view
  subscriptions.register(`${name}#${key}`, { name, key, delivery: 'durable', queue: queueOf(key, feature, plugin?.name, options.claimsHere), handle: handle as DurableHandler, ...extra, ...(view ? { view } : {}) })
}

/** Takes back the subscription of `key` to `name` (a test's own); its queue stays for the deliveries already written. */
export function unsubscribe(name: string, key: string): void {
  subscriptions.unregister(`${name}#${key}`)
}

/**
 * Forgets the modules' subscriptions one load registered (the catalog, or the untrusted modules), with their queues, so
 * a module that is gone is heard no more and the next load registers again. Deliveries already written for a module
 * still installed wait for its queue to come back; an uninstalled module's go with its jobs.
 */
export function forgetModuleSubscriptions(from: ModuleSubscriber['from']): void {
  for (const [id, subscription] of subscriptions.entries()) {
    if (subscription.delivery === 'transaction' || subscription.plugin?.from !== from) continue
    subscriptions.unregister(id)
    if (subscription.delivery === 'durable' && queues.delete(subscription.key)) unregisterQueue(subscription.queue.name)
  }
}

/**
 * Subscribes `handle` durably, under `key`, to every declared event `match` takes, now and later declared (a module's,
 * once it loads), in `view`: the webhooks hear every event with an external view (decision 0014 point 6). Immediate-only
 * events are never matched.
 */
export function subscribeAll(key: string, match: EventMatch, handle: DurableHandler, options: { feature?: string, view?: EventView, wants?: EventWanted } = {}): void {
  const { feature, view, wants } = options
  subscriptions.register(`*#${key}`, { name: '*', key, delivery: 'durable', match, queue: queueOf(key, feature, undefined), handle, ...(feature ? { feature } : {}), ...(view ? { view } : {}), ...(wants ? { wants } : {}) })
}

/** The subscribers of `name`, in the order they subscribed: its own, then those to every event it matches. */
export function subscribersOf(name: string): Subscription[] {
  const declaration = eventDeclaration(name)
  return subscriptions.values().filter(subscription => subscription.name === name
    || (subscription.name === '*' && subscription.delivery === 'durable' && !!declaration && !declaration.immediateOnly && !declaration.transactionOnly && !declaration.coreOnly && !!subscription.match?.(declaration)))
}

/** Whether a subscriber runs now: an immediate one is skipped while its feature is off (a durable one waits instead). */
export const isHeard = (subscription: Subscription): boolean => subscription.delivery === 'transaction' || !subscription.feature || isPartOn(subscription.feature)
