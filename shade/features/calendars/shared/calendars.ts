import * as z from 'zod'
import { BaseUpdatedAt, Id, Timestamp } from '../../../kernel/common.ts'

/*
 * Calendars and availability (decision 0010 point 8; was scheduling): plugins that book time (appointments, rentals, classes) keep a
 * calendar here: when it is open, how long a slot is, how many bookings fit in one, and the days it is closed.
 * The service answers which slots are free and reserves them without overbooking.
 */

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time like 09:30')
const LocalDate = z.iso.date()

/** One opening period on a day: `09:00`–`12:30`. */
export const OpeningPeriod = z.object({ from: Time, to: Time }).refine(period => period.from < period.to, { message: 'Ends before it starts', params: { key: 'calendars.errors.endsBeforeStart' }, path: ['to'] })
export type OpeningPeriod = z.infer<typeof OpeningPeriod>

/** Periods of one day that overlap (sorted by start): they would offer the same times twice. */
const overlaps = (periods: OpeningPeriod[]) => [...periods].sort((a, b) => a.from.localeCompare(b.from)).some((period, index, sorted) => index > 0 && period.from < sorted[index - 1]!.to)

/**
 * How a calendar is open, as stored. Times are in the site's time zone (the `timeZone` site setting, decision 2 of
 * section 5): one business, one time zone. A `timeZone` stored by an older version is ignored. Reading is lenient
 * about overlapping periods (an older version accepted them); saving goes through `CalendarSettings`.
 */
export const StoredCalendarSettings = z.object({
  /** Length of one slot, in minutes. */
  slotMinutes: z.number().int().min(5).max(480).default(30),
  /** Bookings that fit in one slot. */
  capacity: z.number().int().min(1).max(100).default(1),
  /** Minutes kept free before and after every booking (cleaning up, travel): slots that close in are not offered. */
  bufferMinutes: z.number().int().min(0).max(240).default(0),
  /** Opening periods per weekday, Monday first. */
  week: z.array(z.array(OpeningPeriod).max(4)).length(7).default([[], [], [], [], [], [], []]),
  /** Days it is closed although the week says open (holidays). */
  closed: z.array(z.object({ date: LocalDate, note: z.string().trim().max(100).default('') })).max(366).default([]),
  /** How long ahead a slot must be booked, in minutes. */
  noticeMinutes: z.number().int().min(0).max(60 * 24 * 30).default(120),
  /** How many days ahead slots can be booked. */
  daysAhead: z.number().int().min(1).max(365).default(60)
})

/** How a calendar is open, as saved: the periods of one day may not overlap. */
export const CalendarSettings = StoredCalendarSettings.extend({
  week: z.array(z.array(OpeningPeriod).max(4).refine(periods => !overlaps(periods), { message: 'Periods on one day may not overlap', params: { key: 'calendars.errors.periodsOverlap' } })).length(7).default([[], [], [], [], [], [], []])
})
export type CalendarSettings = z.infer<typeof CalendarSettings>

/**
 * New hours for a calendar: the whole settings, with `baseUpdatedAt`, the calendar's `updatedAt` as the plugin's screen
 * loaded it, so a save on a screen someone else saved since is refused instead of putting back what they changed.
 */
export const UpdateCalendarInput = CalendarSettings.extend({ baseUpdatedAt: BaseUpdatedAt })

export const Calendar = z.object({
  id: Id,
  /** The plugin it belongs to. */
  source: z.string(),
  /** The plugin's name for it: `default`. */
  key: z.string(),
  name: z.string(),
  settings: CalendarSettings,
  /** The site's time zone, which the settings are in. */
  timeZone: z.string(),
  updatedAt: Timestamp
})
export type Calendar = z.infer<typeof Calendar>

/** A free (or partly free) slot. */
export interface TimeSlot {
  start: string
  end: string
  /** Bookings that still fit. */
  left: number
}

/** A plugin's calendar: its own key (`default`) and the name the admin shows. */
export const EnsureCalendarInput = z.object({
  key: z.string().regex(/^[a-z0-9-]{1,64}$/, 'Lowercase letters, digits and dashes, at most 64'),
  name: z.string().trim().min(1).max(200)
})

/** A booking of a free slot: the calendar, the slot's start and the plugin's own record (an appointment's id). */
export const ReserveSlotInput = z.object({
  calendarId: z.string().max(100),
  start: z.string().max(100),
  reference: z.string().min(1).max(200)
})

export const TimeSlotQuery = z.object({
  /** First local date (in the calendar's time zone). */
  from: LocalDate,
  /** Last local date. Slots are given for at most 62 days from `from`: a longer range is cut, not refused. */
  to: LocalDate
}).refine(query => query.from <= query.to, { message: 'Ends before it starts', params: { key: 'calendars.errors.endsBeforeStart' }, path: ['to'] })
export type TimeSlotQuery = z.infer<typeof TimeSlotQuery>

export const CalendarBooking = z.object({
  id: Id,
  calendarId: Id,
  start: Timestamp,
  end: Timestamp,
  source: z.string(),
  reference: z.string(),
  status: z.enum(['confirmed', 'canceled']),
  createdAt: Timestamp
})
export type CalendarBooking = z.infer<typeof CalendarBooking>
