/*
 * The events' front door (decision 0014): the catalog of events, and emitting one in the transaction of its change.
 */
// What the bus keeps of an event, and for how long.
import './kept-data.ts'

export { defineEvent, eventCatalog, extendExternalView, eventDeclaration, eventInView, moduleHears, type EventDataSchema, type EventDeclaration, type EventViewBuilder } from './catalog.ts'
export { EVENT_CHAIN_MAX, outsideEvents, runInEvent } from './chain.ts'
export { EVENT_DATA_MAX_BYTES, emit, emitEvent, emitEvents, principalOf, type EventToEmit } from './emit.ts'
export { DELIVERY_BACKOFF_MS, DELIVERY_RETRIES, deliveryQueue, forgetModuleSubscriptions, readEvent, subscribe, subscribeAll, subscribersOf, unsubscribe, type EventMatch, type DurableHandler, type ImmediateHandler, type Subscription } from './subscriptions.ts'
export { PLUGIN_SUBSCRIPTION_MAX, type ModuleEventHandlers, type ModuleEventListener, type ModuleSubscription } from './module-subscriptions.ts'
export { deliveriesUnfinished } from './deliveries.ts'
export { listFailedEventDeliveries, resendFailedEventDelivery } from './deliveries.ts'
export type { EventPrincipal, EventSubject, EventView, FailedEventDelivery, ShadeEvent } from '../shared/events.ts'
