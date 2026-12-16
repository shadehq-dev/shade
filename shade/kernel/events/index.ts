/*
 * The event bus's front door (decision 0014): the catalog of events, and emitting one in the transaction of its change.
 */
export { defineEvent, eventCatalog, extendExternalView, eventDeclaration, eventInView, moduleHears, unregisterEvent, type EventAuditLine, type EventDataSchema, type EventDeclaration, type EventViewBuilder } from './catalog.ts'
export { AUDIT_RECORD, AuditAction, recordAudit, recordAuditAlone, type AuditInput, type AuditRecord } from './audit.ts'
export { EVENT_CHAIN_MAX, outsideEvents, runInEvent } from './chain.ts'
export { EVENT_DATA_MAX_BYTES, emit, emitEvent, emitEvents, emitImmediate, principalOf, type EventToEmit } from './emit.ts'
export { REFUSAL_RECORDED, recordModuleRefusal, recordRefusal, type ModuleRefusal, type RefusalContext, type RefusalRecord } from './refusals.ts'
export { DELIVERY_BACKOFF_MS, DELIVERY_RETRIES, deliveryQueue, forgetModuleSubscriptions, IN_TRANSACTION_SUBSCRIBERS, readEvent, subscribe, subscribeAll, subscribersOf, unsubscribe, type EventMatch, type DurableHandler, type ImmediateHandler, type TransactionHandler, type Subscription } from './subscriptions.ts'
export { PLUGIN_SUBSCRIPTION_MAX, type ModuleEventHandlers, type ModuleEventListener, type ModuleSubscription } from './module-subscriptions.ts'
export { deliveriesUnfinished, readEventSummaries } from './deliveries.ts'
export type { EventPrincipal, EventSubject, EventView, FailedEventDelivery, ShadeEvent } from './shared/events.ts'
