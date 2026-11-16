/*
 * The events' front door (decision 0051): the catalog of events, and emitting one in the transaction of its change.
 */
// What the bus keeps of an event, and for how long.
import './kept-data.ts'

export { defineEvent, eventCatalog, eventDeclaration, eventInView, type EventDataSchema, type EventDeclaration, type EventViewBuilder } from './catalog.ts'
export { EVENT_CHAIN_MAX, runInEvent } from './chain.ts'
export { EVENT_DATA_MAX_BYTES, emit, emitEvent, principalOf } from './emit.ts'
export { DELIVERY_BACKOFF_MS, DELIVERY_RETRIES, deliveryQueue, readEvent, subscribe, subscribersOf, unsubscribe, type DurableHandler, type ImmediateHandler, type Subscription } from './subscriptions.ts'
export { hookAliasOf, PLUGIN_SUBSCRIPTION_MAX, registerHookAlias, type PluginEventListener, type PluginSubscription } from './plugin-subscriptions.ts'
export { listFailedEventDeliveries, resendFailedEventDelivery } from './deliveries.ts'
export type { EventPrincipal, EventSubject, EventView, FailedEventDelivery, ShadeEvent } from '../shared/events.ts'
