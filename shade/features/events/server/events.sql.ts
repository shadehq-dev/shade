import { index, jsonb, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { EventPrincipal } from '../shared/events.ts'

/**
 * The events (decision 0051 points 1 and 3): one row per event, written in the transaction of the change it is about
 * (`emitEvent`), so an event exists exactly when its change committed. Its subscribers' deliveries are jobs of the
 * queue's outbox (decision 0051 point 4). Kept for its retention period (`kept-data.ts`), then purged.
 */
export const events = pgTable('events', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** `<source>.<thing>.<verb>`, declared in the catalog (`entries.entry.published`, `commerce.order.paid`). */
  name: text('name').notNull(),
  /** The core feature or plugin that declares it. */
  source: text('source').notNull(),
  /** What it is about: `{ type, id }` (a collection's slug and an entry's id). */
  subjectType: text('subject_type').notNull(),
  subjectId: text('subject_id').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  /** Who caused it (decision 0050 point 1), or null when nobody signed in did. */
  causedBy: jsonb('caused_by').$type<EventPrincipal>(),
  /** The event whose subscriber emitted this one, and how deep that chain is (decision 0051 point 8: at most 8). */
  parentId: uuid('parent_id'),
  depth: smallint('depth').notNull().default(0),
  /** The request it started from (decision 0019 point 11.1); null outside any. */
  requestId: text('request_id'),
  /** The event's data as declared, at most 64 KB. */
  data: jsonb('data').notNull()
}, t => [
  index('events_at_idx').on(t.at),
  index('events_name_at_idx').on(t.name, t.at)
])
