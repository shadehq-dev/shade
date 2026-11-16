/*
 * The events' front door (decision 0051): the catalog of events, and emitting one in the transaction of its change.
 */
// What the bus keeps of an event, and for how long.
import './kept-data.ts'

export { defineEvent, eventCatalog, eventDeclaration, eventInView, type EventDataSchema, type EventDeclaration, type EventViewBuilder } from './catalog.ts'
export { EVENT_CHAIN_MAX, EVENT_DATA_MAX_BYTES, emit, emitEvent, principalOf, runInEvent } from './emit.ts'
export type { EventPrincipal, EventSubject, EventView, ShadeEvent } from '../shared/events.ts'
