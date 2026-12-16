import type { ServiceContext } from '../../../../kernel/context.ts'
import { defineEvent, unregisterEvent, type EventViewBuilder, type ShadeEvent } from '../../../../kernel/events/index.ts'
import { entityActionOf, type EntityDeclaration, type EntityField, type EntityVerb } from '../../../../kernel/entities/index.ts'
import { buildEntrySchema } from '../shared/zod.ts'

/*
 * The events a generated record entity sends (RS5c): `<module>.<entity>.created`, `.updated`, `.deleted`, declared
 * from the entity's declaration when its service registers, and emitted by the generated service in the write's
 * transaction. The data is the record's fields — their schema, checked when the event is emitted, and the `full`
 * view as stored. The external view exists only when the declaration asks (`events.external`), and it never holds a
 * personal field: the view is built by leaving every field marked `personal` out. `personal` is set when a field
 * declares personal data. Each event carries its audit line (RS4c): the bus records the write's audit entry in the
 * same transaction, so a generated write needs no `recordAudit` call. A content entity keeps the entries' events:
 * nothing is generated for it.
 */

/** The verbs of a generated entity's events, with the permission verb each one's audit line records as its action. */
const EVENT_VERBS: readonly { event: string, verb: EntityVerb, line: string }[] = [
  { event: 'created', verb: 'create', line: 'Created' },
  { event: 'updated', verb: 'update', line: 'Updated' },
  { event: 'deleted', verb: 'delete', line: 'Deleted' }
]

/** A generated entity's event: `<module>.<entity>.<event verb>` (`test-entities.widgets.created`). */
export function entityEventName(entity: Pick<EntityDeclaration, 'module' | 'name'>, event: string): string {
  return `${entity.module}.${entity.name}.${event}`
}

/** The subject of a generated entity's event: the record, by its entity's name and its id. */
export function entityEventSubject(entity: Pick<EntityDeclaration, 'name'>, id: string): { type: string, id: string } {
  return { type: entity.name, id }
}

/** Every field of `fields`, and of their groups and repeaters (whose nested fields sit under `fields`). */
function* allFields(fields: readonly EntityField[]): Generator<EntityField> {
  for (const field of fields) {
    yield field
    const nested = (field as { fields?: unknown }).fields
    if (Array.isArray(nested)) yield* allFields(nested as EntityField[])
  }
}

/** Whether any field of the entity declares the personal data it holds (RS5g's `personal`). */
const hasPersonal = (fields: readonly EntityField[]): boolean => [...allFields(fields)].some(field => field.personal !== undefined)

/** The data with every personal field left out, groups and repeaters recursing: the external view never holds one. */
const withoutPersonal = (fields: readonly EntityField[], data: unknown): Record<string, unknown> => {
  const source = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    if (field.personal !== undefined) continue
    const value = source[field.name]
    if (value === undefined) continue
    const nested = (field as { fields?: unknown }).fields
    if (Array.isArray(nested)) {
      out[field.name] = Array.isArray(value) ? value.map(item => withoutPersonal(nested as EntityField[], item)) : withoutPersonal(nested as EntityField[], value)
    } else {
      out[field.name] = value
    }
  }
  return out
}

/** The generated events registered so far, by name, to forget them again. */
const registered = new Set<string>()

/**
 * Declares one record entity's events from its declaration, when its service registers: `<module>.<entity>.created`,
 * `.updated`, `.deleted`, each with the fields' data schema, the external view only when the declaration asks for
 * one, `personal` from the fields, and its audit line — the action the declaration's permission names for the verb,
 * so a generated write is audited by the bus with no call. A content entity keeps the entries' events and declares
 * none. Registering the same entity again changes nothing.
 */
export function registerEntityEvents(entity: EntityDeclaration): void {
  if (entity.behaviour !== 'record') return
  const data = buildEntrySchema({ fields: entity.fields as never }, 'publish')
  const personal = hasPersonal(entity.fields)
  const label = entity.label.singular.toLowerCase()
  const externalView: EventViewBuilder | undefined = entity.events?.external === true
    ? async (_ctx: ServiceContext, event: ShadeEvent) => withoutPersonal(entity.fields, event.data)
    : undefined
  for (const { event, verb, line } of EVENT_VERBS) {
    const name = entityEventName(entity, event)
    if (registered.has(name)) continue
    defineEvent({
      name,
      source: entity.module,
      description: `A ${label} was ${event}`,
      data,
      ...(externalView ? { external: externalView } : {}),
      ...(personal ? { personal: true } : {}),
      audit: {
        action: entityActionOf(entity, verb),
        summary: () => event === 'deleted' && entity.trash === true ? `Moved the ${label} to the trash` : `${line} the ${label}`
      }
    })
    registered.add(name)
  }
}

/** Forgets every generated event (the catalog loading again, a test unregistering an entity's service). */
export function unregisterEntityEvents(): void {
  for (const name of registered) unregisterEvent(name)
  registered.clear()
}
