/*
 * The event as every subscriber gets it (decision 0051 point 1). Browser-safe: types only.
 */

/** Who caused an event (decision 0050 point 1): a team member, a token (of its member), a plugin, a program or the system. */
export interface EventPrincipal {
  kind: 'member' | 'token' | 'plugin' | 'program' | 'system'
  /** The member's id (a token's member), the plugin's or program's name, or the system's work (`publishing.schedules`). */
  id: string
}

/** What an event is about: a collection's slug and an entry's id, an order, a file. */
export interface EventSubject {
  type: string
  id: string
}

/** One event (decision 0051 point 1): `id` is unique, and every subscriber is idempotent on it. */
export interface ShadeEvent<D = unknown> {
  id: string
  /** `<source>.<thing>.<verb>`: `entries.entry.published`, `commerce.order.paid`. */
  name: string
  /** The core feature or plugin that declares it. */
  source: string
  subject: EventSubject
  /** When it happened, ISO 8601. */
  at: string
  causedBy: EventPrincipal | null
  requestId: string | null
  data: D
}

/** The views an event offers (decision 0051 point 2): a subscriber gets the richest its kind allows. */
export type EventView = 'full' | 'ids' | 'external'
