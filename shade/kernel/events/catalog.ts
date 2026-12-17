import type { ServiceContext } from '../context.ts'
import { createRegistry } from '../registry.ts'
import { EVENT_NAME, type EventView, type ShadeEvent } from './shared/events.ts'

/*
 * The catalog of events (decision 0014 point 2): every event is declared once, where its source lives: a core
 * feature's `server/events.ts` (`defineEvent`), a module's manifest part `emits` (`manifest.ts`). A declaration says
 * what the event means, the shape of its data (checked when it is emitted) and the views it offers:
 * - `full`, for core and trusted modules: the stored data, or what `full` builds from it when it is delivered (an entry
 *   event stores the version's id, and its full view reads that version);
 * - `ids`, for untrusted modules: the event with its subject and no data;
 * - `external`, for webhooks: a declared public shape, offered only when the declaration has one.
 */

/** A schema the data is checked against: a zod schema, from SHADE's zod or a module's own copy. */
export interface EventDataSchema {
  safeParse: (value: unknown) => { success: true, data: unknown } | { success: false, error: { message: string } }
}

/** How a view is made from the stored event, when it is delivered. */
export type EventViewBuilder = (ctx: ServiceContext, event: ShadeEvent) => Promise<unknown>

/**
 * An event's audit line (decision 0019 point 9, RS4c): when an event that carries one is emitted, the bus records one
 * audit entry for it in the change's transaction, as `recordAudit` does — the same record, written by the audit
 * module's in-transaction subscriber, so a change that emits needs no second call. The entry's target is the event's
 * subject; `action` is a fixed action or one made from the event's data, `summary(data)` its one line.
 */
export interface EventAuditLine {
  action: string | ((data: unknown) => string)
  summary: (data: unknown) => string
}

/** One declared event. */
export interface EventDeclaration {
  /** `<source>.<thing>.<verb>`. */
  name: string
  /** The core feature or module that declares it, and alone emits it. */
  source: string
  /** What it means, in English (the consent screen and the Webhooks screen show it). */
  description: string
  /** The data's shape, checked by `emitEvent`; any JSON when left out. */
  data?: EventDataSchema
  /** The full view; the stored data when left out. */
  full?: EventViewBuilder
  /**
   * The external view (webhooks): a schema whose output is what goes out (a zod object drops what it doesn't name),
   * a builder, or `true` for the stored data as it is. Not offered when left out.
   */
  external?: EventDataSchema | EventViewBuilder | true
  /** The external view goes only to webhook addresses that ask for it (an entry's drafts: `entries.entry.saved`). */
  externalOptIn?: true
  /** The external view holds personal data: an address that takes it shows so on its consent. */
  personal?: true
  /** A module's event (the manifest part `emits`), never a core feature's. */
  plugin?: true
  /**
   * Only immediate subscribers hear it, never durable ones (decision 0014 point 6: `errors.error.reported`, so a failing
   * subscriber can't feed itself through the error log).
   */
  immediateOnly?: true
  /**
   * Only core's own subscribers hear it: no module or plugin may subscribe (the manifest part `on` refuses it, and
   * `subscribe` refuses a module's subscription), and no webhook, which it has no external view for anyway (decision
   * 0018 point 6: `kernel.refusal.recorded`, the security signal, is never heard outside core).
   */
  coreOnly?: true
  /**
   * Heard only in the emitting transaction, by the kernel's in-transaction subscribers (`IN_TRANSACTION_SUBSCRIBERS`,
   * decision 0019 point 9: the audit record): never written to `events`, never durable or immediate, no external view,
   * so no webhook and no plugin hears it. Emitting it with no such subscriber throws: the kernel refuses it, never drops
   * it.
   */
  transactionOnly?: true
  /**
   * The module that never hears this one, whatever its `on` says (`packages.module.switched`: a module's own switch-off,
   * which waited while it was off and is over once it hears it); null for none.
   */
  notHeardBy?: (event: ShadeEvent) => string | null
  /**
   * The one module that hears this one, whatever other modules' `on` says (`holds.hold.freed`: only the module whose hold
   * it was); core's own subscribers hear it as always. Null for every module.
   */
  heardOnlyBy?: (event: ShadeEvent) => string | null
  /**
   * The event's audit line (decision 0019 point 9): emitted, the bus records one audit entry for it in the change's
   * transaction — once per emission of its subject, so an event written in parts (`packages.module.switched`) is
   * audited once. `false` declares the event deliberately unaudited, with the reason in a comment beside it; left
   * out, emitting it records no entry (a `recordAudit` call may still record one).
   */
  audit?: EventAuditLine | false
}

/** A core feature's event: declared once, at import, by the feature it belongs to (`source`). */
const coreEvents = createRegistry<EventDeclaration>('event', 'refuse')
/** The modules' events, from the manifest part `emits`; forgotten when the catalog loads again. */
const moduleEvents = createRegistry<EventDeclaration>('event of a module')

/** What a part above an event's source adds to its external view (paths: an entry's address), by event name prefix. */
const externalExtensions: { prefix: string, extend: (ctx: ServiceContext, event: ShadeEvent, data: Record<string, unknown>) => Promise<Record<string, unknown>> }[] = []

/**
 * Adds to the external view of the events whose name starts with `prefix`, from a part above their source that knows
 * more (decision 0003: the source names no part above it): paths gives an entry event's address.
 */
export function extendExternalView(prefix: string, extend: (ctx: ServiceContext, event: ShadeEvent, data: Record<string, unknown>) => Promise<Record<string, unknown>>): void {
  externalExtensions.push({ prefix, extend })
}

async function extended(ctx: ServiceContext, event: ShadeEvent): Promise<ShadeEvent> {
  let data = event.data
  for (const extension of externalExtensions) {
    if (event.name.startsWith(extension.prefix) && data && typeof data === 'object') data = await extension.extend(ctx, event, data as Record<string, unknown>)
  }
  return { ...event, data }
}

export { EVENT_NAME }

/** Declares one of a core feature's events (at import, in its `server/events.ts`). Its name starts with its source. */
export function defineEvent(declaration: EventDeclaration): EventDeclaration {
  if (!EVENT_NAME.test(declaration.name)) throw new Error(`The event ${declaration.name} is not <source>.<thing>.<verb>`)
  if (!declaration.name.startsWith(`${declaration.source}.`)) throw new Error(`The event ${declaration.name} must start with its source, ${declaration.source}`)
  coreEvents.register(declaration.name, declaration)
  return declaration
}

/** Adds a module's declared event (the manifest part `emits`). */
export function registerModuleEvent(declaration: EventDeclaration): void {
  moduleEvents.register(declaration.name, { ...declaration, plugin: true })
}

/** Forgets the modules' events (the catalog loading again). */
export function forgetModuleEvents(): void {
  moduleEvents.clear()
}

/** Forgets one core event by name — a generated entity's, when its service unregisters; the hand-written core events stay. */
export function unregisterEvent(name: string): void {
  coreEvents.unregister(name)
}

/** Whether the module `plugin` hears `event`, by its declaration's `notHeardBy` and `heardOnlyBy`. */
export function moduleHears(event: ShadeEvent, plugin: string): boolean {
  const declaration = eventDeclaration(event.name)
  if (declaration?.notHeardBy?.(event) === plugin) return false
  const only = declaration?.heardOnlyBy?.(event)
  return !only || only === plugin
}

/** The declaration of `name`, or undefined for an event nobody declares. */
export function eventDeclaration(name: string): EventDeclaration | undefined {
  return coreEvents.get(name) ?? moduleEvents.get(name)
}

/** Every declared event, core's first. */
export function eventCatalog(): EventDeclaration[] {
  return [...coreEvents.values(), ...moduleEvents.values()]
}

const isSchema = (value: unknown): value is EventDataSchema => typeof (value as { safeParse?: unknown } | null)?.safeParse === 'function'

/**
 * The event in `view` (decision 0014 point 2), or null when its declaration doesn't offer that view: `full` as its
 * declaration builds it, `ids` without data, `external` in its public shape.
 */
export async function eventInView(ctx: ServiceContext, event: ShadeEvent, view: EventView): Promise<ShadeEvent | null> {
  const declaration = eventDeclaration(event.name)
  if (!declaration) return null
  if (view === 'ids') return { ...event, data: null }
  if (view === 'full') return declaration.full ? { ...event, data: await declaration.full(ctx, event) } : event
  const external = declaration.external
  if (!external) return null
  if (external === true) return extended(ctx, event)
  if (isSchema(external)) {
    const shaped = external.safeParse(event.data)
    if (!shaped.success) throw new Error(`The external view of ${event.name} does not fit its data: ${shaped.error.message}`)
    return extended(ctx, { ...event, data: shaped.data })
  }
  return extended(ctx, { ...event, data: await external(ctx, event) })
}

/** Whether `value` is a schema (`safeParse`), for the manifest part's checks. */
export { isSchema as isEventDataSchema }
