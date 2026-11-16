import * as z from 'zod'

/*
 * The event as every subscriber gets it (decision 0051 point 1), and the failed deliveries admins send again. Browser-safe.
 */

/** An event's full name: a source, then at least a thing and a verb, lowercase words. */
export const EVENT_NAME = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){2,}$/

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

/** A durable subscriber's delivery that gave up (decision 0051 point 4), as admins see it before sending it again. */
export interface FailedEventDelivery {
  /** The delivery's id: what is sent again. */
  id: string
  eventId: string
  /** The event, while it is kept (its retention); null once purged, and then it can't be sent again. */
  event: { name: string, subject: EventSubject, at: string } | null
  /** Who did not get it: a core feature's subscription key (`search.index`). */
  subscriber: string
  attempts: number
  error: string | null
  failedAt: string | null
}

/** A page of the failed deliveries (`GET /api/errors/deliveries?page=`). */
export const EventDeliveriesQuery = z.object({ page: z.coerce.number().int().min(1).max(100_000).default(1) })
