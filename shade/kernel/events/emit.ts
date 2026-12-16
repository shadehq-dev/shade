import { PgTransaction } from 'drizzle-orm/pg-core'
import type { Actor } from '../actor.ts'
import { afterCommit, moduleOfContext, type ServiceContext } from '../context.ts'
import { forbidden } from '../errors.ts'
import { currentRequestId } from '../log-context.ts'
import { log } from '../log.ts'
import type { EventPrincipal, EventSubject, ShadeEvent } from './shared/events.ts'
import { announceJobs, enqueueMany } from '../queue/queue.ts'
import { assertRoom } from '../queue/module-jobs.ts'
import { eventDeclaration, moduleHears } from './catalog.ts'
import { EVENT_CHAIN_MAX, handledEvent, runInEvent } from './chain.ts'
import { deliverAuditRecord } from './audit-record.ts'
import { db } from './data.ts'
import { events } from './events.sql.ts'
import { isHeard, subscribersOf, IN_TRANSACTION_SUBSCRIBERS } from './subscriptions.ts'

/*
 * Emitting is writing, in the transaction (decision 0014 point 3): `emitEvent` writes the event in the transaction of
 * the change it is about, so it exists exactly when the change committed, and a change that rolls back leaves none.
 * Outside a transaction it is refused. The limits (point 8): at most 64 KB of data (larger things go by id), and a chain
 * of at most 8 events, each emitted by a subscriber of the one before (a loop between modules stops there).
 *
 * A third kind of delivery (decision 0019 point 9) runs inside that transaction: the in-transaction subscribers of an
 * event run here, before it returns, in registration order, before the durable deliveries are written; a failure throws
 * and the change rolls back. Only the kernel's list `IN_TRANSACTION_SUBSCRIBERS` may register one. A transaction-only
 * record (the audit one) is not written to `events` at all and has no durable or immediate subscriber: its in-transaction
 * subscribers run here, and with none registered the record is refused (it throws), never dropped.
 *
 * An event whose declaration carries an audit line (`audit`) is also recorded as an audit entry here, in the same
 * transaction, before any other subscriber runs: the one audit path, so a change that emits needs no `recordAudit`
 * call beside it.
 *
 * `emitImmediate` is the other way to emit: an immediate-only event, outside any transaction, for what has no change
 * to commit with (a refusal, `kernel.refusal.recorded` in `refusals.ts`). Never stored, never durable, never chained.
 */

/** The most an event's data may be, as JSON (decision 0014 point 8). */
export const EVENT_DATA_MAX_BYTES = 64 * 1024
/** Who caused what `actor` does (decision 0010 point 1), or null for nobody signed in. */
export function principalOf(actor: Actor | null): EventPrincipal | null {
  if (!actor) return null
  if (actor.role === 'package') return { kind: 'package', id: actor.plugin ?? actor.name }
  if (actor.role === 'program') return { kind: 'program', id: actor.program ?? actor.name }
  if (actor.role === 'system') return { kind: 'system', id: actor.name }
  // A token acts as its member, narrowed (decision 0010 point 5): every kind, an MCP token's too.
  return { kind: actor.token ? 'token' : 'member', id: actor.id }
}

/**
 * Writes the event `name` about `subject` with `data`, in the transaction `ctx` is on, and gives it back. Refused (an
 * error: these are mistakes in the code that emits) outside a transaction SHADE runs (`inTransaction`), for an event
 * nobody declares, for data that doesn't fit its declaration or is over 64 KB, and for a chain of more than 8 events.
 * With the event, in the same transaction, one delivery job per durable subscriber (decision 0014 point 4); its
 * in-transaction subscribers run in the transaction before those are written, and once it commits, the worker is woken
 * and each immediate subscriber runs. Core's features emit their own events with it; a module emits through `emit`,
 * which names its own.
 */
export async function emitEvent(ctx: ServiceContext, name: string, subject: EventSubject, data: unknown): Promise<ShadeEvent> {
  const [event] = await emitEvents(ctx, [{ name, subject, data }])
  return event!
}

/** One of the events `emitEvents` writes. */
export interface EventToEmit {
  name: string
  subject: EventSubject
  data: unknown
}

/**
 * Writes several events as `emitEvent` writes one, in the transaction `ctx` is on, and gives them back in the order
 * given (read and publish speed RP4: the paths follow writes 53 when a template's item path moves 5,300 items). One
 * statement for the events and two for each durable subscriber's deliveries, however many events, instead of four or
 * more an event. Each is checked first, so one that is refused leaves none written. Each subscriber gets each event,
 * one delivery an event as before (keyed by the event); its `wants` is asked once an event name. After the commit the
 * immediate subscribers hear each event, in order.
 */
export async function emitEvents(ctx: ServiceContext, list: readonly EventToEmit[]): Promise<ShadeEvent[]> {
  if (!(db(ctx) instanceof PgTransaction)) throw new Error(`The event ${list[0]?.name ?? '(none)'} is emitted outside a transaction: emit it in the transaction of the change it is about`)
  if (!list.length) return []
  const parent = handledEvent()
  const depth = parent ? parent.depth + 1 : 0
  const requestId = ctx.requestId ?? currentRequestId() ?? null
  const causedBy = principalOf(ctx.actor)
  const checked = list.map(({ name, subject, data }) => {
    const declaration = eventDeclaration(name)
    if (!declaration) throw new Error(`The event ${name} is not declared`)
    if (declaration.coreOnly) throw new Error(`The event ${name} is heard by core alone and is never stored: emit it outside any transaction with emitImmediate`)
    // What the schema parsed is what is stored and sent: keys it strips never reach a subscriber or a webhook.
    let parsed: unknown = data
    if (declaration.data) {
      const fits = declaration.data.safeParse(data)
      if (!fits.success) throw new Error(`The data of ${name} does not fit its declaration: ${fits.error.message}`)
      parsed = fits.data
    }
    const json = JSON.stringify(parsed ?? null)
    if (Buffer.byteLength(json) > EVENT_DATA_MAX_BYTES) throw new Error(`The data of ${name} is over 64 KB: refer to what is large by its id`)
    if (depth >= EVENT_CHAIN_MAX) throw new Error(`The event ${name} would be the ${depth + 1}th in a chain of events, more than ${EVENT_CHAIN_MAX}: do subscribers emit each other's events in a loop?`)
    // The id is made here, so each row written is found again by it whatever order the database answers in.
    return { id: globalThis.crypto.randomUUID(), name, source: declaration.source, subject, json, declaration }
  })

  // The in-transaction-only records run now, in registration order; they are not stored and have no other subscriber.
  const heard = new Map<string, ShadeEvent>()
  for (const item of checked.filter(each => each.declaration.transactionOnly)) {
    const subscribers = subscribersOf(item.name).filter(subscriber => subscriber.delivery === 'transaction')
    if (!subscribers.length) throw new Error(`The ${item.name} record has no in-transaction subscriber (IN_TRANSACTION_SUBSCRIBERS holds ${IN_TRANSACTION_SUBSCRIBERS.join(', ')}): load the module that subscribes, or the change is refused rather than recorded unseen`)
    const record: ShadeEvent = { id: item.id, name: item.name, source: item.source, subject: item.subject, at: new Date().toISOString(), causedBy, requestId, data: JSON.parse(item.json) as unknown }
    for (const subscriber of subscribers) await subscriber.handle(ctx, record)
    heard.set(item.id, record)
  }
  const stored = checked.filter(each => !each.declaration.transactionOnly)
  if (!stored.length) return checked.map(item => heard.get(item.id)!)

  const rows = await db(ctx).insert(events).values(stored.map(item => ({
    id: item.id,
    name: item.name,
    source: item.source,
    subjectType: item.subject.type,
    subjectId: item.subject.id,
    causedBy,
    parentId: parent?.id ?? null,
    depth,
    requestId,
    data: JSON.parse(item.json) as object
  }))).returning({ id: events.id, at: events.at })
  const at = new Map(rows.map(row => [row.id, row.at]))
  const emitted: ShadeEvent[] = stored.map(item => ({ id: item.id, name: item.name, source: item.source, subject: { type: item.subject.type, id: item.subject.id }, at: at.get(item.id)!.toISOString(), causedBy, requestId, data: JSON.parse(item.json) as unknown }))
  for (const event of emitted) heard.set(event.id, event)

  // An event's audit line (decision 0019 point 9): the bus records one audit entry for the event in this
  // transaction, before any other subscriber runs and before the durable deliveries are written. Emitted in parts
  // about one subject (`packages.module.switched`), it is recorded once for the batch.
  const audited = new Set<string>()
  for (const item of stored) {
    const line = item.declaration.audit
    if (!line) continue
    const key = `${item.name}:${item.subject.type}:${item.subject.id}`
    if (audited.has(key)) continue
    audited.add(key)
    const data = JSON.parse(item.json) as unknown
    await deliverAuditRecord(ctx, ctx, {
      action: typeof line.action === 'function' ? line.action(data) : line.action,
      targetType: item.subject.type,
      targetId: item.subject.id,
      summary: line.summary(data)
    }, causedBy, requestId)
  }

  // The in-transaction subscribers run before the durable deliveries are written: a failure throws, and the change
  // with it rolls back.
  for (const event of emitted) {
    for (const subscriber of subscribersOf(event.name)) {
      if (subscriber.delivery !== 'transaction') continue
      await subscriber.handle(ctx, event)
    }
  }

  // Each durable subscriber's deliveries together, keyed by the event: one delivery waiting per event and subscriber,
  // however it is asked for again.
  let durable = 0
  for (const name of new Set(emitted.map(event => event.name))) {
    const named = emitted.filter(event => event.name === name)
    for (const subscriber of subscribersOf(name)) {
      if (subscriber.delivery !== 'durable') continue
      if (subscriber.wants && !await subscriber.wants(db(ctx), name)) continue
      await enqueueMany(db(ctx), subscriber.queue, named.map(event => ({ data: { event: event.id }, key: event.id, eventId: event.id })))
      durable += named.length
    }
  }
  // Also the check that this is a transaction SHADE runs: `afterCommit` refuses one opened by hand.
  await afterCommit(ctx, async () => {
    if (durable) announceJobs(ctx)
    for (const event of emitted) {
      for (const subscriber of subscribersOf(event.name)) {
        if (subscriber.delivery !== 'immediate' || !isHeard(subscriber)) continue
        if (subscriber.plugin && !moduleHears(event, subscriber.plugin.name)) continue
        try {
          // Inside the event it heard, so what it emits is that event's child and counts toward the chain's limit.
          await runInEvent({ id: event.id, depth }, () => subscriber.handle(ctx, event))
        } catch (error) {
          // At most once: lost, and its repair puts it right.
          ctx.log.warn('an immediate subscriber failed', { event: event.name, subscriber: subscriber.key, repair: subscriber.repair, error })
        }
      }
    }
  })
  return checked.map(item => heard.get(item.id)!)
}

/**
 * Emits an immediate-only event (`immediateOnly`), outside any transaction and in the emitting process, for what has
 * no change to commit with (decision 0018 point 6: a refusal, `kernel.refusal.recorded`). The event is never written to
 * `events`, never durable, never heard by a webhook, never part of a chain, and when its declaration is `coreOnly`
 * never heard by a plugin either. Its immediate subscribers run here, in registration order, before it returns; one
 * that fails is logged, never thrown. Refused (an error: a mistake in the code that emits) for an event nobody
 * declares, one that is not immediate-only, data that doesn't fit its declaration or is over 64 KB, and while another
 * event is being handled (a chain).
 */
export async function emitImmediate(ctx: ServiceContext, name: string, subject: EventSubject, data: unknown, at = new Date()): Promise<ShadeEvent> {
  const declaration = eventDeclaration(name)
  if (!declaration) throw new Error(`The event ${name} is not declared`)
  if (!declaration.immediateOnly) throw new Error(`The event ${name} is not heard immediately only: emit it in the transaction of its change with emitEvent`)
  const parent = handledEvent()
  if (parent) throw new Error(`The event ${name} is never part of a chain: it is emitted while the event ${parent.id} is being handled`)
  let parsed: unknown = data
  if (declaration.data) {
    const fits = declaration.data.safeParse(data)
    if (!fits.success) throw new Error(`The data of ${name} does not fit its declaration: ${fits.error.message}`)
    parsed = fits.data
  }
  const json = JSON.stringify(parsed ?? null)
  if (Buffer.byteLength(json) > EVENT_DATA_MAX_BYTES) throw new Error(`The data of ${name} is over 64 KB: refer to what is large by its id`)
  const event: ShadeEvent = {
    id: globalThis.crypto.randomUUID(),
    name,
    source: declaration.source,
    subject,
    at: at.toISOString(),
    causedBy: principalOf(ctx.actor ?? null),
    requestId: ctx.requestId ?? currentRequestId() ?? null,
    data: JSON.parse(json) as unknown
  }
  const logger = ctx.log ?? log
  for (const subscriber of subscribersOf(name)) {
    if (subscriber.delivery !== 'immediate' || !isHeard(subscriber)) continue
    if (subscriber.plugin && declaration.coreOnly) continue
    try {
      await subscriber.handle(ctx, event)
    } catch (error) {
      // At most once, and never thrown: what the subscriber missed is its repair's to put right.
      logger.warn('an immediate subscriber failed', { event: name, subscriber: subscriber.key, repair: subscriber.repair, error })
    }
  }
  return event
}

/**
 * A module emits one of its declared events (the manifest part `emits`) by its name there (`order.paid`, emitted as
 * `<module>.order.paid`), in the transaction of its change. FORBIDDEN outside a module's own context; otherwise as
 * `emitEvent`.
 */
export async function emit(ctx: ServiceContext, name: string, subject: EventSubject, data: unknown): Promise<ShadeEvent> {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'events.errors.modulesOwn' }, 'emit is for a plugin\'s own events: use the context SHADE gave the plugin\'s code')
  const full = `${plugin}.${name}`
  if (eventDeclaration(full)?.source !== plugin) throw new Error(`The ${plugin} plugin does not declare the event ${name} in emits`)
  // Its deliveries count toward the instance's queued-jobs limit (decision 0014 point 8, decision 0004 point 15): a
  // module's event that would queue one more is refused, as its own jobs are; core's own work goes on.
  const deliveries = subscribersOf(full).filter(subscriber => subscriber.delivery === 'durable').length
  if (deliveries) await assertRoom(ctx, 'queued-jobs', deliveries)
  return emitEvent(ctx, full, subject, data)
}
