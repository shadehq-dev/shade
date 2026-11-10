import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../kernel/db/columns.ts'
import type { CalendarSettings } from '../shared/calendars.ts'

/** Calendars of plugins that book time (decision 0010): opening hours, slot length, capacity, closed days. */
export const calendars = pgTable('calendars', {
  id: id(),
  /** The plugin it belongs to: `appointments`. */
  source: text('source').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  settings: jsonb('settings').$type<CalendarSettings>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  uniqueIndex('calendars_source_key_idx').on(t.source, t.key)
])

/**
 * Time taken in a calendar. The plugin keeps what the booking is about (who, why) in its own tables, under
 * `reference`; this only holds the time, so slots are never overbooked.
 */
export const calendarBookings = pgTable('calendar_bookings', {
  id: id(),
  calendarId: uuid('calendar_id').notNull().references(() => calendars.id, { onDelete: 'cascade' }),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  source: text('source').notNull(),
  reference: text('reference').notNull(),
  /** `confirmed` or `canceled`; canceled bookings free their slot. */
  status: text('status').notNull().default('confirmed'),
  createdAt: createdAt()
}, t => [
  index('calendar_bookings_calendar_starts_idx').on(t.calendarId, t.startsAt)
])
