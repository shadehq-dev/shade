import type { ServiceContext } from '../../../kernel/context.ts'
import { createRegistry } from '../../../kernel/registry.ts'
import type { EventView, ShadeEvent } from '../shared/events.ts'

/*
 * The catalog of events (decision 0051 point 2): every event is declared once, where its source lives: a core
 * feature's `server/events.ts` (`defineEvent`), a plugin's manifest part `emits` (`manifest.ts`). A declaration says
 * what the event means, the shape of its data (checked when it is emitted) and the views it offers:
 * - `full`, for core and trusted plugins: the stored data, or what `full` builds from it when it is delivered (an entry
 *   event stores the version's id, and its full view reads that version);
 * - `ids`, for untrusted plugins: the event with its subject and no data;
 * - `external`, for webhooks: a declared public shape, offered only when the declaration has one.
 */

/** A schema the data is checked against: a zod schema, from SHADE's zod or a plugin's own copy. */
export interface EventDataSchema {
  safeParse: (value: unknown) => { success: true, data: unknown } | { success: false, error: { message: string } }
}

/** How a view is made from the stored event, when it is delivered. */
export type EventViewBuilder = (ctx: ServiceContext, event: ShadeEvent) => Promise<unknown>

/** One declared event. */
export interface EventDeclaration {
  /** `<source>.<thing>.<verb>`. */
  name: string
  /** The core feature or plugin that declares it, and alone emits it. */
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
}

/** A core feature's event: declared once, at import, by the feature it belongs to (`source`). */
const coreEvents = createRegistry<EventDeclaration>('event', 'refuse')
/** The plugins' events, from the manifest part `emits`; forgotten when the catalog loads again. */
const pluginEvents = createRegistry<EventDeclaration>('event of a plugin')

/** An event's full name: a source, then at least a thing and a verb, lowercase words. */
export const EVENT_NAME = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){2,}$/

/** Declares one of a core feature's events (at import, in its `server/events.ts`). Its name starts with its source. */
export function defineEvent(declaration: EventDeclaration): EventDeclaration {
  if (!EVENT_NAME.test(declaration.name)) throw new Error(`The event ${declaration.name} is not <source>.<thing>.<verb>`)
  if (!declaration.name.startsWith(`${declaration.source}.`)) throw new Error(`The event ${declaration.name} must start with its source, ${declaration.source}`)
  coreEvents.register(declaration.name, declaration)
  return declaration
}

/** Adds a plugin's declared event (the manifest part `emits`). */
export function registerPluginEvent(declaration: EventDeclaration): void {
  pluginEvents.register(declaration.name, declaration)
}

/** Forgets the plugins' events (the catalog loading again). */
export function forgetPluginEvents(): void {
  pluginEvents.clear()
}

/** The declaration of `name`, or undefined for an event nobody declares. */
export function eventDeclaration(name: string): EventDeclaration | undefined {
  return coreEvents.get(name) ?? pluginEvents.get(name)
}

/** Every declared event, core's first. */
export function eventCatalog(): EventDeclaration[] {
  return [...coreEvents.values(), ...pluginEvents.values()]
}

const isSchema = (value: unknown): value is EventDataSchema => typeof (value as { safeParse?: unknown } | null)?.safeParse === 'function'

/**
 * The event in `view` (decision 0051 point 2), or null when its declaration doesn't offer that view: `full` as its
 * declaration builds it, `ids` without data, `external` in its public shape.
 */
export async function eventInView(ctx: ServiceContext, event: ShadeEvent, view: EventView): Promise<ShadeEvent | null> {
  const declaration = eventDeclaration(event.name)
  if (!declaration) return null
  if (view === 'ids') return { ...event, data: null }
  if (view === 'full') return declaration.full ? { ...event, data: await declaration.full(ctx, event) } : event
  const external = declaration.external
  if (!external) return null
  if (external === true) return event
  if (isSchema(external)) {
    const shaped = external.safeParse(event.data)
    if (!shaped.success) throw new Error(`The external view of ${event.name} does not fit its data: ${shaped.error.message}`)
    return { ...event, data: shaped.data }
  }
  return { ...event, data: await external(ctx, event) }
}

/** Whether `value` is a schema (`safeParse`), for the manifest part's checks. */
export { isSchema as isEventDataSchema }
