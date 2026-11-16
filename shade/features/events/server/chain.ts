import { AsyncLocalStorage } from 'node:async_hooks'

/*
 * The chain of events (decision 0051 point 8): an event emitted while a subscriber handles another is that one's child,
 * one deeper. `emitEvent` reads the event being handled; the durable delivery runs each subscriber in its event.
 */

/** The longest chain of events, each emitted while a subscriber handles the one before (decision 0051 point 8). */
export const EVENT_CHAIN_MAX = 8

const handling = new AsyncLocalStorage<{ id: string, depth: number }>()

/** Runs `work` (a subscriber) while it handles `event`: what it emits is that event's child. */
export function runInEvent<T>(event: { id: string, depth: number }, work: () => T): T {
  return handling.run({ id: event.id, depth: event.depth }, work)
}

/** The event a subscriber is handling now, if any. */
export function handledEvent(): { id: string, depth: number } | undefined {
  return handling.getStore()
}

/**
 * Runs `work` as no event's child: an event it emits starts a chain of its own (the error log's, which must never be
 * refused because the failure it records happened deep in a chain).
 */
export function outsideEvents<T>(work: () => T): T {
  return handling.exit(work)
}
